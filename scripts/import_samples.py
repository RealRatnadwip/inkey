"""Turns the JSON the app exports into the samples the fine-tune reads.

The app keeps every crop he labels by hand on the device. When he exports it, the
file lands in his downloads; this turns it into the same crops.bin and index.json
that scripts/samples.ts writes, so the fine-tuning path does not care which of
the two produced the data.

    python3 scripts/import_samples.py /downloads/inkey-samples-2026-12-31.json
    python3 scripts/finetune.py
"""
import base64
import json
import os
import sys

import numpy as np

OUT = os.environ.get("SAMPLES", "/workspace/ml/samples")


def main():
    if len(sys.argv) < 2:
        print("usage: import_samples.py <exported json>")
        raise SystemExit(2)
    payload = json.load(open(sys.argv[1]))
    samples = payload.get("samples") or []
    crops, index = [], []
    for sample in samples:
        pixels = np.frombuffer(base64.b64decode(sample["pixels"]), dtype=np.uint8)
        if pixels.size != 28 * 28:
            continue
        crops.append(pixels)
        index.append(
            {
                "sheet": sample.get("sheet", "unknown"),
                "position": len(index),
                "label": str(sample.get("char", "")),
                "guess": "",
                "box": [],
                "offset": len(crops) - 1,
            }
        )
    if not crops:
        print("nothing to import")
        return
    os.makedirs(OUT, exist_ok=True)
    np.stack(crops).tofile(os.path.join(OUT, "crops.bin"))
    with open(os.path.join(OUT, "index.json"), "w") as fh:
        json.dump(index, fh, indent=1)
    sheets = len({row["sheet"] for row in index})
    print(f"{len(index)} samples from {sheets} sheet(s) -> {OUT}")


if __name__ == "__main__":
    main()
