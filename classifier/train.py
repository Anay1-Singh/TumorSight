"""Fixed protocol. Frozen features are computed independently per image."""
import argparse
import csv
import hashlib
import json
import os
import random
from pathlib import Path

import numpy as np
import torch
from torch import nn
import torchvision
from sklearn.metrics import precision_recall_fscore_support, confusion_matrix

from prepare import ROOT, SEED, VERSION, CLASSES, patient

BATCH = 16
EPOCHS = 5
LR = 0.0001
WEIGHTS = torchvision.models.ResNet50_Weights.IMAGENET1K_V2


def read_split(out, classes):
    meta = json.loads((out / "dataset.json").read_text())
    if meta["seed"] != SEED or meta["cheng"] != VERSION:
        raise ValueError("Regenerate split with this dataset version and seed")
    groups, paths = {}, set()
    parts = {key: [] for key in ("train", "validation", "test")}
    with (out / "splits.csv").open(encoding="utf-8", newline="") as f:
        for row in csv.DictReader(f):
            key, pid = row["split"], patient(row["patient_id"])
            if groups.setdefault(pid, key) != key:
                raise ValueError("Patient leakage")
            path = ROOT / row["path"]
            if path in paths or not path.is_file():
                raise ValueError("Duplicate or missing cache file")
            paths.add(path)
            parts[key].append((path, classes.index(row["label"]), pid))
    for rows in parts.values():
        if {r[1] for r in rows} != set(range(len(classes))):
            raise ValueError("Incomplete classes")
    return parts, meta


def scores(target, predicted, classes):
    labels = list(range(len(classes)))
    p, r, f, n = precision_recall_fscore_support(target, predicted, labels=labels, zero_division=0)
    return dict(per_class={c: dict(precision=float(p[i]), recall=float(r[i]), f1=float(f[i]),
                                  support=int(n[i])) for i, c in enumerate(classes)},
                macro_f1=float(f.mean()), confusion_matrix=confusion_matrix(
                    target, predicted, labels=labels).tolist())


def run(task):
    out = ROOT / task
    classes = CLASSES + (["no_tumour"] if task == "four" else [])
    if not (out / "splits.csv").exists():
        raise SystemExit("Missing split. Four classes require verified controls. See README.")
    guard = out / "test.started"
    if guard.exists() or (out / "results.json").exists():
        raise SystemExit("Test already opened. Refusing a second evaluation.")
    parts, meta = read_split(out, classes)
    random.seed(SEED)
    np.random.seed(SEED)
    torch.manual_seed(SEED)
    torch.set_num_threads(min(2, torch.get_num_threads()))
    torch.backends.cudnn.benchmark = False
    torch.backends.cudnn.deterministic = True
    cuda = torch.cuda.is_available()
    device = torch.device("cuda" if cuda else "cpu")
    if cuda:
        torch.cuda.reset_peak_memory_stats()
    model = torchvision.models.resnet50(weights=WEIGHTS)
    model.requires_grad_(False)
    model.fc = nn.Linear(model.fc.in_features, len(classes))
    model.layer4[-1].requires_grad_(True)
    model.to(device, memory_format=torch.channels_last)
    trunk = nn.Sequential(*list(model.children())[:-3], *list(model.layer4.children())[:-1]).eval()
    tail = nn.Sequential(model.layer4[-1], model.avgpool, nn.Flatten(), model.fc)
    counts = np.bincount([r[1] for r in parts["train"]])
    weights = len(parts["train"]) / (len(classes) * counts)
    loss_fn = nn.CrossEntropyLoss(weight=torch.tensor(weights, dtype=torch.float32, device=device))
    optimizer = torch.optim.AdamW(tail.parameters(), lr=LR, weight_decay=0.01)
    scaler = torch.amp.GradScaler("cuda", enabled=cuda)
    mean = torch.tensor(WEIGHTS.transforms().mean, device=device)[None, :, None, None]
    std = torch.tensor(WEIGHTS.transforms().std, device=device)[None, :, None, None]
    print("Device", device, "AMP", cuda, "classes", classes, flush=True)

    @torch.no_grad()
    def features(rows):
        arrays = np.stack([np.load(path, allow_pickle=False) for path, _, _ in rows])
        x = (torch.from_numpy(arrays).to(device)[:, None] - mean) / std
        with torch.autocast("cuda", enabled=cuda):
            return trunk(x.contiguous(memory_format=torch.channels_last))

    # Frozen trunk stays in eval mode, including BatchNorm. No test features cached.
    cache = {}
    for key in ("train", "validation"):
        rows = parts[key]
        cache[key] = np.lib.format.open_memmap(out / (key+".npy"), mode="w+",
                        shape=(len(rows), 2048, 7, 7), dtype=np.float16)
        for i in range(0, len(rows), BATCH):
            cache[key][i:i+BATCH] = features(rows[i:i+BATCH]).half().cpu().numpy()
            if i % 320 == 0:
                print(key, i, "/", len(rows), flush=True)
        cache[key].flush()

    def batches(key):
        rows = parts[key]
        order = torch.randperm(len(rows)).tolist() if key == "train" else list(range(len(rows)))
        for i in range(0, len(rows), BATCH):
            idx = order[i:i+BATCH]
            batch = [rows[j] for j in idx]
            x = (features(batch).half() if key == "test" else torch.from_numpy(cache[key][idx]).to(device))
            yield x.float().contiguous(memory_format=torch.channels_last), torch.tensor(
                [row[1] for row in batch], device=device)

    best = float("inf")
    checkpoint = out / "best.pt"
    for epoch in range(1, EPOCHS+1):
        tail.train()
        for x, y in batches("train"):
            optimizer.zero_grad(set_to_none=True)
            with torch.autocast("cuda", enabled=cuda):
                loss = loss_fn(tail(x), y)
            if not torch.isfinite(loss):
                raise RuntimeError("Non-finite training loss")
            scaler.scale(loss).backward()
            scaler.step(optimizer)
            scaler.update()
        model.eval()
        total = denom = 0.
        with torch.no_grad():
            for x, y in batches("validation"):
                with torch.autocast("cuda", enabled=cuda):
                    logits = tail(x)
                mass = loss_fn.weight[y].sum().item()
                total += loss_fn(logits.float(), y).item()*mass
                denom += mass
        val = total / denom
        print("epoch", epoch, "validation loss", val, flush=True)
        if val < best:
            best, chosen = val, epoch
            torch.save(dict(model=model.state_dict(), classes=classes, epoch=epoch,
                            validation_loss=val), checkpoint)
    if not np.isfinite(best):
        raise RuntimeError("No valid checkpoint")
    model.load_state_dict(torch.load(checkpoint, map_location=device, weights_only=True)["model"])
    model.eval()
    target, predicted = [], []
    guard.touch(exist_ok=False)
    with torch.inference_mode():
        for x, y in batches("test"):
            with torch.autocast("cuda", enabled=cuda):
                logits = tail(x)
            target.extend(y.tolist())
            predicted.extend(logits.argmax(1).tolist())
    peak = torch.cuda.max_memory_allocated() if cuda else None
    report = dict(dataset_version=meta, split_seed=SEED, classes=classes,
        device=torch.cuda.get_device_name() if cuda else "cpu", peak_vram_bytes=peak,
        torch_version=torch.__version__, torchvision_version=torchvision.__version__,
        hyperparameters=dict(model="ResNet50", weights=WEIGHTS.name, trainable=["layer4.2","fc"],
            batch_size=BATCH, epochs=EPOCHS, lr=LR, optimizer="AdamW", weight_decay=0.01,
            class_weights=weights.tolist(), amp=cuda, feature_storage="float16",
            input_size=224, normalization="slice min-max then ImageNet"),
        best_epoch=chosen, best_validation_loss=best,
        split_sha256=hashlib.sha256((out/"splits.csv").read_bytes()).hexdigest(),
        splits={k:dict(slices=len(v),patients=len({r[2] for r in v})) for k,v in parts.items()},
        test=scores(target,predicted,classes))
    (out / "results.json").write_text(json.dumps(report, indent=2, allow_nan=False))
    print("Peak VRAM bytes:", peak if cuda else "N/A (CPU)")
    print(json.dumps(report["test"], indent=2))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--task", required=True, choices=["three","four"])
    run(parser.parse_args().task)

