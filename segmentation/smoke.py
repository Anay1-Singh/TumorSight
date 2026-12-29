"""CPU-only wiring check. No validation, evaluation or checkpoint selection."""
import os
os.environ["CUDA_VISIBLE_DEVICES"] = "-1"

import csv
import json
import random

import torch
from torch.nn import functional as F
from torch.utils.data import DataLoader, Subset

from seg_dataset import HERE, SegDataset
from unet import UNet


def objective(logits, target):
    bce = F.binary_cross_entropy_with_logits(logits, target)
    prob = logits.sigmoid().flatten(1)
    truth = target.flatten(1)
    dice = (2 * (prob * truth).sum(1) + 1e-6) / (prob.sum(1) + truth.sum(1) + 1e-6)
    return bce + (1 - dice).mean()


def main():
    seed, count, batch, epochs, lr = 42, 20, 4, 2, 0.001
    torch.set_num_threads(2)
    torch.manual_seed(seed)
    torch.use_deterministic_algorithms(True)
    train = SegDataset("train")
    indices = random.Random(seed).sample(range(len(train)), count)
    loader = DataLoader(Subset(train, indices), batch_size=batch, shuffle=True,
                        generator=torch.Generator().manual_seed(seed), num_workers=0)
    model = UNet().cpu().train()
    optimizer = torch.optim.Adam(model.parameters(), lr=lr)
    means, losses = [], []
    try:
        with (HERE / "loss.csv").open("w", newline="") as f:
            log = csv.writer(f)
            log.writerow(["epoch", "step", "loss"])
            for epoch in range(1, epochs+1):
                current = []
                for x, y in loader:
                    assert x.device.type == y.device.type == "cpu"
                    optimizer.zero_grad(set_to_none=True)
                    loss = objective(model(x), y)
                    if not torch.isfinite(loss):
                        raise RuntimeError("Nonfinite loss")
                    loss.backward()
                    if not all(p.grad is not None and torch.isfinite(p.grad).all() for p in model.parameters()):
                        raise RuntimeError("Missing or nonfinite gradient")
                    optimizer.step()
                    current.append(loss.item())
                    losses.append(loss.item())
                    log.writerow([epoch, len(losses), losses[-1]])
                    print(f"epoch {epoch} step {len(losses)} loss {losses[-1]:.6f}", flush=True)
                means.append(sum(current)/len(current))
    finally:
        train.close()
    assert len(losses) == epochs * count // batch
    result = dict(device="cpu", seed=seed, split="train", slices=count, batch_size=batch,
                  epochs=epochs, optimizer="Adam", lr=lr, objective="BCEWithLogits + soft Dice loss",
                  steps=len(losses), epoch_mean_loss=means, mean_decreased=means[-1]<means[0],
                  strictly_decreasing=all(b<a for a,b in zip(losses,losses[1:])))
    (HERE / "smoke.json").write_text(json.dumps(result, indent=2))
    print(result)


if __name__ == "__main__":
    main()
