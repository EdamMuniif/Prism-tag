# Test PRISM TAG on your Android phone

## Setup (once per session)
1. PC and phone on the **same Wi-Fi**.
2. On the PC, open a terminal in `D:\WEB\ar-laser-tag` and run:
   ```
   npm run dev
   ```
   Allow **Node.js** through Windows Firewall if a prompt appears (tick Private networks).
3. Find the PC's IPv4 address: run `ipconfig` and read "IPv4 Address" (currently `192.168.17.186`, may change).
4. On the phone, open **Chrome** and go to `https://<PC-IP>:5173`
5. Certificate warning: tap **Advanced** -> **Proceed to <PC-IP> (unsafe)**. It is your own self-signed cert.
6. Hold the phone in **landscape** (portrait shows a "rotate your phone" screen).

## What to do
1. Tap **ENTER AR (ANDROID)**. Allow camera when asked.
   - If the button is greyed out, AR is not available: tell me what the note says.
2. **Calibrate:** you should see the live camera and a cyan hexagon on the floor. Aim at the floor, face the direction you want as "forward", tap **LOCK ARENA ORIGIN**.
3. **Fire:** right thumb = FIRE, left thumb = AIM (hold). Bolts should come out of the blaster toward the screen centre.
4. **Weapons:** tap the weapon name at the bottom to swap PULSE-7 (3-round burst) and PRISM-X (single heavy shot).
5. **Heat:** keep firing until the right bar fills and shows OVERHEATED. Then either **tap the right bar** or **flick your phone down sharply** to vent.
6. **Pause** (top-right): check RESUME, REALIGN BLASTER, REDO CALIBRATION, SOUND, FLICK TO VENT.

## Phase 2 checks
7. After LOCK you enter **BUILD YOUR ARENA**: aim at the floor, tap **PLACE WALL** (max 3). Walls face you when placed.
8. Tap **START WAVES**. Pink drones appear. A pink line = a drone is charging: **sidestep** and the shot misses.
9. Hide behind a wall: drones behind walls can't shoot you, and you can't shoot through them.
10. The curved arc at the top shows pink chevrons for drones outside your view. Kill drones, walk over the green pellets for +25 HP.
11. Body brackets (cyan boxes on people) only work in **iPhone/desktop camera modes**, not inside AR yet.

## Company Wi-Fi blocks the phone? Use a hotspot
Turn on your phone's hotspot, connect the PC to it, run `npm run dev` again and use the new Network address it prints.

## Report back
- Does the camera feed show behind the blaster (not a black screen)?
- Does the cyan hexagon sit on the real floor?
- Is the blaster visible and not cut off? Are the buttons easy to hit?
- Does flick-to-vent trigger too easily, or not at all? (threshold: `FLICK_THRESHOLD` in `src/core/GameConfig.ts`)
- Any error text on the start screen, or a crash/freeze?

## No Android handy?
- iPhone: add `?ios-fallback=1` to the address (camera + gyro, no real AR).
- PC only: `npm run dev:local`, then open `http://localhost:5174/?desktop=1&testwall=1`.
  Click the page once to capture the mouse (Esc frees it). Calibrate/setup: LMB or Enter = lock origin / place wall, Z = undo, Enter = start waves.
  Play: LMB or Space fire, RMB aim, V vent, Q swap, WASD move.
