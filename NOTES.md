# PICKUP NOTES

## Status: Phase 1 DONE (verified on desktop sim only)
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

## Next: Phase 2 (see PHASES.md)
ArenaBuilder (place <=3 walls; TracerSystem.obstacles + makeObstacle already exist), DroneManager,
PoseHitDetector (MediaPipe), Arc Compass. Not yet committed to git (repo initialised, no commits).
