"""Renders block capitals as extra training samples.

The person's sheet is block capitals. EMNIST is mostly census cursive, which is
why capital A comes back as g. Font capitals are much closer to a drawn block
capital, so they are cheap extra data that does not need his hand.

    python3 scripts/font_samples.py
    python3 scripts/finetune.py --samples /workspace/ml/font-samples
"""
import glob
import json
import os

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont
from scipy import ndimage

OUT = "/workspace/ml/font-samples"
SIZES = (22, 30)
LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"
rng = np.random.default_rng(7)


def normalise(img):
    arr = np.array(img, dtype=np.uint8)
    ys, xs = np.nonzero(arr > 40)
    if len(xs) == 0:
        return None
    sub = arr[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
    h, w = sub.shape
    scale = 20 / max(h, w)
    small = Image.fromarray(sub).resize((max(1, round(w * scale)), max(1, round(h * scale))), Image.BILINEAR)
    canvas = np.zeros((28, 28), dtype=np.uint8)
    a = np.array(small)
    oy, ox = (28 - a.shape[0]) // 2, (28 - a.shape[1]) // 2
    canvas[oy:oy + a.shape[0], ox:ox + a.shape[1]] = a
    return canvas


def main():
    os.makedirs(OUT, exist_ok=True)
    fonts = sorted(glob.glob("/usr/share/fonts/**/*.ttf", recursive=True))[:60]
    crops, index = [], []
    for path in fonts:
        for letter in LETTERS:
            for size in SIZES:
                try:
                    font = ImageFont.truetype(path, size)
                except OSError:
                    continue
                img = Image.new("L", (56, 56), 0)
                ImageDraw.Draw(img).text((8, 6), letter, fill=255, font=font)
                angle = float(rng.uniform(-12, 12))
                img = img.rotate(angle, resample=Image.BILINEAR)
                if rng.random() < 0.4:
                    img = img.filter(ImageFilter.GaussianBlur(rng.uniform(0.4, 1.0)))
                canvas = normalise(img)
                if canvas is None:
                    continue
                if rng.random() < 0.3:
                    canvas = ndimage.grey_erosion(canvas, size=(2, 2)).astype(np.uint8)
                index.append({"sheet": os.path.basename(path), "position": 0, "label": letter,
                              "guess": "", "box": [], "offset": len(crops)})
                crops.append(canvas.reshape(-1))
    np.stack(crops).tofile(os.path.join(OUT, "crops.bin"))
    with open(os.path.join(OUT, "index.json"), "w") as fh:
        json.dump(index, fh)
    print(f"{len(index)} font samples from {len(fonts)} fonts -> {OUT}")


if __name__ == "__main__":
    main()
