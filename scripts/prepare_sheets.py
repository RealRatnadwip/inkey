"""Turns photographed sheets into the grayscale dumps the reader harness reads.

Run this first, then scripts/samples.ts, then scripts/finetune.py.

    python3 scripts/prepare_sheets.py /downloads/sheet-1.jpg /downloads/sheet-2.jpg

Writes one <name>.bin (8-bit gray, row major) and one <name>.size.json next to
the photos, into the folder given by --out (default /workspace/ml/sheets).
"""
import argparse
import json
import os

import numpy as np
from PIL import Image, ImageOps


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("photos", nargs="+")
    ap.add_argument("--out", default="/workspace/ml/sheets")
    args = ap.parse_args()
    os.makedirs(args.out, exist_ok=True)
    for path in args.photos:
        image = ImageOps.exif_transpose(Image.open(path)).convert("L")
        width, height = image.size
        name = os.path.splitext(os.path.basename(path))[0]
        gray = np.array(image, dtype=np.uint8)
        gray.tofile(os.path.join(args.out, f"{name}.bin"))
        with open(os.path.join(args.out, f"{name}.size.json"), "w") as fh:
            json.dump({"width": width, "height": height, "source": path}, fh)
        print(f"{name}: {width}x{height}")


if __name__ == "__main__":
    main()
