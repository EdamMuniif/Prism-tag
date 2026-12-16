# PRISM TAG

A zero-install, browser-based AR laser-tag game. Friends turn a real room into a
holographic arena using only their phones: virtual hard-light cover walls on your real
floor, ricochet and charge blasters, and drone waves or head-to-head matches.

Built with TypeScript, Vite, Three.js, WebXR, MediaPipe and PeerJS (WebRTC).
PRISM TAG is an original game and is not affiliated with any other product.

## Platforms

| Platform | How to run it | What you get |
|---|---|---|
| Android Chrome / Samsung Internet | Open the site, tap **ENTER AR (ANDROID)** | Real WebXR `immersive-ar` (dom-overlay, local-floor, optional hit-test) |
| Desktop (testing) | Add `?desktop=1` | Webcam (or a dark simulated arena) behind the game, mouse-look and keyboard |
| iPhone / no WebXR | Add `?ios-fallback=1` (also offered when `immersive-ar` is unavailable) | Rear camera video + gyroscope look. No real AR tracking |

Hold the phone in **landscape**. Portrait shows a "rotate your phone" screen.

## Controls

**Touch (phone)**
- FIRE (bottom right) and AIM (bottom left, hold).
- Vent heat: tap the heat bar, or flick the phone down sharply (can be toggled in the Pause menu).
- Swap weapon: tap the weapon name, or two-finger tap.
- Pause (top right): Resume, Realign Blaster, Redo Calibration, Sound, Flick to Vent.

**Desktop (`?desktop=1`)**
- Click the page once to capture the mouse (Esc frees it), then mouse-look.
- Left mouse button or Space: fire. Right mouse button: aim.
- `V` vent, `Q` swap weapon, `WASD` move.
- During setup: left mouse button or Enter locks the origin and places walls, `Z` undoes, Enter starts.

## Game modes

- **Solo Wave**: hovering AI drones in waves. They hide behind your walls, telegraph a charging laser line, and fire slow, dodgeable bolts. Best wave is saved locally.
- **Free For All**: 4 player slots, first to 10 tags.
- **Squad Clash**: Alpha vs Bravo (3 v 3), no friendly fire, switchable team, optional **Equal Stats** (every shot does the same damage).

Flow: pick platform, pick mode, calibrate (**Lock Arena Origin**), build the arena
(up to 3 cover walls), start. Players have 350 HP, a tagged player respawns after 4 seconds.
Cover walls block shots and drones' sight lines; the PRISM-X bolt ricochets off them.

## Multiplayer

- Uses WebRTC data channels through [PeerJS](https://peerjs.com/) with its free public cloud signaling server. There is no backend of our own.
- The host's peer id is derived from the 4-character room code (`prismtag-<CODE>`), so no room registry is needed. Guests join by typing the code, scanning the host's QR code, or opening a link with `?room=CODE` (then pick a platform and it joins automatically).
- Star topology: the host owns the roster, teams and scoreboard and relays messages. Hits are decided on the shooter's device (cover is tested first, max range 25 m); the victim applies the damage.
- `?net=local` swaps WebRTC for a same-browser `BroadcastChannel`, so two tabs on one PC can play each other without any network.
- Everything networked uses Arena Local coordinates (relative to the locked origin), never raw device space.

## Local setup

Requires Node.js and npm.

```bash
npm install
npm run dev          # HTTPS dev server on the LAN, https://<your-pc-ip>:5173 (self-signed certificate)
npm run dev:local    # plain HTTP on http://localhost:5174, PC-only testing
npm run build        # tsc (strict) + vite build -> dist/
```

Handy URL for PC-only testing: `http://localhost:5174/?desktop=1&testwall=1`
(`testwall=1` pre-places one angled wall so ricochets are easy to see).

`npm run dev` and `npm run build` first run `scripts/copy-mediapipe.mjs`, which copies the
MediaPipe WASM files from `node_modules` into `public/mediapipe/` (git-ignored).

### Why HTTPS?

WebXR and camera access (`getUserMedia`) only work in a **secure context**. `localhost`
counts as secure, but a phone reaching your PC by its LAN address does not, so the default
dev server uses `@vitejs/plugin-basic-ssl` to serve HTTPS with a self-signed certificate.
On the phone, accept the certificate warning (Advanced, then Proceed).

## Testing on a phone

1. Put the PC and the phone on the **same Wi-Fi**.
2. Run `npm run dev` and allow Node.js through the Windows firewall for private networks if asked.
3. Open the `Network` HTTPS URL that Vite prints (port 5173) in Chrome on the phone and accept the certificate warning.
4. Tap **ENTER AR (ANDROID)**, allow the camera, then follow `TEST_ON_PHONE.md`.

Some company and guest Wi-Fi networks isolate devices from each other, so the phone cannot
reach the PC. If that happens, turn on a **phone hotspot**, connect the PC to it, restart
`npm run dev` and use the new Network address.

## Deploy to Vercel

The app is a static Vite build. HTTPS is automatic on Vercel, which also satisfies the
secure-context requirement.

1. Push the repo to GitHub.
2. In Vercel, **Add New Project** and import the GitHub repo.
3. Framework preset: **Vite**. Build command: `npm run build`. Output directory: `dist`. (`vercel.json` already sets these.)
4. No environment variables are needed.
5. Deploy. Every push to the production branch deploys to production, and every other push or pull request gets its own preview URL.

Open the deployed URL on two phones to play; the QR code in the lobby encodes that URL plus `?room=CODE`.

`vercel.json` adds basic security headers, a `Permissions-Policy` that lets the app itself
use the camera, WebXR, motion sensors and fullscreen, and long-lived caching for hashed
files in `/assets/`. It deliberately sets no Content-Security-Policy.

## Known limitations

- **Body-detection brackets** (MediaPipe pose, cyan/magenta boxes on real people) only work in the desktop webcam and iPhone camera modes. Inside an Android `immersive-ar` session the page does not get the camera as a video, so there are no brackets there.
- **Phones do not auto-align.** Every player must tap **Lock Arena Origin** standing on the same floor spot, facing the same direction. Drift or a different spot means walls and players appear offset.
- **Networking is PeerJS public cloud plus public STUN only, no TURN.** Some mobile carriers and strict company Wi-Fi will fail to connect peers. The device also needs internet access for signaling.
- The MediaPipe pose model is downloaded at runtime from Google storage, so body detection needs internet.
- Real-device testing is still limited. Android AR floor placement, flick-to-vent tuning, iPhone gyro mode and two-phone alignment need on-hardware verification (see `NOTES.md`).

## Project structure

```text
src/
  main.ts            entry point, URL mode router (?desktop=1, ?room=CODE, ?ios-fallback=1, ?net=local)
  core/              GameConfig, GameState (match state machine), EventBus
  xr/                XRSessionManager, OriginAnchor, ArenaBuilder, DesktopFallback (webcam / iOS gyro)
  weapons/           WeaponCatalog, WeaponController, BlasterViewmodel, TracerSystem, ParticlePool
  combat/            DroneManager, PoseHitDetector (MediaPipe)
  net/               Transport (PeerJS / BroadcastChannel), RoomClient, SyncInterpolator
  ui/                HudOverlay, LobbyOverlay
  audio/             SynthAudio (procedural Web Audio, no audio files)
scripts/             copy-mediapipe.mjs
public/              static files (public/mediapipe/ is generated, git-ignored)
vite.config.ts       HTTPS dev server for LAN testing
vite.http.config.ts  plain HTTP dev server on localhost:5174
vercel.json          Vercel build, rewrite, headers
```

More detail: `CLAUDE.md` (design rules), `PHASES.md` (roadmap), `NOTES.md` (status and decisions),
`TEST_ON_PHONE.md` (phone test steps).

## Credits and legal

PRISM TAG is an original game with original names, art and sounds (all audio is
synthesized at runtime). It is not affiliated with, endorsed by, or derived from any other
product. Built on open-source libraries: Three.js, MediaPipe Tasks Vision, PeerJS, qrcode,
Vite and TypeScript, each under its own license.
