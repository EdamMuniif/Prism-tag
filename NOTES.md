# PICKUP NOTES

## Status: Phases 1-3 DONE (verified on desktop only; nothing tested on a real phone yet)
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

## Phase 3 (done, verified with two desktop tabs)
- Flow: start screen (platform) -> LOBBY (SOLO WAVE / FREE FOR ALL 4 / SQUAD CLASH 3v3) -> host/join -> everyone CALIBRATING -> host builds walls (ARENA_SETUP) ->
  host START MATCH -> PLAYING -> first to 10 tags (squads: team total) -> MATCH OVER -> BACK TO LOBBY. Late guests who lock after the host started join immediately.
- `net/Transport.ts`: PeerTransport (real WebRTC via the free PeerJS cloud signaling server, reliable + unreliable data channels) and LocalTransport
  (BroadcastChannel between tabs; force with `?net=local`). Host peer id = `prismtag-<CODE>`, so NO room-registry server is needed.
- `net/RoomClient.ts`: star topology through the host (not a full mesh): host owns roster/teams/scoreboard, relays everything.
  Hits are decided on the SHOOTER's device (cover is tested first, range 25 m); the victim applies damage; tag count is kept by the host.
- `net/SyncInterpolator.ts`: 25 Hz poses, rendered 100 ms in the past; remote avatars are low-poly stand-ins with head + body hit spheres (headshot x1.5).
- Squad: no friendly fire (teammate targets are disabled). EQUAL STATS: every bolt does 30 damage. Tagged: 4 s respawn at full HP.
- `?room=XXXX` auto-fills and auto-joins after you pick a platform. QR encodes `origin + ?room=CODE`.
- DEVIATIONS from the plan: no `api/room.ts` (not needed, see above); star instead of mesh; the 4 s respawn / 10-tag target are constants in main.ts / RoomClient.ts.

### Phase 3 verified (two tabs, desktop): lobby host/join by code and by ?room= URL, QR renders, roster sync, wall sync (identical arena-local coords),
GO, 25 Hz pose sync, shooter-side hits, cover blocks hits (0/12 behind a wall, 12/12 in the open), tag -> TAGGED -> 4 s respawn, host-counted score,
first-to-10 -> MATCH OVER on both, BACK TO LOBBY, squad friendly-fire flag, real PeerJS/WebRTC join + both data channels open + wall/pose/GO over them.
Bugs found by testing and fixed: host-originated messages had no sender id (kills never scored); hits were broadcast instead of addressed to the victim.

### Phase 3 NOT verified
- Two REAL phones: WebRTC across devices/NAT (PeerJS cloud + public STUN only, no TURN: some mobile networks / company Wi-Fi will fail to connect).
- Arena alignment between phones. Everyone must lock the origin on the SAME floor spot facing the SAME direction; there is no automatic alignment (Phase 5 adds a grid + compass assist, +/-3 deg target).
- A full squad (6) run; 4+ avatars triangle count (estimated ~2,000 total, not measured); reconnect after a dropped connection (Phase 7).
- Unreliable channel behaviour under real packet loss.

## Next: test Phases 1-3 on two phones on a home/hotspot network, then Phase 4 (supply pads, full arsenal, gadgets).
