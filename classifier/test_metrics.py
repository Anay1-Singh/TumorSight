"""Synthetic CPU tests. No MRI inputs or classifier artifacts required."""

import unittest

import numpy as np

from metrics import dice, iou


class MaskMetrics(unittest.TestCase):
    def setUp(self):
        self.left = np.array([[1, 0], [1, 0]], dtype=np.uint8)
        self.empty = np.zeros_like(self.left)

    def check_scores(self, a, b, expected_dice, expected_iou):
        for pred, target in ((a, b), (b, a)):
            self.assertAlmostEqual(dice(pred, target), expected_dice)
            self.assertAlmostEqual(iou(pred, target), expected_iou)

    def test_identical(self):
        self.check_scores(self.left, self.left.copy(), 1, 1)

    def test_disjoint(self):
        self.check_scores(self.left, 1 - self.left, 0, 0)

    def test_half_overlap(self):
        # Each mask has two positive pixels. One is shared, three in union.
        top = np.array([[True, True], [False, False]])
        self.check_scores(self.left, top, 1 / 2, 1 / 3)

    def test_both_empty(self):
        self.check_scores(self.empty, self.empty, 1, 1)

    def test_one_empty(self):
        self.check_scores(self.left, self.empty, 0, 0)

    def test_unequal_areas(self):
        self.check_scores(self.left, np.ones_like(self.left), 2 / 3, 1 / 2)

    def test_incompatible_shapes(self):
        for metric in (dice, iou):
            with self.assertRaises(ValueError):
                metric(self.left, self.left[:1])

    def test_nonbinary_input(self):
        for metric in (dice, iou):
            with self.assertRaises(ValueError):
                metric(self.left, self.left * 0.7)


if __name__ == "__main__":
    unittest.main(verbosity=2)
