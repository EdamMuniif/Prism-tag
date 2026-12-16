# PICKUP NOTES

## Status: Phase 1 + Phase 2 DONE (verified on desktop sim only; nothing tested on a real phone yet)
- `npm run build` passes (tsc strict + vite build).
- Verified in desktop sim (`?desktop=1`): calibration hex, origin lock, HUD, PULSE-7 3-round burst,
  PRISM-X ricochet off the test wall, heat build, overheat lock-out, vent, fins/core heat glow.
- NOT verified (needs hardware): real `immersive-ar` on Android Chrome, hit-test floor snap,
  DOM-overlay HUD inside AR, flick-to-vent accelerometer threshold (FLICK_THRESHOLD=20 m/s^2, tune),
  iOS gyro mode, real webcam passthrough (the dev pane blocks the camera, sim background was used).

## Run
- Phone on LAN (HTTPS, accept the self-signed cert): `npm run dev` -> https://<PC-IP>:5173
- PC localhost, plain HTTP: `npm run dev:local` -> http://localhost:5174/?desktop=1&testwall=1
- `?testwall=1` adds one angled test wall after LOCK so PRISM-X ricochet is visible (Phase 2 replaces it).
- Desktop controls: click canvas = mouse-look; LMB/Space fire, RMB aim, V vent, Q swap, WASD move.
- Dev only: `window.__prism` exposes game/weapons/tracer/bus for console testing.

## Decisions / deviations from CLAUDE.md
- Extra files: `weapons/WeaponController.ts` (heat/fire sim, no Three.js) and `weapons/ParticlePool.ts`.
- Muzzle flash + vent puff live in BlasterViewmodel (camera-space), impact sparks in TracerSystem.
- Floor impacts (arena-local y=0) spark but never ricochet; only cover walls ricochet.
- Viewmodel pose is frustum-relative so it stays on screen on portrait phones.
- HP bar is display-only until damage exists (Phase 2/3).
- Specs renamed to `CLAUDE.md` / `PHASES.md` so Claude Code auto-loads them.

## Update: landscape-first (user decision, based on refs/ = Light Wars AR screenshots, all landscape)
- Base HUD layout is landscape (HP bar left w/ number, vent bar right, AIM bottom-left, FIRE bottom-right);
  portrait is a fallback. Touch devices in portrait get a full-screen ROTATE prompt (`body.need-landscape`).
  `?landscape=1` forces the prompt for testing. Orientation lock is best-effort (ios mode only).
- Renamed labels that were verbatim from the reference: REALIGN BLASTER, REDO CALIBRATION, EQUAL STATS, rank Striker.
- `refs/` is untracked on purpose (someone else's app screenshots + username). Add to .gitignore when the repo is created.
- GitHub repo NOT created yet: `gh auth login` needed. Plan: private `ar-laser-tag`, push after each commit.

## Still open
- iOS gyro permission now requested before camera in the tap handler (untested on iPhone).
- Windows Firewall may block Node on first `npm run dev`: allow it, or the phone times out.

## Phase 2 (done, desktop sim)
- Flow: LOCK ORIGIN -> ARENA_SETUP (PLACE WALL up to 3, UNDO, START WAVES) -> PLAYING solo waves -> GAMEOVER (PLAY AGAIN / REBUILD ARENA).
- `xr/ArenaBuilder.ts`: walls are plain Arena Local data {x,z,yaw,w,h}; same data builds mesh + `tracer.obstacles`.
  Wall height is 1.9 m ON PURPOSE: at 1.2 m drones (hover 1.2-1.8 m) and the player's eye were above cover and cover did nothing.
- `combat/DroneManager.ts`: drones hide on the far side of walls and peek out; they only start charging with a clear line of sight;
  1 s telegraph (sight line stops at cover), aim freezes 0.28 s before the shot, bolts are 9 m/s (sidestepping 2 m dodges them).
  Kills drop +25 HP pellets. BEST WAVE in localStorage `prism.bestWave`.
- `weapons/TracerSystem.ts`: swept tests, nearest hit wins (cover beats drones). Exports `raycastObstacles`, `raySphere`.
- Arc compass: chevrons only for drones outside the horizontal FOV; magenta + faster pulse when a drone is charging.
- `combat/PoseHitDetector.ts`: MediaPipe PoseLandmarker (lazy chunk, 25 Hz, up to 4 poses), head + torso brackets, magenta when the crosshair is inside one.
  WASM is copied from node_modules to `public/mediapipe/wasm` by `scripts/copy-mediapipe.mjs` (predev/prebuild, gitignored).
  The model is fetched at runtime from storage.googleapis.com (needs internet on the device); it is not committed.
- Measured: ~1,100 triangles, 58 draw calls with 6 drones + 3 walls + bolts (budget 4,000).

- Desktop controls now work through setup: click once to capture the mouse (Esc frees it); LMB/Enter locks origin, LMB places a wall,
  Z undoes, Enter starts waves / restarts. The pointer-lock request itself is verified to fire; actual mouse-look could not be
  verified because the dev pane refuses pointer lock (WrongDocumentError), so check it in real Chrome.
- PRISM-X ricochet off a placed wall killed a drone on the reflected path (1 ricochet, 1 target hit, 70 dmg).
- Tuning knobs to check in a real room: drones spawn 6-8.5 m from the origin (`DroneManager.spawn`), walls can be placed up to 6 m away
  (`MAX_PLACE_DIST`); in a small room both can end up behind real walls.
- MediaPipe `detectForVideo` runs synchronously in the render loop; possible frame hitches on iPhone (unmeasured).

### Phase 2 NOT verified / known gaps
- **Body detection does not work inside an immersive-ar session**: WebXR does not give the page the camera as a video. It works in desktop webcam and iPhone camera modes only.
  AR support needs the `camera-access` feature + GPU readback (not implemented; deliberately not added to the verified AR path).
- Detection accuracy on real people is untested (the dev pane blocks the camera). Model/WASM loading and the bracket drawing/lock logic were tested with synthetic boxes.
- Real AR: hit-test floor placement of walls, walking to pick up drops, and drone bolt dodging with real movement are untested.
- Energy Pillars from the spec are not built (walls only).
- Pose "lock" currently only draws brackets; damage to real people is Phase 3.

## Next: Phase 3 (lobby, QR join, WebRTC multiplayer) once Phase 1/2 are tested on a phone.
