"""Prepare verified Cheng v8 archives. Keep all clinical data out of Git."""
import argparse
import csv
import hashlib
import io
import json
import zipfile
from pathlib import Path
from urllib.request import Request, urlopen

import cv2
import h5py
import numpy as np
from sklearn.model_selection import GroupShuffleSplit

ROOT = Path(__file__).resolve().parent / "local"
SEED = 42
CLASSES = ["glioma", "meningioma", "pituitary"]
VERSION = "10.6084/m9.figshare.1512427.v8"
FILES = {
    3381290: "74b949ad33f042e6e103523091cd1428",
    3381296: "7e8a875500d2c8a346f270538e29890e",
    3381293: "8227bf6080cb71f15a88be8d25c79ae7",
    3381302: "b378a80d6174e5317d59eb28430c6652",
}
SIZES = {3381290: 214401279, 3381296: 217848429,
         3381293: 215563856, 3381302: 231679762}


def download(fid, part):
    """Resume interrupted Figshare transfers at the last complete chunk."""
    url = f"https://ndownloader.figshare.com/files/{fid}"
    with part.open("ab") as dst:
        while dst.tell() < SIZES[fid]:
            start = dst.tell()
            end = min(start + 4_000_000, SIZES[fid]) - 1
            for attempt in range(5):
                try:
                    request = Request(url, headers={"Range": f"bytes={start}-{end}"})
                    with urlopen(request, timeout=60) as response:
                        if response.status != 206:
                            raise OSError("Expected partial content")
                        block = response.read()
                    if len(block) != end - start + 1:
                        raise OSError("Truncated chunk")
                    break
                except OSError:
                    if attempt == 4:
                        raise
            dst.write(block)


def archives():
    raw = ROOT / "raw"
    raw.mkdir(exist_ok=True, parents=True)
    for i, (fid, digest) in enumerate(FILES.items()):
        path = raw / f"brainTumorDataPublic_{766*i+1}-{766*(i+1)}.zip"
        if not path.exists():
            part = path.with_suffix(".part")
            download(fid, part)
            with part.open("rb") as f:
                if hashlib.file_digest(f, "md5").hexdigest() != digest:
                    raise ValueError(f"Incomplete download: {part}")
            part.replace(path)
        with path.open("rb") as f:
            if hashlib.file_digest(f, "md5").hexdigest() != digest:
                raise ValueError(f"Invalid archive, remove and retry: {path}")
        yield path


def patient(value):
    pid = value.strip().strip("\x00").strip()
    if not pid or pid.lower() in {"unknown", "none", "nan", "n/a", "null"}:
        raise ValueError("Missing patient ID. Stopping without inferring identity.")
    return pid


def cache(image, path):
    if image is None or image.ndim != 2 or not np.isfinite(image).all():
        raise ValueError(f"Expected a finite grayscale image for {path}")
    image = cv2.resize(image.astype(np.float32), (224, 224), interpolation=cv2.INTER_AREA)
    image -= image.min()
    if image.max() == 0:
        raise ValueError(f"Constant image for {path}")
    image /= image.max()
    with path.with_suffix(".tmp").open("wb") as f:
        np.save(f, image)
    path.with_suffix(".tmp").replace(path)


def cheng():
    labels = {1: "meningioma", 2: "glioma", 3: "pituitary"}
    rows = []
    folder = ROOT / "cheng-v8"
    folder.mkdir(exist_ok=True, parents=True)
    for path in archives():
        with zipfile.ZipFile(path) as z:
            for name in z.namelist():
                if not name.endswith(".mat"):
                    continue
                dest = folder / (str(int(Path(name).stem)) + ".npy")
                with h5py.File(io.BytesIO(z.read(name)), "r") as mat:
                    data = mat["cjdata"]
                    if "PID" not in data:
                        raise ValueError(f"{name}: missing cjdata.PID; stopped")
                    pid = patient(data["PID"][()].astype("<u2").tobytes().decode("utf-16-le"))
                    label = labels[data["label"][()].item()]
                    if not dest.exists():
                        cache(data["image"][()].T, dest)
                rows.append((dest.relative_to(ROOT).as_posix(), pid, label))
        print(path.name, len(rows), flush=True)
    if len(rows) != 3064 or len(set(r[0] for r in rows)) != 3064:
        raise ValueError("Incomplete Cheng v8 dataset")
    return sorted(rows)


def controls(manifest, known):
    rows = []
    folder = ROOT / "controls"
    folder.mkdir(exist_ok=True)
    with manifest.open(encoding="utf-8-sig", newline="") as f:
        for row in csv.DictReader(f):
            pid = patient(row["patient_id"])
            if pid in known or row["label"] != "no_tumour":
                raise ValueError("Resolve patient overlap or invalid control labels before training")
            path = manifest.parent / row["path"]
            with path.open("rb") as src:
                digest = hashlib.file_digest(src, "sha256").hexdigest()
            dest = folder / (digest + ".npy")
            if not dest.exists():
                cache(cv2.imread(str(path), cv2.IMREAD_GRAYSCALE | cv2.IMREAD_ANYDEPTH), dest)
            rows.append((dest.relative_to(ROOT).as_posix(), pid, "no_tumour"))
    if not rows or len(set(r[0] for r in rows)) != len(rows):
        raise ValueError("Empty or duplicate controls")
    return sorted(rows)


def split(rows):
    groups = np.array([r[1] for r in rows])
    def divide(indices, fraction):
        splitter = GroupShuffleSplit(n_splits=1, test_size=fraction, random_state=SEED)
        a, b = next(splitter.split(indices, groups=groups[indices]))
        return indices[a], indices[b]
    pool, test = divide(np.arange(len(rows)), 0.15)
    train, val = divide(pool, 0.15 / 0.85)
    parts = dict(train=train, validation=val, test=test)
    owners = {}
    result = []
    for name, indices in parts.items():
        if {rows[i][2] for i in indices} != {r[2] for r in rows}:
            raise ValueError(f"{name} lacks a class; more patients required")
        for i in indices:
            assert owners.setdefault(groups[i], name) == name, "Patient leakage"
            result.append((*rows[i], name))
        print(name, len(indices), "slices,", len(set(groups[indices])), "patients")
    assert len(result) == len(rows)
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--controls", type=Path)
    parser.add_argument("--control-version")
    args = parser.parse_args()
    if bool(args.controls) != bool(args.control_version):
        parser.error("Supply both --controls and --control-version")
    out = ROOT / ("four" if args.controls else "three")
    out.mkdir(parents=True, exist_ok=True)
    if (out / "test.started").exists():
        raise SystemExit("Test already opened; refusing to replace this split")
    rows = cheng()
    if args.controls:
        rows.extend(controls(args.controls, {r[1] for r in rows}))
    parts = split(rows)
    for name, table, fields in [("slices", rows, ["path","patient_id","label"]),
                                ("splits", parts, ["path","patient_id","label","split"])]:
        with (out / (name+".csv")).open("w", newline="", encoding="utf-8") as f:
            writer = csv.writer(f)
            writer.writerow(fields)
            writer.writerows(table)
    (out / "dataset.json").write_text(json.dumps(dict(cheng=VERSION, controls=args.control_version, seed=SEED)))

