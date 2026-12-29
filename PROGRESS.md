# TumorSight progress

## Done and measured

**Main finding — validation errors clustered by patient.** Eight of 35 patients accounted for 66 of 80 errors (82.5%). The classifier misclassified 10 of 10 slices for V34 and 8 of 9 for V21 (88.9%). These are within-patient slice error rates. Patient breakdown (local `confirm/patient_errors_summary.md`)

**Limitations.** Slices from the same patient are correlated. Counting them as independent observations would overstate the evidence. The three-class classifier (local `classifier/local/three/results.json`) achieved 84.96% slice-level macro F1 on 471 test slices from only 35 patients. Similar clustering could affect this estimate. Uncertainty may be substantial. Neither test clustering nor a patient-level confidence interval was measured.

**Test access.** Test-set metadata (mask dimensions) read once for inventory; no test predictions generated apart from the single classifier evaluation.

The confirmation inventory (local `confirm/integrity.json`) opened 471 test records for dimensions only. It used no test pixel values or predictions. Separately, the earlier [segmentation pair audit](segmentation/README.md) loaded images and masks across all splits to check data integrity without running a model.

- **Resolution.** The 512 × 512 size is a dataset property. It occurred in all 80 validation errors and 354 of 369 correct slices (95.9%). It does not distinguish the errors here. Mask inventory (local `confirm/mask_size_summary.md`)
- **Coverage.** Median coverage was 1.82% for correctly classified gliomas, 1.28% for gliomas predicted as meningiomas and 0.97% for correctly classified meningiomas. The interquartile ranges overlap substantially. Differences between medians are small relative to within-group spread and do not establish a cause. Coverage summary (local `confirm/coverage_summary.md`)
- **Pipeline check only.** Randomly initialized weights yielded mean Dice 0.027 on 50 validation slices. This confirms the code ran on real masks and provides no evidence of trained segmentation quality. Sanity check (local `confirm/dice_sanity.json`)
- **Step 1, prior validation audit.** Of 449 slices from 35 patients, 80 errors involved 18 patients. Of those errors, 72 involved meningioma. Source: validation summary (local `classifier/local/three/validation_errors/summary.md`).
- **Step 2, prior metric checks.** The earlier CPU run passed all 8 synthetic cases defined in [test_metrics.py](classifier/test_metrics.py). The original console log was not saved. These cases test arithmetic only.
- **Step 3, U-Net.** The default 16-channel model has 1,942,289 parameters. The 8-channel variant has 486,409. Both returned finite single-channel logits with shapes (1, 1, 128, 128) and (4, 1, 128, 128). Sources: [shape check](segmentation/shape_check.json), [assertions](segmentation/test_unet.py).
- **Step 4, data audit.** All 3,064 paired records matched. No missing masks, shape mismatches or shared patient IDs across partitions. Sources: [audit](segmentation/pair_check.json), existing split (local `classifier/local/three/splits.csv`).

| Split | Paired slices | Patients |
|---|---:|---:|
| Train | 2,144 | 163 |
| Validation | 449 | 35 |
| Test | 471 | 35 |

- **Step 5, CPU pipeline check only.** Seed 42, 20 training slices, 2 epochs, batch size 4, Adam learning rate 0.001, BCE with logits plus soft Dice loss. Mean loss fell from 1.687387 to 1.607585. Steps 8 and 10 increased relative to their preceding steps. The run completed all finite-loss and gradient checks. Sources: [configuration and means](segmentation/smoke.json), [loss log](segmentation/loss.csv), [checks](segmentation/smoke.py).

| Epoch | Step | Training loss |
|---|---:|---:|
| 1 | 1 | 1.720675 |
| 1 | 2 | 1.715454 |
| 1 | 3 | 1.712922 |
| 1 | 4 | 1.663634 |
| 1 | 5 | 1.624250 |
| 2 | 6 | 1.610698 |
| 2 | 7 | 1.607570 |
| 2 | 8 | 1.635844 |
| 2 | 9 | 1.583895 |
| 2 | 10 | 1.599916 |

## Written but not yet run on GPU

The [U-Net](segmentation/unet.py), [paired dataset](segmentation/seg_dataset.py) and [loss function](segmentation/smoke.py) have been exercised on CPU only. The smoke script deliberately forces CPU execution. GPU memory use and speed remain unmeasured.

## Waiting for GPU or controls

Full segmentation training, validation-based selection and held-out segmentation evaluation remain pending. The smoke run did not produce a performance estimate or a reusable checkpoint. A no-tumour classifier requires licensed, comparable controls with documented patient IDs. This is a research prototype with no clinical validation.
