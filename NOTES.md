# PICKUP NOTES

## Status: Phases 1-5 DONE (verified on desktop only; nothing tested on a real phone yet)
- `npm run build` passes (tsc strict + vite build).
- Verified in desktop sim (`?desktop=1`): calibration hex, origin lock, HUD, PULSE-7 3-round burst,
  PRISM-X ricochet off the test wall, heat build, overheat lock-out, vent, fins/core heat glow.
- NOT verified (needs hardware): real `immersive-ar` on Android Chrome, hit-test floor snap,
  DOM-overlay HUD inside AR, flick-to-vent accelerometer threshold (FLICK_THRESHOLD=20 m/s^2, tune),
  iOS gyro mode, real webcam passthrough (the dev pane blocks the camera, sim background was used).

## Run
- Phone on LAN (HTTPS, accept the self-signed cert): `npm run dev` -> https://<PC-IP>:5173
- PC localhost, plain HTTP: `npm run dev:local` -> http://localhost:5174/?desktop=1&testwall=1
- `?testwall=1` pre-places one angled wall (dev aid; normally you place walls in ARENA_SETUP).
- Desktop controls: click canvas = mouse-look; LMB/Space fire, RMB aim, V vent, Q swap, WASD move.
- Dev only: `window.__prism` exposes game/weapons/tracer/bus for console testing.

## Decisions / deviations from CLAUDE.md
- Extra files: `weapons/WeaponController.ts` (heat/fire sim, no Three.js) and `weapons/ParticlePool.ts`.
- Muzzle flash + vent puff live in BlasterViewmodel (camera-space), impact sparks in TracerSystem.
- Floor impacts (arena-local y=0) spark but never ricochet; only cover walls ricochet.
- Viewmodel pose is frustum-relative so it stays on screen on portrait phones.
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

## Phase 4 (done, desktop verified)
- Four blasters (`weapons/WeaponCatalog.ts`): PULSE-7 burst, PRISM-X ricochet, VOLT-ARC (hold-to-fire, 9 m range, chains to 2 more targets within 3 m at 60%,
  eats shield at 2x), RAIL-9 (hold to charge 1.1 s, release to fire; 0.3-1.0x of 150 dmg; taps under 20% charge cancel; 2.2x zoom).
- Loadout = primary + secondary picked in the lobby (saved in localStorage `prism.loadout`), swap with the weapon chip, Q, or a TWO-FINGER TAP on empty screen
  (ignored when either finger is on a control). Equal Stats uses `equalDamage` per weapon (VOLT-ARC 8/tick, others 30).
- Shield: `GameState.shield` (max 150, overshield expires after 20 s); the regenerating visor shield is still Phase 5.
- `combat/PickupSystem.ts`: 3 pads (Cryo Vent / Prism Overshield / Overdrive Core) at 2.2 m around the origin, deterministic from the wall list, claim within 1 m,
  25 s cooldown (network `PAD` message syncs it), 8 s warm-up at match start (a pad was claimed at start because the player stood on it).
  Cryo = zero heat + 1.5x walk speed for 6 s (speed boost is DESKTOP ONLY; in AR you walk at your own speed). Overdrive = 8 s of half cooldowns / 0.6x heat.
- Gadget (one per match, chosen in the lobby): Cryo Pulse (purge heat + 60 shield) or Prism Flash-Orb (lobbed grenade, 1.6 s fuse, 4.5 m blind radius, cover blocks it;
  stuns drones 3.5 s, whites out enemy screens 2.5 s via `FLASH` message; no flashing teammates).
- Verified: loadout save + swap, two-finger swap (synthetic touches), VOLT-ARC chain/range/shred, RAIL-9 charge/cancel/damage/zoom (fov 70 -> 35), pads, orb stun,
  overshield absorb. NOT verified: pad claim / flash across two devices, real touch hardware, RAIL-9 scope look in AR (passthrough cannot zoom: only the holo sight shows).

## Phase 5 (done, desktop verified)
- Diegetic telemetry on the blaster's top rail (no HUD clutter): 10-segment heat gauge (green/amber/red), magnetic charge rings spin up with RAIL-9 charge / heat,
  tag-streak plate (`xN`, solo drone kills or my score increments in multiplayer; resets when tagged / game over).
- Visor shield (`GameState`): 75 shield absorbs damage first; regenerates 28/s after 4 s without damage (rising harmonic hum + cyan glass-edge shimmer, a chime when full).
  Overshield (pads / Cryo Pulse) goes up to 150 and decays back to 75 after 20 s. Standing still on a pad when its 8 s warm-up ends claims it.
- Calibration assist: degree ticks every 15 deg around the hex, a long green dotted ray along arena forward, big HEADING readout. Align the ray with a real wall/door edge
  on EVERY phone (and stand on the same floor spot): that is the only shared reference, there is no magnetometer/compass in WebXR. +/-3 deg is a target, NOT measured.

## Phase 6 (done, desktop verified)
- Local progression (`core/Progression.ts`, localStorage `prism.profile`): wins/tags/accuracy/bank-shot tags/best wave, xp + Prism Credits, ranks Initiate (0 wins) / Striker (5) / Prism Ace (15).
  Solo counts as a "win" when you reach wave 5. xp = 10/tag + 50 for a win; credits = xp/5.
- Armory (lobby ARMORY button): colorways (Cyber Cyan = native blaster colours; others recolour my blaster core + bolts), holo-crest banners, elimination dissolve effects; unlock with credits.
  Post-match summary (tags, bank-shot tags, accuracy, drone wave, xp, credits, rank-up) shows after solo game over and multiplayer match over. Prices are guesses (`COSMETICS`).
- Equipped cosmetics travel with the roster (`PlayerInfo.cos`, `COS` message): when you are tagged you see the KILLER's crest + dissolve + colorway in `HoloBanner` for the 4 s respawn.
- Verified (two tabs): roster carries cosmetics, tag -> victim sees "TAGGED BY HOST" holo banner, host stats count fired/hit/tags, unlock/equip by real clicks, persistence, summary panel at 812x375.
- NOT verified: the three dissolve effects and three crests individually (only neon-grid + chromatic-glitch seen), Samsung Internet backdrop-filter, bank-shot detection in multiplayer (time-window heuristic: a bounced hit within 1.5 s of a tag).

## Review fixes applied (read-only agent review of Phases 1-4)
RAIL-9 charge no longer fires when you are tagged/paused; VOLT-ARC arcs no longer pass through walls; REDO CALIBRATION is refused mid-match in multiplayer;
join()/leave() are cancellable and clean up Peer/channels; a late joiner gets KICK 'MATCH IN PROGRESS'; double-tap guards (start buttons, host/join); keys cleared on blur;
LMB works when pointer lock is refused; leaveToLobby unpauses; lobby is see-through (50%) in AR; per-frame allocations removed from compass/score/shield HUD.
Known, not fixed: DesktopFallback listeners are never removed (no dispose()).

## Phase 7 (PARTLY done, desktop-compiled only)
Done: `ui/RecoveryOverlay.ts` (blocking card + warning strip); AR start failure explains a denied permission; camera-blocked card with RETRY CAMERA in desktop/iPhone modes;
low-light warning (camera luminance sampled every 2 s, fallback modes only); tracking-lost warning in AR (`XRSessionManager.trackingLostSec`, viewer pose missing/emulated > 1.2 s);
MediaPipe only runs in PLAYING and DPR is capped at 2 (earlier phases); README.md + vercel.json exist (helper-written, nothing deployed).
NOT done: WebRTC auto-reconnect (plan: persistent client token in HELLO so the host can re-bind a returning guest to its slot/score while `started`; guest retries `room.join` 4x
with a "CONNECTION LOST" card, `game.paused` meanwhile), battery/thermal guardrails (adaptive pixel ratio when FPS < 45; navigator.getBattery low-battery saver),
README update for Phases 4-6. None of the Phase 7 recovery screens were exercised in a browser (the dev pane blocks the camera, no AR hardware).

## >>> PICKUP POINT (read this first in the next run) <<<
State: Phases 1-6 done + Phase 7 partly done, all pushed. NOTHING has run on a real phone. Next: finish Phase 7 items above, then the phone test (TEST_ON_PHONE.md).
Rules: user wants short replies; push every update (they asked); commits use `--no-gpg-sign` (their signing key path is missing); never commit `refs/` (third-party screenshots) or secrets;
user declined Vercel/Pages hosting for now and Blender work (token cost).
