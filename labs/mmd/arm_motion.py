"""Short, reversible foreground tracks in crop coordinates."""
import cv2
import numpy as np


def segment(net, image):
    rgb = cv2.resize(image, (320, 320))[:, :, ::-1].astype(np.float32) / 255
    rgb -= np.float32([.485, .456, .406])
    rgb /= np.float32([.229, .224, .225])
    inp = {net.get_inputs()[0].name: rgb.transpose(2, 0, 1)[None]}
    prob = net.run([net.get_outputs()[0].name], inp)[0][0, 0]
    return cv2.resize(prob, image.shape[1::-1])


def match(a, b, mask, other):
    # Round-trip test rejects mismatches at sleeve edges. Use background
    # features for the camera only, never to propagate a wrist.
    pts = cv2.goodFeaturesToTrack(a, 500, .001, 6, blockSize=5)
    if pts is None:
        return None
    p = pts[:, 0]
    q, ok, err = cv2.calcOpticalFlowPyrLK(a, b, p, None, winSize=(17, 17), maxLevel=3)
    back, valid, _ = cv2.calcOpticalFlowPyrLK(b, a, q, None, winSize=(17, 17), maxLevel=3)
    keep = (ok[:, 0] & valid[:, 0]).astype(bool) & (err[:, 0] < 24)
    keep &= np.linalg.norm(back - p, axis=1) < 1.6
    keep &= ((q >= 0) & (q < a.shape[::-1])).all(axis=1)
    p, q = p[keep], q[keep]
    fg = mask[tuple(p.astype(int).T[::-1])]
    fg2 = other[tuple(q.astype(int).T[::-1])]
    bg = (fg < .08) & (fg2 < .08)
    if bg.sum() < 18:
        return None
    m, inliers = cv2.estimateAffinePartial2D(p[bg], q[bg], ransacReprojThreshold=1.8)
    if (m is None or inliers.mean() < .55 or not .92 < m[0, 0] < 1.08
            or abs(m[1, 0]) > .1 or np.linalg.norm(m[:, 2]) > 60):
        return None
    use = (fg > .25) & (fg2 > .18)
    return m, p[use], q[use]


def advance(pair, points, direction, radius):
    if pair is None:
        return None
    camera, p, q = pair
    if direction < 0:
        p, q = q, p
        camera = cv2.invertAffineTransform(camera)
    residual = q - (p @ camera[:, :2].T + camera[:, 2])
    predicted = points @ camera[:, :2].T + camera[:, 2]
    for i, pt in enumerate(points):
        near = residual[np.sum((p - pt) ** 2, axis=1) < radius ** 2]
        if len(near) < 3:
            return None
        motion = np.median(near, axis=0)
        if np.median(np.linalg.norm(near - motion, axis=1)) > 4:
            return None
        predicted[i] += motion
    return predicted


class Motion:
    def __init__(self, net, data):
        self.net, self.data = net, data
        self.prev = self.mask = None
        self.pairs, self.output = [], []
        self.stride = max(1, round(data["fps"] / 15))

    def add(self, image, row):
        i = len(self.output)
        scale = 480 / max(image.shape[:2])
        small = cv2.resize(image, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
        gray = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY)
        size = self.size = np.array(gray.shape[::-1])
        mask = self.mask if i % self.stride else segment(self.net, small)
        pair = None if not i else match(self.prev, gray, self.mask, mask)
        self.pairs.append(pair)
        self.mask, self.prev = mask, gray
        camera = None
        if pair is not None:
            m = pair[0].copy()
            m[:, :2] *= size[None, :]
            camera = (m / size[:, None]).round(6).flatten().tolist()
        score = cv2.blur(mask, (13, 13))
        body = self.data["frames"][i]["body"]
        def prob(pt):
            x, y = np.clip(np.array(pt[:2]) * size, 0, size - 1).astype(int)
            return round(float(score[y, x]), 2)
        self.output.append([camera] + [
            [prob(row[j+4]), prob(body[j+15]) if body else 0, None, None]
            for j in range(2)])

    def finish(self, rows):
        # Only carry a reliable arm for a fraction of a second. Always
        # terminate tracks at cuts, missing flow or ambiguous foreground.
        limit = max(1, round(self.data["fps"] * .2))
        for j in range(2):
            for direction in (1, -1):
                points = None
                for i in range(len(rows))[::direction]:
                    row = rows[i]
                    slot = self.output[i][j+1]
                    if points is not None and abs(i - start) <= limit:
                        points = advance(self.pairs[i if direction > 0 else i+1], points,
                                         direction, radius)
                        if points is not None:
                            slot[2 if direction > 0 else 3] = [
                                *(points / self.size).round(5).flatten().tolist(), abs(i-start)]
                    if row[4+j][2] >= 2.65 and row[2+j][2] >= 2.3 and slot[0] > .35:
                        points = np.array([row[k+j][:2] for k in (2, 4)]) * self.size
                        start = i
                        radius = np.clip(abs(row[j][1] - row[j+6][1])*self.size[1]*.32, 17, 34)
        return self.output
