"""Run with the same Python environment as refine-arms.py."""
import unittest

import cv2
import numpy as np

from arm_motion import advance, match


class FlowTest(unittest.TestCase):
    def test_camera_and_independent_foreground(self):
        rng = np.random.default_rng(21)
        bg = rng.integers(0, 256, (240, 320), dtype=np.uint8)
        patch = rng.integers(0, 256, (100, 100), dtype=np.uint8)
        first = bg.copy()
        second = cv2.warpAffine(bg, np.float32([[1, 0, 4], [0, 1, -2]]), (320, 240))
        a, b = np.zeros_like(bg), np.zeros_like(bg)
        first[70:170, 110:210] = patch
        a[70:170, 110:210] = 1
        second[71:171, 117:217] = patch
        b[71:171, 117:217] = 1
        pair = match(first, second, a, b)
        self.assertIsNotNone(pair)
        np.testing.assert_allclose(pair[0][:, 2], [4, -2], atol=.35)
        arm = np.float32([[145, 114], [177, 137]])
        moved = advance(pair, arm, 1, 21)
        np.testing.assert_allclose(moved, arm + [7, 1], atol=.5)
        np.testing.assert_allclose(advance(pair, moved, -1, 21), arm, atol=.5)
        self.assertIsNone(advance(pair, arm - 90, 1, 21))

    def test_no_background_evidence(self):
        empty = np.zeros((240, 320), np.uint8)
        self.assertIsNone(match(empty, empty, empty, empty))
        self.assertIsNone(advance(None, None, 1, 18))


if __name__ == "__main__":
    unittest.main()
