# TumorSight classifier

Research prototype only. This is not clinically validated and cannot support diagnosis. Medical decisions require a doctor.

## Data and tasks

Jun Cheng, [brain tumor dataset, Figshare v8](https://doi.org/10.6084/m9.figshare.1512427.v8), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The [release README](https://ndownloader.figshare.com/files/51340418) documents 3,064 contrast-enhanced T1 MRI slices and 233 patients. The three labels are meningioma (1), glioma (2) and pituitary tumour (3). There are no no-tumour controls. The three-class experiment assumes a tumour is present and cannot detect its absence.

The scripts work relative to this directory. Use Python 3.11. All downloads, patient IDs, caches, checkpoints and evaluation outputs stay under ignored `local/`. Do not publish the manifests. The website and its illustration assets are independent of training.

## Run from the repository root

PowerShell, using a new virtual environment on a drive with free space:

```powershell
py -3.11 -m venv classifier/local/venv
$p = "classifier/local/venv/Scripts/python.exe"
$env:TORCH_HOME = "$PWD/classifier/local/torch"
# For NVIDIA CUDA 12.6 compatible drivers install the matching wheels first:
# & $p -m pip install torch==2.8.0 torchvision==0.23.0 --index-url https://download.pytorch.org/whl/cu126
& $p -m pip install -r classifier/requirements.txt
& $p -c "import torch; print(torch.cuda.is_available())"
& $p classifier/test_baseline.py
& $p classifier/prepare.py
& $p classifier/train.py --task three
```

On Linux use python3.11 -m venv and classifier/local/venv/bin/python. If CUDA is unavailable, the run uses CPU float32. The CPU run cannot establish a GPU memory figure.

Preparation downloads and verifies the four original ZIPs against Figshare MD5 values, or reuses the original unmodified archives under `classifier/local/raw/`. Each archive contains numbered MATLAB v7.3 files. We decode the original cjdata.PID as UTF-16 and stop on missing IDs. We transpose cjdata.image from MATLAB storage, resize grayscale arrays with OpenCV INTER_AREA, then scale each slice by its own min and max. Cached .npy arrays are 224 × 224 float32. Masks and outlines are excluded. Paths in the CSVs are relative to classifier/local and point to these cached inputs.

## Protocol

- `local/three/slices.csv` contains path, patient_id, label. `splits.csv` adds split. Two GroupShuffleSplit calls use seed 42 to reserve 15% of patients for test and about 15% for validation. Patient counts determine proportions. IDs are checked during preparation and again before fitting. The split replaces the supplied cross-validation folds.
- Pretrained torchvision ResNet50 ImageNet V2 receives grayscale repeated over RGB with ImageNet normalization. The frozen trunk stays in evaluation mode. Its training and validation features are cached separately in float16. The final residual block and replacement linear head are fine-tuned for five epochs with AdamW, learning rate 0.0001, weight decay 0.01, batch size 16. Cross-entropy weights are inverse training slice frequencies, N / (K × class count).
- CUDA uses AMP and GradScaler. Peak allocated tensor memory is printed in bytes, excluding driver and reserved memory. The small trainable portion and cached activations target a 6 GB GPU. Exact numerical reproducibility across devices is not guaranteed.
- Minimum weighted validation loss selects `best.pt` (full model state under model, class order, epoch and validation loss). Training then restores the checkpoint for a single classifier test evaluation. The separate mask inventory and image–mask integrity audit are documented in [PROGRESS.md](../PROGRESS.md). `test.started` blocks rerunning this evaluation, even following an interruption. Do not delete it or tune against test metrics.
- `local/three/results.json` contains seed, dataset version, split hash, sizes, parameters and slice-level test metrics. Matrix rows are true classes, columns predicted classes in the recorded order. Multiple slices from a patient remain correlated. No patient-level performance is inferred.

## Four-class experiment

Only proceed with separately licensed, comparable no-tumour scans with documented patient IDs. Check patient identity across sources and confirm there is no overlap before preparing. Source or acquisition differences can make the fourth class artificially easy. Results from a mixed-source split cannot establish generalization across hospitals.

Place the control files and a UTF-8 controls.csv under classifier/local. Required fields are path (grayscale image relative to controls.csv), patient_id (real source ID), and label (exactly no_tumour). Keep ID strings consistent and supply the actual source citation, version and licence in the version argument. No IDs are inferred from filenames.

```powershell
& $p classifier/prepare.py --controls classifier/local/controls.csv --control-version "SOURCE DOI, VERSION, LICENCE"
& $p classifier/train.py --task four
```

This produces separate outputs in `local/four/`. The split is recomputed for the full cohort. Treat it as a separate experiment and keep hyperparameters fixed. No fourth class is synthesized.


## Step 1 — Validation error analysis (CPU only)

Use the existing three-class checkpoint, cached inputs, split and four original Cheng v8 ZIP archives. From the repository root in PowerShell run:

```powershell
& classifier/local/venv/Scripts/python.exe -X utf8 classifier/validation_errors.py
```

This is a read-only analysis of the baseline. It selects only validation rows before loading images, restores best.pt on CPU in evaluation mode and reproduces the original float16 feature round trip. It checks the hashes of best.pt, splits.csv and results.json before and after. It does not run train.py, fit parameters or evaluate the test set.

Outputs in classifier/local/three/validation_errors/ are private. errors.csv contains source patient IDs. summary.md aggregates errors by direction. examples.png shows the first two distinct patients available per error direction in split order, with reference contours, true → predicted labels, file IDs and native mask areas.

Each cached array stem maps back to the same numbered .mat file. The script verifies patient and class labels before counting nonzero native mask pixels. tumour_fraction divides this count by the native image size. The files lack within-scan indices and scan boundaries, so slice_index and edge_slice are unknown. File numbers do not establish slice order. Outlines are dataset annotations, not predictions.

## Step 2 — Binary mask metrics on CPU

From the repository root in PowerShell run:

```powershell
$env:CUDA_VISIBLE_DEVICES = "-1"
& classifier/local/venv/Scripts/python.exe classifier/test_metrics.py
```

The NumPy functions in metrics.py take one pair of equal-shaped, binary masks (boolean or 0/1). Threshold probabilities before calling them. Both masks empty scores 1 for Dice and IoU. One empty mask scores 0 for both. The denominator floor of 1e-8 preserves exact scores for nonempty inputs.

The half-overlap test uses two foreground pixels per mask, with one shared pixel and three in the union. Expected Dice is 1/2 and IoU is 1/3. All tests use synthetic masks and measure implementation correctness only.
