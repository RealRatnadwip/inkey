"""Leave-one-out check on the crops cut from his own sheet.

The question this answers: can the classifier learn his hand from a handful of
labelled letters? It fits the whole network on all but one of the crops cut from
his photo, predicts the one held out, and repeats. Nothing about the held-out
letter is in the fit, so the number is honest, and it is the number the real
fine-tune would be working towards as sheets arrive.

    python3 scripts/loo.py [--crops /workspace/ml/crops.bin] [--labels ...]
"""
import argparse
import json

import numpy as np
from scipy import ndimage

MODEL_DIR = "/workspace/inkey/public/models"
EPOCHS = 300
LR = 1e-3
rng = np.random.default_rng(13)


def load_model():
    meta = json.load(open(f"{MODEL_DIR}/glyphs.json"))
    raw = open(f"{MODEL_DIR}/glyphs.bin", "rb").read()
    hidden, inputs = meta["hidden"], meta["input"]
    classes = meta["classes"]
    n1 = hidden * inputs
    w1 = np.frombuffer(raw[:n1], dtype=np.int8).astype(np.float32).reshape(hidden, inputs) * meta["layers"][0]["scale"]
    b1 = np.frombuffer(raw[n1:n1 + hidden * 4], dtype=np.float32).copy()
    off = n1 + hidden * 4
    n2 = len(classes) * hidden
    w2 = np.frombuffer(raw[off:off + n2], dtype=np.int8).astype(np.float32).reshape(len(classes), hidden) * meta["layers"][2]["scale"]
    b2 = np.frombuffer(raw[off + n2:off + n2 + len(classes) * 4], dtype=np.float32).copy()
    return classes, w1, b1, w2, b2


def augment(img):
    dy, dx = rng.integers(-2, 3, size=2)
    img = np.roll(np.roll(img, dy, 0), dx, 1)
    img = ndimage.rotate(img, rng.uniform(-14, 14), reshape=False, order=1, mode="constant", cval=0)
    if rng.random() < 0.5:
        img = ndimage.grey_erosion(img, size=(2, 2)) if rng.random() < 0.5 else ndimage.grey_dilation(img, size=(2, 2))
    if rng.random() < 0.4:
        img = ndimage.gaussian_filter(img, rng.uniform(0.3, 0.9))
    return np.clip(img, 0, 1)


def fit(x, y, classes, w1, b1, w2, b2):
    """Trains every layer, because a new hand needs new features, not just a new
    output layer."""
    w1, b1, w2, b2 = w1.copy(), b1.copy(), w2.copy(), b2.copy()
    params = [w1, b1, w2, b2]
    m = [np.zeros_like(p) for p in params]
    v = [np.zeros_like(p) for p in params]
    beta1, beta2, eps = 0.9, 0.999, 1e-8
    step = 0
    for _ in range(EPOCHS):
        batch = np.stack([augment(x[i]) for i in range(len(x))]).reshape(len(x), -1)
        z1 = batch @ w1.T + b1
        h = np.maximum(z1, 0)
        z2 = h @ w2.T + b2
        z2 -= z2.max(axis=1, keepdims=True)
        p = np.exp(z2)
        p /= p.sum(axis=1, keepdims=True)
        d2 = p
        d2[np.arange(len(y)), y] -= 1
        d2 /= len(y)
        dw2 = d2.T @ h
        db2 = d2.sum(axis=0)
        d1 = (d2 @ w2) * (z1 > 0)
        dw1 = d1.T @ batch
        db1 = d1.sum(axis=0)
        step += 1
        for i, (param, grad) in enumerate(zip(params, [dw1, db1, dw2, db2])):
            m[i] = beta1 * m[i] + (1 - beta1) * grad
            v[i] = beta2 * v[i] + (1 - beta2) * grad * grad
            param -= LR * (m[i] / (1 - beta1 ** step)) / (np.sqrt(v[i] / (1 - beta2 ** step)) + eps)
    return w1, b1, w2, b2


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--crops", default="/workspace/ml/crops.bin")
    ap.add_argument("--pairs", default="/workspace/ml/matched.json")
    args = ap.parse_args()

    pairs = json.load(open(args.pairs))
    crops = np.fromfile(args.crops, dtype=np.uint8).astype(np.float32) / 255.0
    classes, w1, b1, w2, b2 = load_model()
    index_of = {c: i for i, c in enumerate(classes)}

    xs, ys, names = [], [], []
    for p in pairs:
        label = p["letter"].lower()
        if label not in index_of:
            continue
        xs.append(crops[p["index"] * 784:(p["index"] + 1) * 784].reshape(28, 28))
        ys.append(index_of[label])
        names.append(p["letter"])
    x = np.stack(xs)
    y = np.array(ys)

    correct = 0
    guesses = []
    for i in range(len(y)):
        keep = [j for j in range(len(y)) if j != i]
        fw1, fb1, fw2, fb2 = fit(x[keep], y[keep], classes, w1, b1, w2, b2)
        hidden = np.maximum(x[i].reshape(1, -1) @ fw1.T + fb1, 0)
        z = hidden @ fw2.T + fb2
        guess = classes[int(z.argmax())]
        guesses.append(f"{names[i]}->{guess}")
        if guess == classes[y[i]]:
            correct += 1
    print(f"leave one out: {correct}/{len(y)}")
    print(" ".join(guesses))


if __name__ == "__main__":
    main()
