# Deploying Inkey to Vercel

Production URL: `https://inkey.745482.xyz`

Inkey is a static Vite + TypeScript frontend application. It requires no Vercel Functions, no server-side runtime, and no environment variables.

## 1. Prerequisites

- Node.js 20+ (tested on Node v24.15.0) and npm 10+.
- A Vercel account with access to the GitHub repository.
- Access to the DNS provider for `745482.xyz`.

## 2. Local Verification

Install dependencies, run unit tests, and verify the production build:

```bash
npm install
npm test
npm run build
```

Verify that `dist/` contains:
- `index.html`
- `assets/` (bundled JS, CSS, OpenCV.js chunk, MediaPipe chunk)
- `models/mediapipe-wasm/` (copied from `node_modules/@mediapipe/tasks-vision/wasm/` into `public/models/mediapipe-wasm/`)

## 3. Vercel Project Setup

1. Create or open the project in the Vercel dashboard.
2. Connect the Git repository (`RealRatnadwip/inkey`).
3. Configure build settings (also reflected in `vercel.json`):
   - **Framework Preset**: `Vite`
   - **Root Directory**: `./` (repository root)
   - **Install Command**: `npm install`
   - **Build Command**: `npm run build`
   - **Output Directory**: `dist`
4. Leave **Environment Variables** empty (none are required).
5. Trigger a deployment and confirm the preview `.vercel.app` URL loads cleanly.

## 4. Custom Domain (`inkey.745482.xyz`)

1. Open **Project Settings -> Domains** in Vercel.
2. Add `inkey.745482.xyz`.
3. Vercel will display the required DNS record for the `inkey` subdomain (typically a `CNAME` record pointing `inkey` to `cname.vercel-dns.com`, or the exact target shown in Vercel's UI).
4. Add that DNS record at your existing DNS provider for `745482.xyz`.
5. Wait for DNS propagation and domain verification in Vercel.
6. Confirm Vercel issues an HTTPS/TLS certificate for `https://inkey.745482.xyz`.

> **Important**: `navigator.mediaDevices.getUserMedia()` requires a **secure context** (HTTPS). Camera access will fail if served over plain HTTP.

## 5. Production Verification Checklist

After deploying to `https://inkey.745482.xyz`:
- Open `https://inkey.745482.xyz` on a mobile device (Android Chrome / iOS Safari).
- Confirm no 404s in browser DevTools for `/assets/*` or `/models/mediapipe-wasm/*`.
- Confirm `hand_landmarker.task` loads (either from `/models/hand_landmarker.task` if self-hosted or from `storage.googleapis.com`).
- Grant camera permission and confirm the rear camera starts.
- Confirm no unexpected backend or API requests are made.
- Verify the vertical mobile layout, safe-area padding, and button tap targets.

## 6. Troubleshooting

- **Camera permission prompt never appears / API unsupported**: Ensure you are visiting `https://` (not `http://`) and not inside an embedded webview that blocks `getUserMedia`.
- **MediaPipe WASM fails to load**: Check that `public/models/mediapipe-wasm/` is committed or copied before build, and that `vercel.json` serves static files under `/models/*`.
- **Slow initial load**: OpenCV.js and MediaPipe WASM are large client-side binaries (~10–15 MB combined). `vercel.json` sets immutable cache headers on `/models/*` so repeat visits load from browser cache.
