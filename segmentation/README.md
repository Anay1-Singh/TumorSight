# TumorSight segmentation

Run from the repository root in PowerShell. Reuse the existing CPU environment without installing into it. For a separate environment install torch 2.8.0 (CPU), numpy 2.2.6, h5py 3.14.0 and opencv-python-headless 4.12.0.88 under Python 3.11.

```powershell
$env:CUDA_VISIBLE_DEVICES = "-1"
$p = "classifier/local/venv/Scripts/python.exe"
```

## Step 3 — Model

Run `& $p segmentation/test_unet.py`. The encoder uses four pooling stages and matching decoder skips. UNet(base_channels=16) returns single-channel logits for grayscale inputs with dimensions divisible by 16. The test checks finite outputs for single images and batches of four, including a narrower configuration, and writes shape_check.json.

## Step 4 — Paired data audit

Run `& $p segmentation/seg_dataset.py`. Requires the original Cheng Figshare v8 archives under classifier/local/raw and the saved classifier/local/three/splits.csv. No files are downloaded or regenerated. Read each cached filename stem as the source record number, then verify patient and label against the original MATLAB record. Both arrays are transposed from MATLAB storage. Images use area resizing and per-slice min-max scaling. Binary masks use nearest-neighbour resizing. SegDataset returns float32 pairs shaped (1, 128, 128). Use a single-process loader and call close() when finished.

The audit checks all partitions for integrity only, including the held-out records. It never runs a model. pair_check.json records the split fingerprint and counts. Data credit: [Jun Cheng, Figshare v8](https://doi.org/10.6084/m9.figshare.1512427.v8), CC BY 4.0.

## Step 5 — CPU smoke test

Run `& $p segmentation/smoke.py`. With seed 42, sample 20 distinct training rows without replacement, shuffle them each epoch and train a fresh default U-Net for two epochs in batches of four. Adam uses learning rate 0.001. The objective adds binary cross-entropy with logits to soft Dice loss averaged over images. The differentiable loss is separate from binary evaluation metrics. The script checks finite losses and gradients, writes every update to loss.csv and records epoch means in smoke.json. No model is saved or evaluated. These training losses check the pipeline only.

## Step 6 — Progress note

See [PROGRESS.md](../PROGRESS.md). To reproduce the segmentation evidence, run the three preceding commands in order. Verify the shape report, audit totals, and loss log against the note. Earlier classifier artifacts remain local and are not required to rerun model shape checks.
