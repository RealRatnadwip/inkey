# Deploying inkey

inkey is a static site. No server, no database, no environment variable. Anything that serves files over HTTPS will host it.

## Build

```bash
npm install
npm test
npm run build
```

The build writes `dist/`:

- `index.html`
- `assets/index-*.js` (38 kB), `assets/index-*.css` (5 kB), `assets/mediapipe-*.js` (131 kB)
- `models/hand_landmarker.task` (7.8 MB)
- `models/mediapipe-wasm/*.wasm` and `*.js`, SIMD and non SIMD builds

`public/models` is 26 MB on disk because it carries both wasm variants. Only one is ever downloaded: the SIMD build on any current browser, about 9.5 MB. With the model that is roughly 17 MB the first time finger mode starts, and nothing after that because the files are cached.

Nothing under `/models` is fetched on first paint. First paint pulls 174 kB of app code. The wasm and the hand model load when the camera starts, in finger mode only. Screen tap mode never downloads them.

## Hosting: Cloudflare Pages

This is the shape the other subdomains on `745482.xyz` already use, so start here.

1. Cloudflare dashboard, Workers and Pages, Create, Pages, Connect to Git.
2. Pick `RealRatnadwip/inkey`.
3. Build settings:
   - Framework preset: Vite
   - Build command: `npm run build`
   - Build output directory: `dist`
   - Root directory: `/`
   - Environment variables: none. If the build complains about Node, add `NODE_VERSION` set to `20`.
4. Save and deploy. The first build gives a project URL like `inkey.pages.dev`.
5. Test on that `pages.dev` URL before touching DNS. It is HTTPS, so the camera works, and it isolates hosting problems from DNS problems.
6. Custom domain: Pages project, Custom domains, Set up a custom domain, enter `inkey.745482.xyz`. Because the zone is already in the same Cloudflare account, Cloudflare creates the CNAME for you. If you do it by hand, add a CNAME for `inkey` pointing at `inkey.pages.dev`, proxied, the same shape as `lumos`.
7. Every push to the production branch redeploys. Other branches get preview URLs.

`public/_headers` is copied into the build and tells Cloudflare Pages to cache `/assets/*` and `/models/*` for a year. Cloudflare also serves `.wasm` with the right MIME type out of the box.

## Hosting: Vercel

Vercel works the same way and stays here as the alternative. `vercel.json` sets the same cache headers for that path.

1. Import `RealRatnadwip/inkey` in Vercel.
2. Framework preset Vite, build command `npm run build`, output directory `dist`, install command `npm install`, no environment variables.
3. Deploy, then add `inkey.745482.xyz` under Settings, Domains, and create the record Vercel shows. If DNS stays on Cloudflare, that CNAME must be set to DNS only, not proxied, or Vercel cannot issue its certificate.

## Any other host

Copy `dist/` to a static host that terminates TLS. Two rules: serve over HTTPS, and serve `.wasm` as `application/wasm`. Most hosts do both. nginx needs `types { application/wasm wasm; }`.

## Secure context, and why the first test matters

`navigator.mediaDevices.getUserMedia` only exists in a secure context. That means HTTPS, or `http://localhost` on the machine running the server. A plain `http://192.168.1.24:5173` LAN address will not work: the camera API is missing, and inkey will say so and disable the start button.

So the order of testing is:

1. `pages.dev` URL on the phone. HTTPS, real DNS, no certificate warnings. If this works, the app is fine.
2. Then wire `inkey.745482.xyz` and repeat.

## Local development on a phone

```bash
npm run dev
```

Vite starts on port 5173 with a self-signed certificate and prints a LAN address such as `https://192.168.1.24:5173`. Put the phone on the same wifi, open that address, accept the certificate warning once (Android Chrome: Advanced, Proceed. iOS Safari: Show Details, visit this website), then allow the camera. This works because the certificate makes it a secure context, even though it is not trusted.

If certificate warnings get in the way, use a tunnel such as `cloudflared tunnel --url http://localhost:5173`, which gives a real HTTPS hostname. Or just test on the `pages.dev` URL.

## Checklist after a deploy

- No 404s in the console for `/assets/*` or `/models/*`.
- The camera starts and the sheet outline appears within a second or two.
- `Scan sheet` finds the boxes you drew.
- Tapping a drawn key puts a character in the box.
- Copy puts the text on the clipboard.

## Troubleshooting

**Camera does not start.** Not a secure context, or an embedded webview that blocks the camera. Open the URL in the real browser.

**Hand model fails to load.** Check `/models/hand_landmarker.task` returns 200. If it 404s, the deploy dropped `public/models`. Switch to screen tap in the menu and the app still types.

**The outline never locks.** The sheet has to be brighter than the desk and cover more than a tenth of the frame. Otherwise use `Set corners by hand`.

**It types while my finger is in the air.** Raise the touch threshold in the menu. Lower it if taps are missed.
