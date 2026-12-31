import { readFileSync } from 'node:fs';
import { Recognizer } from '../src/vision/recognize';
const raw = readFileSync('/workspace/ml/probe.bin');
const truth = readFileSync('/workspace/ml/probe.txt', 'utf8').trim().split(/\s+/);
const rec = await Recognizer.load('http://127.0.0.1:4173/models');
let ok = 0;
for (let i = 0; i < 20; i++) {
  const pixels = new Uint8Array(raw.buffer, raw.byteOffset + i * 784, 784);
  const guess = rec.classify({ pixels, aspect: 1, density: 0.2 });
  const hit = guess.label === truth[i];
  if (hit) ok++;
  console.log(i, 'truth', truth[i], 'got', guess.label, guess.confidence.toFixed(2), hit ? '' : 'MISS');
}
console.log(`probe ${ok}/20`);
