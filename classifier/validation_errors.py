"""CPU-only inspection of validation errors. Never fit or open test images."""
import os
os.environ["CUDA_VISIBLE_DEVICES"] = "-1"

import csv
import io
import hashlib
import zipfile
from contextlib import ExitStack
from collections import Counter
from pathlib import Path

import cv2
import h5py
import numpy as np
import torch
from torchvision.models import resnet50, ResNet50_Weights

from prepare import ROOT, CLASSES, patient

BASE = ROOT / "three"
OUT = BASE / "validation_errors"
FIELDS = ["patient_id", "source_file", "slice_index", "edge_slice", "true_label",
          "predicted_label", "mask_width", "mask_height", "tumour_area_px",
          "tumour_fraction", "involves_meningioma"]


def hashes():
    return {name: hashlib.file_digest(f, "sha256").hexdigest()
            for name in ("splits.csv", "best.pt", "results.json")
            for f in [(BASE / name).open("rb")]}


@torch.inference_mode()
def predict(rows):
    torch.set_num_threads(min(2, torch.get_num_threads()))
    state = torch.load(BASE / "best.pt", map_location="cpu", weights_only=True)
    if state["classes"] != CLASSES:
        raise ValueError("Unexpected class order")
    model = resnet50(weights=None, num_classes=len(CLASSES))
    model.load_state_dict(state["model"])
    model.to("cpu", memory_format=torch.channels_last).eval()
    # Reproduce train.py's float16 storage boundary before the final block.
    trunk = torch.nn.Sequential(*list(model.children())[:-3], *list(model.layer4.children())[:-1]).eval()
    tail = torch.nn.Sequential(model.layer4[-1], model.avgpool, torch.nn.Flatten(), model.fc).eval()
    cfg = ResNet50_Weights.IMAGENET1K_V2.transforms()
    mean = torch.tensor(cfg.mean)[None, :, None, None]
    std = torch.tensor(cfg.std)[None, :, None, None]
    predictions = []
    for i in range(0, len(rows), 16):
        batch = rows[i:i+16]
        images = np.stack([np.load(ROOT / r["path"], allow_pickle=False) for r in batch])
        x = (torch.from_numpy(images)[:, None] - mean) / std
        features = trunk(x.contiguous(memory_format=torch.channels_last)).half().float()
        logits = tail(features)
        if not torch.isfinite(logits).all():
            raise ValueError("Nonfinite validation logits")
        predictions.extend(CLASSES[k] for k in logits.argmax(1).tolist())
    return predictions


def inspect(rows, predictions):
    errors, examples = [], {}
    with ExitStack() as stack:
        archives = {}
        for path in sorted((ROOT / "raw").glob("brainTumorDataPublic_*.zip")):
            z = stack.enter_context(zipfile.ZipFile(path))
            for name in z.namelist():
                if name in archives:
                    raise ValueError("Ambiguous source file")
                archives[name] = z
        for row, pred in zip(rows, predictions, strict=True):
            true = row["label"]
            if true == pred:
                continue
            name = Path(row["path"]).stem + ".mat"
            with h5py.File(io.BytesIO(archives[name].read(name)), "r") as f:
                g = f["cjdata"]
                pid = patient(g["PID"][()].astype("<u2").tobytes().decode("utf-16-le"))
                label = {1:"meningioma", 2:"glioma", 3:"pituitary"}[g["label"][()].item()]
                if pid != row["patient_id"] or true != label:
                    raise ValueError("Source metadata mismatch")
                mask = (g["tumorMask"][()].T != 0).astype(np.uint8)
                image = g["image"][()].T
                if mask.shape != image.shape:
                    raise ValueError("Mask shape mismatch")
                h, w = mask.shape
                entry = dict(patient_id=pid, source_file=name, slice_index="unknown",
                             edge_slice="unknown", true_label=true, predicted_label=pred,
                             mask_width=w, mask_height=h, tumour_area_px=int(mask.sum()),
                             tumour_fraction=float(mask.mean()),
                             involves_meningioma="meningioma" in (true,pred))
                errors.append(entry)
                # First two different patients per direction in saved CSV order.
                group = examples.setdefault((true,pred), {})
                if len(group)<2 and pid not in group:
                    group[pid] = (entry, image, mask)
    return errors, examples


def grid(examples):
    tiles = []
    for pair in sorted(examples, key=lambda p: ("meningioma" not in p, p)):
        for entry, image, mask in examples[pair].values():
            tile = np.full((380, 340, 3), 24, np.uint8)
            gray = cv2.normalize(image, None, 0, 255, cv2.NORM_MINMAX, dtype=cv2.CV_8U)
            panel = cv2.cvtColor(cv2.resize(gray, (320,320)), cv2.COLOR_GRAY2BGR)
            contours, _ = cv2.findContours(cv2.resize(mask,(320,320),interpolation=cv2.INTER_NEAREST),
                                           cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
            cv2.drawContours(panel, contours, -1, (117,230,255), 1, cv2.LINE_AA)
            tile[5:325,10:330] = panel
            cv2.putText(tile, " -> ".join(pair), (10,347), 0,.55,(245,245,245),1,cv2.LINE_AA)
            cv2.putText(tile, f"{entry['source_file']}   {entry['tumour_area_px']} native px",
                        (10,369),0,.48,(180,210,230),1,cv2.LINE_AA)
            tiles.append(tile)
    if not tiles:
        raise ValueError("No errors to display")
    while len(tiles)%3:
        tiles.append(np.full_like(tiles[0],24))
    sheet = np.vstack([np.hstack(tiles[i:i+3]) for i in range(0,len(tiles),3)])
    if not cv2.imwrite(str(OUT/"examples.png"), sheet):
        raise OSError("Grid write failed")


def report(rows, errors):
    lines = ["# Validation errors only", "",
        f"{len(errors)} errors across {len({e['patient_id'] for e in errors})} patients "
        f"among {len(rows)} slices from {len({r['patient_id'] for r in rows})} patients.",
        f"{sum(e['involves_meningioma'] for e in errors)} errors involved meningioma.", "",
        "| True | Predicted | Errors | Patients | Median mask area (% of image) |",
        "|---|---|---:|---:|---:|"]
    for a in CLASSES:
        for b in CLASSES:
            if a == b:
                continue
            group = [e for e in errors if e["true_label"]==a and e["predicted_label"]==b]
            median = f"{100*np.median([e['tumour_fraction'] for e in group]):.2f}" if group else "—"
            lines.append(f"| {a} | {b} | {len(group)} | {len({e['patient_id'] for e in group})} | {median} |")
    lines += ["", "Patient counts may overlap across rows. Source class counts and error counts:"]
    for a in CLASSES:
        lines.append(f"- {a}: {sum(e['true_label']==a for e in errors)} errors / "
                     f"{sum(r['label']==a for r in rows)} validation slices.")
    lines.extend(["", "Errors by native mask resolution: " + ", ".join(
        f"{w} × {h}: {n}" for (w,h),n in sorted(Counter((e["mask_width"],e["mask_height"]) for e in errors).items())),
        "", "Area counts nonzero native mask pixels. Fractions use the entire image as denominator. "
        "File numbers identify dataset records only. Within-scan index and first/last slice status "
        f"are unknown for all {len(errors)} errors. No edge-slice comparison is possible.",
        "", "examples.png shows true → predicted type and the reference mask outline in yellow. "
        "At most two distinct patients per direction, selected in saved split order. "
        "Descriptive validation analysis only. No causal or clinical conclusions."])
    return "\n".join(lines)+"\n"


if __name__ == "__main__":
    before = hashes()
    with (BASE/"splits.csv").open(encoding="utf-8", newline="") as f:
        rows = [r for r in csv.DictReader(f) if r["split"]=="validation"]
    if not rows or len({r["path"] for r in rows}) != len(rows):
        raise ValueError("Missing or duplicate validation records")
    print("Validation only:",len(rows),"slices",flush=True)
    errors, examples = inspect(rows, predict(rows))
    OUT.mkdir(exist_ok=True)
    with (OUT/"errors.csv").open("w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=FIELDS)
        writer.writeheader()
        writer.writerows(errors)
    grid(examples)
    summary = report(rows, errors)
    (OUT/"summary.md").write_text(summary,encoding="utf-8")
    if before != hashes():
        raise RuntimeError("Classifier artifacts changed")
    print(summary)
