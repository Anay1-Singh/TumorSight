"""CPU overlap metrics for binary masks. Both masks empty gives Dice = IoU = 1."""

import numpy as np

EPSILON = 1e-8


def _counts(pred, target):
    pred, target = np.asarray(pred), np.asarray(target)
    if pred.shape != target.shape:
        raise ValueError("Mask shapes must match")
    for mask in (pred, target):
        if not np.all((mask == 0) | (mask == 1)):
            raise ValueError("Expected binary masks containing only 0 or 1")
    intersection = np.count_nonzero(np.logical_and(pred, target))
    total = np.count_nonzero(pred) + np.count_nonzero(target)
    return intersection, total


def dice(pred, target):
    """Return the Dice coefficient. Two empty masks score 1."""
    intersection, total = _counts(pred, target)
    if total == 0:
        return 1.0
    return 2 * intersection / max(total, EPSILON)


def iou(pred, target):
    """Return intersection over union. Two empty masks score 1."""
    intersection, total = _counts(pred, target)
    union = total - intersection
    if union == 0:
        return 1.0
    return intersection / max(union, EPSILON)
