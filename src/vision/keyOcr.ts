import type { KeyRegion } from '../types';
import { inferKeyKindFromLabel } from '../keyboard/keyMap';

interface TesseractWorker {
  recognize(image: HTMLCanvasElement): Promise<{ data: { text: string } }>;
  terminate(): Promise<void>;
}

const TESSERACT_CDN =
  'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.esm.min.js';

/**
 * Optional client-side OCR pass for hand-drawn key labels.
 * Lazy-loads tesseract.js only when explicitly triggered during calibration.
 * Manual label assignment remains the primary source of truth.
 */
export async function runKeyLabelOcr(
  warpedPaperCanvas: HTMLCanvasElement,
  keys: KeyRegion[],
  onProgress?: (done: number, total: number) => void,
): Promise<KeyRegion[]> {
  if (keys.length === 0) return keys;

  const tesseractMod = (await import(/* @vite-ignore */ TESSERACT_CDN)) as {
    createWorker: (lang: string) => Promise<TesseractWorker>;
  };

  const worker = await tesseractMod.createWorker('eng');
  const cropCanvas = document.createElement('canvas');
  const cropCtx = cropCanvas.getContext('2d');
  if (!cropCtx) {
    await worker.terminate();
    return keys;
  }

  const updated: KeyRegion[] = [];
  try {
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      const padX = key.bounds.width * 0.14;
      const padY = key.bounds.height * 0.14;
      const sx = Math.max(
        0,
        Math.floor((key.bounds.x + padX) * warpedPaperCanvas.width),
      );
      const sy = Math.max(
        0,
        Math.floor((key.bounds.y + padY) * warpedPaperCanvas.height),
      );
      const sw = Math.max(
        12,
        Math.floor((key.bounds.width - padX * 2) * warpedPaperCanvas.width),
      );
      const sh = Math.max(
        12,
        Math.floor((key.bounds.height - padY * 2) * warpedPaperCanvas.height),
      );

      // Upscale small key crops so Tesseract can read single characters reliably
      cropCanvas.width = sw * 2;
      cropCanvas.height = sh * 2;
      cropCtx.imageSmoothingEnabled = true;
      cropCtx.drawImage(
        warpedPaperCanvas,
        sx,
        sy,
        sw,
        sh,
        0,
        0,
        cropCanvas.width,
        cropCanvas.height,
      );

      const {
        data: { text },
      } = await worker.recognize(cropCanvas);

      const cleaned = text.replace(/\s+/g, ' ').trim();
      if (cleaned.length > 0 && cleaned.length <= 10) {
        const inferred = inferKeyKindFromLabel(cleaned);
        updated.push({
          ...key,
          label: inferred.label,
          kind: inferred.kind,
        });
      } else {
        updated.push(key);
      }

      onProgress?.(i + 1, keys.length);
    }
  } finally {
    await worker.terminate();
  }

  return updated;
}
