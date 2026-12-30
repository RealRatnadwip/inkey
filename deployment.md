# Deploying inkey

inkey is a static site. There is no server, no database and no environment variable. Anything that serves files over HTTPS will host it.

## Build

```bash
npm install
npm test
npm run build
```

The build writes `dist/`:

- `index.html`
- `assets/index-*.js`, `assets/index-*.css`, `assets/mediapipe-*.js`
- `models/hand_landmarker.task` (7.5 MB)
- `models/mediapipe-wasm/*.wasm` and `*.js` (about 19 MB across SIMD and non SIMD builds)

The model files are committed under `public/models`, so a fresh clone has them. Do not delete them to save space, the hand tracker has no fallback CDN any more.

## Local development

```bash
npm run dev
```

Vite starts on port 5173 with a self-signed certificate. The `--host` flag is on, so it prints a LAN address such as `https://192.168.1.24:5173`.

To use it on a phone:

1. Put the phone on the same wifi as the computer.
2. Open the https LAN address.
3. Accept the certificate warning. On Android Chrome, tap Advanced then Proceed. On iOS Safari, tap Show Details then visit this website.
4. Allow the camera when asked.

Camera access needs a secure context. `http://localhost` counts, plain `http://192.168.x.x` does not, which is why the dev server is HTTPS by default.

## Deploy to Vercel

1. Push the branch you want live.
2. In Vercel, import the repository `RealRatnadwip/inkey`.
3. Settings:
   - Framework preset: Vite
   - Root directory: `./`
   - Build command: `npm run build`
   - Output directory: `dist`
   - Install command: `npm install`
   - Environment variables: none
4. Deploy. Vercel serves the branch URL as a preview and the production branch as production.

`vercel.json` in the repo already sets long cache headers on `/assets/*` and `/models/*`, and marks the model files as immutable. They are content addressed by filename only if you rename them when they change, so bump the filename if you swap the model.

## Custom domain

1. Vercel, Project, Settings, Domains, add `inkey.745482.xyz`.
2. Vercel shows the record to create. For a subdomain that is usually a CNAME from `inkey` to `cname.vercel-dns.com`.
3. Add that record at whoever runs DNS for `745482.xyz`.
4. Wait for verification. Vercel issues the TLS certificate once DNS resolves.

Then open `https://inkey.745482.xyz` on the phone. If the camera prompt never appears, check for the padlock and that the URL starts with https.

## Any other host

Copy `dist/` to any static host that terminates TLS, for example Netlify, Cloudflare Pages, GitHub Pages with a custom domain, or nginx with a certificate. Two rules:

- Serve over HTTPS.
- Serve `.wasm` files with `application/wasm`. Most hosts do this already. nginx needs `types { application/wasm wasm; }`.

## Checklist after a deploy

- The page loads with no 404s in the console for `/assets/*` or `/models/*`.
- The camera starts and the sheet outline appears within a second or two.
- `Scan sheet` finds the boxes you drew.
- Tapping a drawn key puts a character in the box.
- Copy puts the text on the clipboard.

## Troubleshooting

**Camera does not start.** The page must be https. Embedded webviews in some apps block the camera entirely, open the URL in the real browser.

**Hand model fails to load.** Check `/models/hand_landmarker.task` returns 200 and has type `application/octet-stream`. If the file 404s, the deploy dropped `public/models`. Switch the input mode to screen tap in the menu to keep using the app without the model.

**The outline never locks.** The sheet needs to be brighter than the desk and bigger than about a tenth of the frame. If it still will not lock, use `Set corners by hand` and tap the four corners.

**It types while my finger is in the air.** Raise the touch threshold in the menu. Lower it if taps are missed.
