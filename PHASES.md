# PHASES.md — PRISM TAG 7-Phase Implementation Roadmap

> **Workflow:** Execute one phase at a time in Claude Code (`/phase 1`, `/phase 2`, etc.). Test in browser (`?desktop=1` on PC and HTTPS on Android), commit to Git, and run `/clear` before starting the next phase.

---

## Phase 1: Project Scaffold, WebXR Passthrough, Hard-Light Blaster & Origin Lock
**Goal:** Launch an `immersive-ar` session on Android Chrome (or `?desktop=1` webcam mode on Windows) with live rear camera passthrough, a procedural hard-light blaster with animated cooling vents, frosted-glass thumb controls, and Arena Origin calibration.
- **Deliverables:**
  - Initialize Vite + TypeScript + Three.js with `@vitejs/plugin-basic-ssl` (`vite.config.ts` configured with `host: true` and HTTPS for LAN mobile testing).
  - `XRSessionManager.ts` & `DesktopFallback.ts`: Request `immersive-ar` (`dom-overlay`, `local-floor`, `hit-test`) with `scene.background = null` and `renderer.setClearAlpha(0)`; support `?desktop=1` webcam + mouse/keyboard fallback.
  - `OriginAnchor.ts`: Render a glowing cyan hexagonal floor anchor during `CALIBRATING`; tapping **"LOCK ARENA ORIGIN"** locks `(0, 0, 0)` and forward yaw heading.
  - `BlasterViewmodel.ts` & `WeaponCatalog.ts`: Build **PULSE-7** (3-round burst cyber-carbine) and **PRISM-X** (ricochet caster) with glowing emissive cores, mechanical cooling fins that flare open as heat rises, smooth `AIM` (ADS) lerp, and pooled glowing plasma bolts (`TracerSystem.ts`).
  - `HudOverlay.ts` & `SynthAudio.ts`: Clean frosted-glass HUD (`85%+` clear screen) with circular bottom-left `AIM` and bottom-right `FIRE` thumb buttons, vertical `350 HP` bar, vertical heat/energy bar, **Wrist-Snap Vent (`FLICK TO VENT`)** accelerometer listener + tap-to-vent, and a Pause modal (`REALIGN BLASTER`, `REDO CALIBRATION`, `SOUND`, `FLICK TO VENT` toggle).
- **Done Criteria:** `npm run build` succeeds; live camera passthrough is visible behind the 3D blaster; firing shoots glowing bolts with synth audio, builds heat, and flicking/tapping vents heat with a plasma hiss.

---

## Phase 2: Virtual AR Cover Walls, Solo AI Drones & MediaPipe Body Hit Detection
**Goal:** Turn any empty room into a tactical arena with placeable virtual Hard-Light Cover Walls, playable solo AI drone waves, and real-time human opponent pose detection.
- **Deliverables:**
  - `ArenaBuilder.ts`: During `ARENA_SETUP`, let the player tap the floor reticle to place up to `3` translucent hexagonal **Hard-Light Cover Walls / Energy Pillars** anchored in Arena Local Space. Update `TracerSystem.ts` so bolts collide with virtual walls—and **PRISM-X** bolts cleanly ricochet once off them!
  - `DroneManager.ts`: Spawn hovering cyber-sport AI drones (`1.2m–1.8m` off the floor) that strafe behind virtual cover, telegraph attacks with a charging laser sight, fire dodgeable plasma bolts, and burst into energy drops when destroyed. Track `BEST WAVE` locally.
  - `PoseHitDetector.ts`: Integrate `@mediapipe/tasks-vision` (`PoseLandmarker`, `numPoses: 4`) to project screen-space head/torso hitboxes with subtle holographic target lock brackets when pointing at a real person.
  - Top-visor **3D Holographic Arc Compass**: Sliding directional chevrons at the top of the HUD that indicate when an active drone or opponent is to your left, right, or behind you.
- **Done Criteria:** Players can place virtual cover barriers in their room, bounce PRISM-X shots off them, battle Solo Drone waves, and see holographic target brackets on people in front of the camera.

---

## Phase 3: Zero-Install Squad Lobby, QR Join & WebRTC P2P Multiplayer (2–6 Players)
**Goal:** Let 2 to 6 friends in the same physical room join via a 4-character room code or QR scan, sync virtual cover walls and positions, and battle in real time.
- **Deliverables:**
  - `LobbyOverlay.ts`: Frosted-glass Play & Squad Lobby supporting **SOLO WAVE**, **FREE FOR ALL (4 slots)**, and **SQUAD CLASH (Alpha 3 vs Bravo 3)** with a `SWITCH TEAM` button, `EQUAL STATS` toggle (equalizes weapon stats), 4-character room code header, and instant QR join modal (`?room=XXXX`).
  - `RoomClient.ts`, `SyncInterpolator.ts` & `api/room.ts`: PeerJS / WebRTC mesh (`25 Hz` transform sync + reliable `FIRE_SHOT`, `BARRIER_SYNC`, `HIT_EVENT`, `TAGGED_EVENT` messages in Arena Local Coordinates), including a Vercel `/api/room.ts` peer registry and `BroadcastChannel` local fallback.
  - Shared Calibration & Elimination Loop: Guests align to the host's physical room origin marker, receive the host's placed Hard-Light Cover Walls, respawn `4 seconds` after being tagged, and compete to `10` tags.
- **Done Criteria:** Two phones on the same Wi-Fi or cellular connection join via QR code, see the exact same virtual cover walls in the room, exchange ricochet/direct laser fire, and update the live match scoreboard.

---

## Phase 4: Holographic Floor Supply Pads, Tactical Gadgets & Full 4-Blaster Arsenal
**Goal:** Encourage physical movement across the room and add tactical loadouts.
- **Deliverables:**
  - `PickupSystem.ts`: Spawn circular glowing **Holographic Supply Pads** on the room floor (`Cryo Vent` = instant zero heat + speed boost, `Prism Overshield` = +150 temporary shield, `Overdrive Core` = 8s rapid-fire). Walking within `1.0m` in physical space activates the pad and syncs cooldown across peers.
  - Complete the 4-blaster arsenal (`WeaponCatalog.ts` & `BlasterViewmodel.ts`) with Primary + Secondary loadout slots and two-finger tap quick-swap:
    1. **PULSE-7** (3-round burst cyber-carbine)
    2. **PRISM-X** (High-velocity ricochet caster — bounces once off virtual barriers)
    3. **VOLT-ARC** (Close-range chaining plasma emitter — shreds shields)
    4. **RAIL-9** (Hold-to-charge magnetic lance with 2.2× holographic zoom sight)
  - Add 1 Tactical Gadget slot per match: **Cryo Pulse** (instant heat purge + shield kickstart) or **Prism Flash-Orb** (thrown arc grenade that blinds nearby enemy visors briefly).
- **Done Criteria:** Players physically walk onto floor pads to claim power-ups, swap between 2 chosen sci-fi blasters mid-fight, and deploy tactical gadgets.

---

## Phase 5: Diegetic 3D Weapon Telemetry, Regenerating Visor & Spatial Polish
**Goal:** Elevate combat readability and physical game feel without cluttering the camera view.
- **Deliverables:**
  - Diegetic 3D weapon telemetry: Render an emissive heat gauge, magnetic charge rings, and tag streak counter directly onto the top rail of the 3D blaster viewmodel.
  - Regenerating Visor Shield: After `4 seconds` without taking damage, shields recharge with a rising harmonic synth hum and subtle glass-edge shimmer.
  - Calibration Alignment Assist: Add a 3D holographic floor grid preview and compass arrow during `CALIBRATING` so peers align room orientation within `±3°`.
- **Done Criteria:** Players can read weapon heat/charge directly off the 3D blaster while keeping eyes on opponents, and visor shield regeneration feels crisp and responsive.

---

## Phase 6: Local Progression, Holo-Crests & Custom Armory (Zero Backend Cost)
**Goal:** Provide rewarding progression saved in `localStorage` with zero database infrastructure.
- **Deliverables:**
  - Post-match summary screen (`Tags`, `Bank-Shot Tags`, `Accuracy %`, `Drone Wave`, `XP & Prism Credits earned`) + Win-based Rank Ladder (`Initiate` → `Striker` → `Prism Ace`).
  - `HoloBanner.ts` & Local Armory (`localStorage`): Unlockable **Prism Colorways** (*Cyber Cyan*, *Solar Gold*, *Hyper Magenta*, *Volt Lime*), **Holo-Crest Banners** (*Static Bolt*, *Neon Grid*, *Prism Horizon*), and **Elimination Dissolve Effects** (*Pixel Shatter*, *Chromatic Glitch*, *Vaporize*) displayed on the victim's screen when tagged.
- **Done Criteria:** Unlocked skins, Holo-Crests, and match stats persist across refreshes and broadcast to opponents on elimination.

---

## Phase 7: Production Hardening & GitHub + Vercel Deployment
**Goal:** Make the app resilient across real-world mobile browsers and deploy cleanly to Vercel.
- **Deliverables:**
  - Graceful recovery overlays for: WebXR unsupported (auto-offering iOS gyro or `?desktop=1` mode), camera permission denied, low-light tracking warning, and WebRTC peer reconnects.
  - Mobile battery & thermal guardrails: Pause MediaPipe inference during `LOBBY` and `GAMEOVER` states; cap `devicePixelRatio` at `2`.
  - Add `vercel.json` and `README.md` with local HTTPS testing and Vercel deployment instructions, then verify `npm run build` passes with zero errors.
- **Done Criteria:** Pushing to GitHub deploys cleanly to `https://<project>.vercel.app`, and two phones can scan the QR code and play a complete AR match immediately.