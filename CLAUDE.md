# CLAUDE.md — PRISM TAG (WebXR Colocated Cyber-Sport AR Laser Tag)

## 1. Project Identity & Vision
- **Title:** **PRISM TAG** — An original, zero-install browser WebXR cyber-sport AR laser-tag arena where friends turn any real room into a tactical holographic battlefield using only their phones.
- **Core Differentiators (Original Cyber-Sport Direction — No Generic Military Clones):**
  1. **Virtual AR Hard-Light Arena:** Hosts can drop translucent glowing **Hard-Light Cover Walls** and **Energy Pillars** onto the real floor during setup, turning an empty living room into a tactical arena with real sightlines.
  2. **Ricochet & Charge Weapon Mechanics:** Original brand-free hard-light/ceramic blasters with physical animated cooling vents, magnetic charge rings, and bank-shot laser bolts that bounce off virtual barriers.
  3. **Motion-Driven Phone Controls:** Wrist-snap downward (**Flick-to-Vent**) to purge blaster heat with a plasma burst, subtle tilt-to-curve shots, and two-finger tap to quick-swap weapons.
  4. **3D Holographic Visor Arc Compass:** Curved top-visor holographic arc with sliding directional chevrons that pulse faster as off-screen drones or opponents flank you.
- **Target Platforms:**
  - **Primary:** Android Chrome / Samsung Internet (`immersive-ar` + `dom-overlay` + `local-floor` + `hit-test`).
  - **Desktop Testing (`?desktop=1`):** Webcam `<video>` background (or simulated dark cyber-arena fallback) + mouse-look / WASD / click-to-fire so every phase is testable on Windows before deploying to Android.
  - **iOS Fallback (`?ios-fallback=1` or auto-detected when `immersive-ar` is unavailable):** Fullscreen rear `<video>` camera feed + `DeviceOrientationEvent` gyroscope look.

## 2. Tech Stack & Dependencies
- **Language & Build:** TypeScript (strict mode), Vite, `@vitejs/plugin-basic-ssl` (HTTPS required on LAN for WebXR & camera permissions).
- **3D Engine:** Three.js (`three`, `@types/three`).
- **Body / Pose Detection:** `@mediapipe/tasks-vision` (`PoseLandmarker`, `numPoses: 4`, throttled to `20–30 Hz`).
- **Multiplayer Networking:** PeerJS (`peerjs`) / WebRTC DataChannels (`25 Hz` unreliable transform sync + reliable combat events) + lightweight Vercel room registry (`/api/room.ts` with `BroadcastChannel` / `localStorage` fallback for local LAN testing).
- **Audio:** Procedural Web Audio API synthesizer (`src/audio/SynthAudio.ts`)—zero external audio asset dependencies.

## 3. Strict Architecture & Modular Folder Structure
Keep simulation/state cleanly decoupled from Three.js rendering and DOM overlays:
```text
src/
  main.ts                  # Entry point, URL mode router (?desktop=1, ?room=XXXX, ?ios-fallback=1)
  core/
    GameConfig.ts          # Constants: MAX_PLAYERS_PER_ROOM = 6, BASE_HP = 350, weapon & barrier specs
    GameState.ts           # Match state machine (LOBBY, CALIBRATING, ARENA_SETUP, PLAYING, TAGGED, GAMEOVER)
    EventBus.ts            # Typed pub/sub event bus decoupling UI, XR, Network, and Audio
  xr/
    XRSessionManager.ts    # WebXR immersive-ar setup, dom-overlay, transparent canvas enforcement
    OriginAnchor.ts        # Shared physical room origin calibration (floor hex marker + heading lock)
    ArenaBuilder.ts        # Placeable virtual Hard-Light Cover Walls & Energy Pillars in Arena Local Space
    DesktopFallback.ts     # ?desktop=1 webcam + mouse/keyboard controller & iOS gyro fallback
  weapons/
    WeaponCatalog.ts       # Original sci-fi blasters: PULSE-7, PRISM-X, VOLT-ARC, RAIL-9
    BlasterViewmodel.ts    # 3D procedural hard-light blaster, animated heat vents, ADS lerp, diegetic rail bar
    TracerSystem.ts        # Pooled glowing plasma bolts, barrier ricochet math, muzzle flash, impact sparks
  combat/
    PoseHitDetector.ts     # MediaPipe PoseLandmarker integration + head/torso screen-space target brackets
    DroneManager.ts        # Solo/Co-op hovering AI AR drones (strafe, shield, telegraph beam, energy drop)
    PickupSystem.ts        # Holographic floor Supply Pads (Cryo Vent, Prism Shield, Overdrive Burst)
  net/
    RoomClient.ts          # WebRTC/PeerJS mesh (max 6 peers), 25 Hz Arena Local transform & barrier sync
    SyncInterpolator.ts    # Smooth remote player interpolation + off-screen direction vectors for Arc Compass
  ui/
    HudOverlay.ts          # Translucent frosted-glass AR HUD: circular FIRE/AIM pads, 3D Arc Compass, Pause menu
    LobbyOverlay.ts        # Glassmorphic Play/Armory/Squad cards (FFA 4-player, Teams 3v3, Solo Wave, QR join)
    HoloBanner.ts          # Custom geometric Holo-Crest & Visor Dissolve effects on elimination
  audio/
    SynthAudio.ts          # Web Audio procedural plasma shots, ricochet pings, steam vent hiss, shield hum
api/
    room.ts                # Optional Vercel lightweight room peer-ID discovery endpoint
```

## 4. Non-Negotiable Technical Rules
1. **Never Cover the Camera Feed:** In WebXR AR mode, ALWAYS enforce `scene.background = null` and `renderer.setClearAlpha(0)`. Never add an opaque skybox, solid background color, or full-screen fog that hides the rear camera passthrough.
2. **Arena Local Coordinate System:** Every networked player position, virtual Hard-Light Cover Wall, drone, laser bolt, ricochet point, and floor pad MUST be stored and transmitted in **Arena Local Coordinates** (relative to the calibrated `OriginAnchor`), never raw WebXR device space.
3. **Virtual Cover Occlusion:** Laser bolts and raycasts MUST test intersection against placed Hard-Light Cover Walls (`ArenaBuilder.ts`) before hitting players or drones—triggering spark bursts or `PRISM-X` ricochet bounces.
4. **Hit Authority & Balance:** Players start with `350 HP` (regenerating visor shield after `4s` out of combat). Shooter-side hit confirmation validates line-of-sight (not blocked by virtual cover) and `MAX_RANGE = 25m`, sending a reliable `HIT_EVENT` over WebRTC.
5. **Performance Budget:** Maintain `60 FPS` on mid-range Android phones. Keep total procedural scene geometry under `4,000` triangles, pool all laser bolts/sparks, cap `devicePixelRatio` at `2`, and run MediaPipe inference at `20–30 Hz` decoupled from the render loop.
6. **Visual Style (Translucent Cyber-Sport Glass):**
   - Frosted glass UI panels (`rgba(12, 20, 36, 0.65)`, `backdrop-filter: blur(12px)`), crisp geometric typography, and high-contrast neon accents (`#00F0FF` Cyan, `#FF2A85` Magenta, `#B8FF00` Volt Lime).
   - Keep `85%+` of the screen unobstructed during `PLAYING` state so the real room remains the star.
7. **Build Hygiene:** Always run `npm run build` (`tsc && vite build`) at the end of every phase and fix every TypeScript error before finishing.