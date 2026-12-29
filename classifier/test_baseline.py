import tempfile
import unittest
from pathlib import Path
import numpy as np

from prepare import split, patient, cache, CLASSES
from train import scores


class Protocol(unittest.TestCase):
    def test_missing_id(self):
        for pid in ["", "  ", "unknown", "\x00"]:
            with self.assertRaises(ValueError):
                patient(pid)

    def test_grouping(self):
        rows = [(str(i), str(i//2), CLASSES[(i//2)%3]) for i in range(600)]
        grouped = split(rows)
        self.assertEqual(grouped, split(rows))
        self.assertEqual(len(rows), len(grouped))
        owners = {}
        for _, pid, _, name in grouped:
            self.assertEqual(name, owners.setdefault(pid, name))

    def test_pixels(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "image.npy"
            cache(np.arange(256**2).reshape(256, 256), path)
            x = np.load(path)
            self.assertEqual(x.shape, (224,224))
            self.assertEqual(x.dtype, np.float32)
            self.assertEqual((x.min(), x.max()), (0,1))

    def test_four_class_metrics(self):
        out = scores([0,1,2,3], [0,1,2,2], CLASSES+["no_tumour"])
        self.assertEqual(out["confusion_matrix"][3], [0,0,1,0])
        self.assertEqual(out["per_class"]["no_tumour"]["recall"], 0.0)


if __name__ == "__main__":
    unittest.main()

