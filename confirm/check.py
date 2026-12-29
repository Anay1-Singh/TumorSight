"""From repository root: classifier/local/venv/Scripts/python.exe -B confirm/check.py"""
import os
os.environ["CUDA_VISIBLE_DEVICES"] = "-1"
import csv
import hashlib
import io
import json
import re
import sys
import zipfile
from collections import Counter
from contextlib import ExitStack
from pathlib import Path
from unittest.mock import patch

import h5py
import numpy as np
import torch

OUT = Path(__file__).resolve().parent
ROOT = OUT.parent
sys.path[:0] = [str(ROOT / "segmentation"), str(ROOT / "classifier")]
from seg_dataset import SegDataset, manifest, archive_index, LOCAL
from unet import UNet
from metrics import dice, iou

BASE = LOCAL / "three"


def save(file, data):
    (OUT / file).write_text(data + "\n", encoding="utf-8")


def table(name, fields, rows):
    with (OUT/name).open("w", newline="", encoding="utf-8") as f:
        writer = csv.writer(f)
        writer.writerow(fields.split())
        writer.writerows(rows)


def digest(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def main():
    torch.set_num_threads(2)
    files = ["best.pt", "results.json", "splits.csv"]
    before = {k: digest(BASE/k) for k in files}
    groups = manifest()
    membership = {name: part for part, rows in groups.items() for name, _, _ in rows}
    with (BASE/"validation_errors/errors.csv").open(newline="", encoding="utf-8") as f:
        records = list(csv.DictReader(f))
    errors = {r["source_file"]: r for r in records}
    assert len(errors) == len(records) and all(membership[n]=="validation" for n in errors)
    log = Counter()
    original = zipfile.ZipFile.open

    def tracked(z, member, *args, **kwargs):
        name = getattr(member, "filename", member)
        if name.endswith(".mat"):
            split = membership[name]
            if phase != "mask_sizes" and split != "validation":
                raise RuntimeError("Non-validation slice access denied")
            log[phase, split] += 1
        return original(z, member, *args, **kwargs)

    with patch.object(zipfile.ZipFile, "open", tracked), ExitStack() as stack:
        phase = "mask_sizes"
        handles = {}
        locations = archive_index()
        assert set(locations) == set(membership)

        def source(name):
            archive = locations[name]
            if archive not in handles:
                handles[archive] = stack.enter_context(zipfile.ZipFile(archive))
            return h5py.File(io.BytesIO(handles[archive].read(name)), "r")

        sizes, dist = [], Counter()
        for part, rows in groups.items():
            for name, pid, true in rows:
                with source(name) as f:
                    w, h = f["cjdata/tumorMask"].shape
                status = ("error" if name in errors else "correct") if part == "validation" else ""
                sizes.append((name, part, w, h, status))
                dist[w,h,"all"] += 1
                dist[w,h,part] += 1
                if status:
                    dist[w,h,status] += 1
        table("mask_sizes.csv", "source_file split width height validation_status", sizes)
        dims = sorted({(w,h) for _,_,w,h,_ in sizes}, key=lambda s:s[0]*s[1])
        def size(pair):
            return f"{pair[0]} × {pair[1]}"
        mask = ["|Native pixels|All|Train|Validation|Test|Validation correct|Validation errors|",
                "|---|---:|---:|---:|---:|---:|---:|"]
        for w,h in dims:
            counts = [dist[w,h,c] for c in ("all","train","validation","test","correct","error")]
            mask.append("|"+size((w,h))+"|"+"|".join(map(str,counts))+"|")
        mask += ["", f"Minimum {size(dims[0])}. Maximum {size(dims[-1])}. Total {len(sizes):,} masks."]
        print("Mask inventory complete", flush=True)

        phase = "coverage"
        coverage = []
        for name,pid,true in groups["validation"]:
            err = errors.get(name)
            pred = err["predicted_label"] if err else true
            with source(name) as f:
                g = f["cjdata"]
                assert g["image"].shape == g["tumorMask"].shape
                area = int(np.count_nonzero(g["tumorMask"][()]))
                pixels = int(g["image"].size)
            if err:
                assert (pid,true,area)==(err["patient_id"],err["true_label"],int(err["tumour_area_px"]))
                assert pred != true
            coverage.append((name,true,pred,area,pixels,100*area/pixels))
        table("coverage.csv","source_file true_label predicted_label tumour_px full_image_px percent",coverage)
        cov = ["|True → predicted|Slices|Median %|Q1 %|Q3 %|IQR (percentage points)|",
               "|---|---:|---:|---:|---:|---:|"]
        for a,b in [("glioma","glioma"),("glioma","meningioma"),("meningioma","meningioma")]:
            values = [r[-1] for r in coverage if r[1:3]==(a,b)]
            q1,med,q3 = np.percentile(values,[25,50,75],method="linear")
            cov.append(f"|{a} → {b}|{len(values)}|{med:.4f}|{q1:.4f}|{q3:.4f}|{q3-q1:.4f}|")

        phase = "patients"
        totals = Counter(pid for _,pid,_ in groups["validation"])
        counts = Counter(r["patient_id"] for r in records)
        ids = {pid:f"V{i:02d}" for i,pid in enumerate(sorted(totals),1)}
        ranked = sorted(totals,key=lambda p:(-counts[p],ids[p]))
        table("patient_errors.csv","alias patient_id errors validation_slices error_rate",
              [(ids[p],p,counts[p],totals[p],counts[p]/totals[p]) for p in ranked])
        top = sum(counts[p] for p in ranked[:8])
        pat = ["|Patient alias|Errors|Validation slices|Error rate|","|---|---:|---:|---:|"]
        pat.extend(f"|{ids[p]}|{counts[p]}|{totals[p]}|{counts[p]/totals[p]:.2%}|" for p in ranked[:10])
        pat += ["", f"Top eight: {top} of {len(records)} errors ({top/len(records):.2%}). Ties ordered by alias. Raw IDs are confined to the local CSV."]

        phase = "dice"
        data = SegDataset("validation")
        stack.callback(data.close)
        torch.manual_seed(0)
        model = UNet().cpu().eval()
        selected = np.random.default_rng(0).choice(len(data),50,replace=False)
        samples = []
        with torch.inference_mode():
            for i in selected:
                image,target = data[int(i)]
                pred = (model(image.unsqueeze(0))[0].sigmoid() >= 0.5).numpy()
                target = target.numpy()
                samples.append(dict(source_file=data.rows[i][0], tumour=bool(target.any()),
                    dice=dice(pred,target),iou=iou(pred,target)))
        included = [s for s in samples if s["tumour"]]
        result = dict(device="cpu",torch_version=torch.__version__,initialization_seed=0,
             sampling="numpy default_rng(0), validation rows without replacement", threshold=0.5,
             sampled=len(samples), tumour_containing=len(included),
             mean_dice=float(np.mean([s["dice"] for s in included])),
             mean_iou=float(np.mean([s["iou"] for s in included])),
             smoke_weights="Could not run: no saved checkpoint, see PROGRESS.md. No training.",
             samples=samples)
        save("dice_sanity.json",json.dumps(result,indent=2,allow_nan=False))

    after = {k:digest(BASE/k) for k in files}
    previous = json.loads((OUT/"previous_console_hashes.json").read_text())
    docs = {p:re.findall(r"(?i)[a-f0-9]{64}",(ROOT/p).read_text(encoding="utf-8"))
            for p in ("PROGRESS.md","classifier/README.md")}
    check = dict(document_check="Could not run: no SHA-256 values in either named document",
        document_hashes=docs, before=before, after=after, unchanged=before==after,
        previous_console_matches={k:after[k]==previous[k] for k in files},
        split_matches_pair_check=after["splits.csv"]==json.loads((ROOT/"segmentation/pair_check.json").read_text())["split_sha256"],
        mat_reads={phase:{s:log[phase,s] for s in groups} for phase in ("mask_sizes","coverage","patients","dice")},
        access="All checks share split metadata. Only mask_sizes decompresses test MAT records for HDF5 shape metadata. No test image or mask values queried. No test predictions used. results.json hashed as bytes only.")
    save("integrity.json",json.dumps(check,indent=2))
    assert before == after and all(check["previous_console_matches"].values()) and check["split_matches_pair_check"]
    assert log["mask_sizes","test"]==len(groups["test"]) and not any(docs.values())
    write_reports(mask, cov, pat, result, check)


def write_reports(mask, cov, pat, result, check):
    # Interpretations below are specific to the audited run. Fail closed on changed evidence.
    with (OUT/"patient_errors.csv").open(newline="", encoding="utf-8") as f:
        patients = list(csv.DictReader(f))
    counts = [int(row["errors"]) for row in patients]
    rates = {row["alias"]: (int(row["errors"]), int(row["validation_slices"])) for row in patients}
    if (len(patients), sum(counts[:8]), sum(counts), rates.get("V34"), rates.get("V21")) != (35,66,80,(10,10),(8,9)):
        raise ValueError("Patient counts changed. Review interpretation before reporting.")
    if "|512 × 512|3049|2144|434|471|354|80|" not in mask or "|256 × 256|15|0|15|0|15|0|" not in mask:
        raise ValueError("Mask inventory changed. Review interpretation before reporting.")
    intervals = [tuple(map(float, line.split("|")[3:6])) for line in cov[2:]]
    if max(q1 for _,q1,_ in intervals) >= min(q3 for _,_,q3 in intervals):
        raise ValueError("Coverage intervals changed. Review interpretation before reporting.")
    finding = ("**Validation errors clustered by patient.** Eight of 35 patients accounted for "
               "66 of 80 errors (82.5%). V34 had 10 errors in 10 slices (100% error rate) "
               "and V21 had 8 in 9 (88.9%). Slices from the same patient are correlated. "
               "Treating them as independent would overstate the evidence.")
    limitation = ("**Test uncertainty.** The [classifier report](../classifier/local/three/results.json) "
                  "gives a slice-level macro F1 of 84.96% across 471 slices from just 35 patients. "
                  "Similar clustering could make this estimate sensitive to the patient mix. "
                  "Uncertainty may be substantial. Test error concentration was not assessed "
                  "and no patient-level confidence interval was calculated.")
    mask += [""]
    mask.append("**Resolution is a dataset property.** The 512 × 512 size occurred in 3,049 of "
                "3,064 records, including all 80 validation errors and 354 of 369 correctly classified "
                "validation slices (95.9%). This common resolution does not distinguish the errors. "
                "Correct means absent from the saved validation error list.")
    cov += ["", "The interquartile ranges overlap substantially. The differences in median coverage "
            "are small relative to the spread within groups. These data do not establish that small "
            "tumours cause classification errors."]
    pat = [finding, "", *pat]
    for file, title, source, lines in [
        ("patient_errors_summary.md","Validation errors by patient","patient_errors.csv",pat),
        ("mask_size_summary.md","Native mask dimensions","mask_sizes.csv",mask),
        ("coverage_summary.md","Validation coverage (linear percentiles)","coverage.csv",cov)]:
        save(file, "\n".join(["# "+title, "", f"Source: [{source}]({source})", "", *lines]))
    summary = ["# TumorSight CPU confirmation", "",
      "## Main finding · Check 3 — Passed · [patient_errors.csv](patient_errors.csv)", "", *pat, "",
      limitation, "",
      "## Check 1 — Passed · [mask_sizes.csv](mask_sizes.csv)", "", *mask, "",
      "## Check 2 — Passed · [coverage.csv](coverage.csv)", "", *cov, "",
      "## Check 4 — Pipeline only · Passed for random initialization · [dice_sanity.json](dice_sanity.json)", "",
      f"CPU, seed 0, sigmoid threshold ≥ 0.5. Of {result['sampled']} validation slices, {result['tumour_containing']} contained tumour after resizing. Mean Dice {result['mean_dice']:.6f}, mean IoU {result['mean_iou']:.6f}. This confirms that inference and scoring ran on real masks. It provides no evidence of trained segmentation quality.",
      "", "Smoke comparison — **Could not run**. [No checkpoint was saved](../PROGRESS.md). No training was performed.", "",
      "## Check 5 — Could not run the requested document comparison · [integrity.json](integrity.json)", "",
      "Neither [PROGRESS.md](../PROGRESS.md) nor the [classifier README](../classifier/README.md) contains reference hashes. The files were unchanged and matched the [earlier console record](previous_console_hashes.json). The split also matched [pair_check.json](../segmentation/pair_check.json).",
      "", "The confirmation inventory opened 471 test records for native mask dimensions only. It used no test pixel values or predictions. The [earlier pair audit](../segmentation/README.md) separately loaded image–mask pairs across all splits without inference. Only the single classifier evaluation generated test predictions. See [access history](../PROGRESS.md).", "", "A full rerun reopens test metadata. The original command was `classifier/local/venv/Scripts/python.exe -B confirm/check.py`. Inputs include [splits.csv](../classifier/local/three/splits.csv) and [errors.csv](../classifier/local/three/validation_errors/errors.csv). Keep the patient table private."]
    save("SUMMARY.md","\n".join(summary))


if __name__ == "__main__":
    main()
