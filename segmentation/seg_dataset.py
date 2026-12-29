"""Read original paired masks and images using the existing split as a manifest."""
import csv
import hashlib
import io
import json
import zipfile
from pathlib import Path

import cv2
import h5py
import numpy as np
import torch
from torch.utils.data import Dataset

HERE = Path(__file__).resolve().parent
LOCAL = HERE.parent / "classifier" / "local"
SPLITS = LOCAL / "three" / "splits.csv"
PARTS = ("train", "validation", "test")
LABELS = {1: "meningioma", 2: "glioma", 3: "pituitary"}


def manifest():
    groups = {name: [] for name in PARTS}
    owners = {}
    seen = set()
    with SPLITS.open(encoding="utf-8-sig", newline="") as f:
        for row in csv.DictReader(f):
            pid, split = row["patient_id"].strip(), row["split"]
            if not pid or owners.setdefault(pid, split) != split:
                raise ValueError("Missing patient ID or patient present in multiple splits")
            name = Path(row["path"]).stem + ".mat"
            if name in seen:
                raise ValueError("Duplicate slice in split manifest")
            seen.add(name)
            groups[split].append((name, pid, row["label"]))
    if not all(groups.values()):
        raise ValueError("Empty split")
    return groups


def archive_index():
    locations = {}
    for archive in sorted((LOCAL / "raw").glob("brainTumorDataPublic_*.zip")):
        with zipfile.ZipFile(archive) as z:
            for name in z.namelist():
                if name.endswith(".mat"):
                    if name in locations:
                        raise ValueError("Duplicate archive member")
                    locations[name] = archive
    return locations


class SegDataset(Dataset):
    def __init__(self, split):
        self.rows = manifest()[split]
        self.locations = archive_index()
        self.handles = {}

    def __len__(self):
        return len(self.rows)

    def close(self):
        for handle in self.handles.values():
            handle.close()
        self.handles.clear()

    def __getitem__(self, index):
        name, pid, label = self.rows[index]
        archive = self.locations[name]
        if archive not in self.handles:
            self.handles[archive] = zipfile.ZipFile(archive)
        with h5py.File(io.BytesIO(self.handles[archive].read(name)), "r") as f:
            g = f["cjdata"]
            source_pid = g["PID"][()].astype("<u2").tobytes().decode("utf-16-le").strip().strip("\x00").strip()
            if source_pid != pid or LABELS[g["label"][()].item()] != label:
                raise ValueError(f"{name}: source metadata mismatch")
            if "image" not in g or "tumorMask" not in g:
                raise ValueError(f"{name}: missing image or mask")
            image, mask = g["image"][()].T, g["tumorMask"][()].T
        if image.ndim != 2 or image.shape != mask.shape:
            raise ValueError(f"{name}: shape mismatch")
        if not np.isfinite(image).all() or not np.isfinite(mask).all():
            raise ValueError(f"{name}: nonfinite data")
        x = cv2.resize(image.astype(np.float32), (128, 128), interpolation=cv2.INTER_AREA)
        x -= x.min()
        if x.max() == 0:
            raise ValueError(f"{name}: constant image")
        x /= x.max()
        y = cv2.resize((mask != 0).astype(np.float32), (128, 128), interpolation=cv2.INTER_NEAREST)
        assert x.shape == y.shape == (128, 128)
        assert 0 <= x.min() <= x.max() <= 1 and np.all((y == 0) | (y == 1))
        return torch.from_numpy(x[None]), torch.from_numpy(y[None])


if __name__ == "__main__":
    expected = manifest()
    assert set(archive_index()) == {r[0] for rows in expected.values() for r in rows}
    counts = {}
    for split in PARTS:
        data = SegDataset(split)
        checked = 0
        try:
            for i in range(len(data)):
                image, mask = data[i]
                assert image.shape == mask.shape == (1, 128, 128)
                checked += 1
        finally:
            data.close()
        assert checked == len(expected[split])
        counts[split] = dict(pairs=checked, patients=len({r[1] for r in data.rows}))
        print(split, counts[split], flush=True)
    result = dict(split_sha256=hashlib.sha256(SPLITS.read_bytes()).hexdigest(),
                  splits=counts, total_pairs=sum(c["pairs"] for c in counts.values()),
                  shared_patient_ids=0, missing_masks=0, shape_mismatches=0)
    (HERE / "pair_check.json").write_text(json.dumps(result, indent=2))
    print("All source pairs validated against splits.csv")
