/* Classifies 28x28 crops dumped by the python side, so a crop can be checked
   against the model without the whole detection pipeline in the way. */
import { readFileSync } from 'node:fs';
import { Recognizer, type GlyphGuess } from '../src/vision/recognize';
const file = process.argv[2] ?? '/workspace/ml/handpick.bin';
const names = (process.argv[3] ?? '').split(',').filter(Boolean);
const raw = readFileSync(file);
const count = Math.floor(raw.length / 784);
const rec = await Recognizer.load('http://127.0.0.1:4173/models');
let correct = 0;
for (let i = 0; i < count; i++) {
  const pixels = new Uint8Array(raw.buffer, raw.byteOffset + i * 784, 784);
  const guess: GlyphGuess = rec.classify({ pixels, aspect: 1, density: 0 });
  const name = names[i] ?? String(i);
  const hit = name.toLowerCase() === guess.label.toLowerCase();
  if (hit) correct++;
  console.log(
    `${name} -> ${guess.label} ${guess.confidence.toFixed(2)}` +
      ` [${guess.candidates.map((c) => `${c.label}:${c.p.toFixed(2)}`).join(' ')}]${hit ? ' OK' : ''}`,
  );
}
console.log(`TOP1 ${correct}/${count}`);
