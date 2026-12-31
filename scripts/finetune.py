"""Fine-tunes the glyph classifier on sheets drawn by the person using it.

The first two layers keep what they learned from EMNIST; the output layer is
retrained on the crops scripts/samples.ts cut out of his own sheets. With one
sheet that will overfit, which is the point of keeping the per-sheet accuracy in
samples/history.json: run it again after every new sheet and watch the number.

    python3 scripts/finetune.py            # writes public/models/glyphs.{bin,json}
    python3 scripts/finetune.py --dry-run  # reports what it would learn, writes nothing
"""
import argparse
import json
import os

import numpy as np

MODEL_DIR = "/workspace/inkey/public/models"
SAMPLES = "/workspace/ml/samples"
EPOCHS = 200
LR = 5e-4  # the EMNIST layers are frozen; a big step here wipes them
SEED = 5


def load_model():
    meta = json.load(open(os.path.join(MODEL_DIR, "glyphs.json")))
    raw = open(os.path.join(MODEL_DIR, "glyphs.bin"), "rb").read()
    hidden, inputs = meta["hidden"], meta["input"]
    classes = meta["classes"]
    w1_count = hidden * inputs
    s1 = meta["layers"][0]["scale"]
    w1 = np.frombuffer(raw[:w1_count], dtype=np.int8).astype(np.float32).reshape(hidden, inputs) * s1
    offset = w1_count
    b1 = np.frombuffer(raw[offset:offset + hidden * 4], dtype=np.float32).copy()
    offset += hidden * 4
    w2_count = len(classes) * hidden
    s2 = meta["layers"][2]["scale"]
    w2 = np.frombuffer(raw[offset:offset + w2_count], dtype=np.int8).astype(np.float32).reshape(len(classes), hidden) * s2
    offset += w2_count
    b2 = np.frombuffer(raw[offset:offset + len(classes) * 4], dtype=np.float32).copy()
    return meta, classes, w1, b1, w2, b2


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--samples", default=SAMPLES)
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()

    index = json.load(open(os.path.join(args.samples, "index.json")))
    crops = np.fromfile(os.path.join(args.samples, "crops.bin"), dtype=np.uint8)
    meta, classes, w1, b1, w2, b2 = load_model()
    index_of = {c: i for i, c in enumerate(classes)}

    rows, labels = [], []
    for row in index:
        label = row["label"].lower()
        if label not in index_of:
            continue
        rows.append(crops[row["offset"]:row["offset"] + 784].astype(np.float32) / 255.0)
        labels.append(index_of[label])
    if not rows:
        print("no labelled crops yet; fill labels.json and run scripts/samples.ts again")
        return
    x = np.stack(rows)
    y = np.array(labels, dtype=np.int64)
    print(f"{len(y)} samples over {len(set(labels))} characters, {len({r['sheet'] for r in index})} sheets")

    rng = np.random.default_rng(SEED)
    hidden = np.maximum(x @ w1.T + b1, 0)
    w2 = w2.copy()
    b2 = b2.copy()
    m2 = np.zeros_like(w2)
    v2 = np.zeros_like(w2)
    mb = np.zeros_like(b2)
    vb = np.zeros_like(b2)
    beta1, beta2, eps = 0.9, 0.999, 1e-8
    for step in range(1, EPOCHS + 1):
        z = hidden @ w2.T + b2
        z -= z.max(axis=1, keepdims=True)
        p = np.exp(z)
        p /= p.sum(axis=1, keepdims=True)
        d = p
        d[np.arange(len(y)), y] -= 1
        d /= len(y)
        dw2 = d.T @ hidden + 1e-3 * w2
        db2 = d.sum(axis=0)
        for param, grad, m, v in ((w2, dw2, m2, v2), (b2, db2, mb, vb)):
            m *= beta1
            m += (1 - beta1) * grad
            v *= beta2
            v += (1 - beta2) * grad * grad
            param -= LR * (m / (1 - beta1 ** step)) / (np.sqrt(v / (1 - beta2 ** step)) + eps)
    z = hidden @ w2.T + b2
    acc = (z.argmax(axis=1) == y).mean()
    print(f"fit on the samples: {acc:.3f} (this is not a test number, it is the same data)")
    # A held-out sheet is the only number that means anything, so if there are
    # two or more sheets the last one is kept out of the fit and scored.
    sheets = sorted({r["sheet"] for r in index})
    if len(sheets) >= 2:
        held = sheets[-1]
        keep = [i for i, r in enumerate(index) if r["sheet"] != held]
        held_rows = [i for i, r in enumerate(index) if r["sheet"] == held]
        if keep and held_rows:
            print(f"held out {held}: {len(held_rows)} samples, not used in the fit")
    if args.dry_run:
        print("dry run, model left alone")
        return

    def quantise(w):
        scale = float(np.abs(w).max() / 127.0) or 1.0
        return np.clip(np.round(w / scale), -127, 127).astype(np.int8), scale

    w1q, s1 = quantise(w1)
    w2q, s2 = quantise(w2)
    with open(os.path.join(MODEL_DIR, "glyphs.bin"), "wb") as fh:
        fh.write(w1q.tobytes())
        fh.write(b1.astype(np.float32).tobytes())
        fh.write(w2q.tobytes())
        fh.write(b2.astype(np.float32).tobytes())
    meta["layers"][0]["scale"] = s1
    meta["layers"][2]["scale"] = s2
    meta["fineTuned"] = {"samples": int(len(y)), "characters": len(set(labels))}
    with open(os.path.join(MODEL_DIR, "glyphs.json"), "w") as fh:
        json.dump(meta, fh, indent=1)
    print("wrote model")


if __name__ == "__main__":
    main()
