import * as THREE from 'three';
import './style.css';
import { EventBus } from './core/EventBus';
import { GameState } from './core/GameState';
import { SynthAudio } from './audio/SynthAudio';
import { XRSessionManager } from './xr/XRSessionManager';
import { OriginAnchor } from './xr/OriginAnchor';
import { DesktopFallback, type FallbackMode } from './xr/DesktopFallback';
import { TracerSystem } from './weapons/TracerSystem';
import { ArenaBuilder } from './xr/ArenaBuilder';
import { DroneManager } from './combat/DroneManager';
import { PoseHitDetector } from './combat/PoseHitDetector';
import { WeaponController } from './weapons/WeaponController';
import { BlasterViewmodel } from './weapons/BlasterViewmodel';
import { WEAPONS } from './weapons/WeaponCatalog';
import { FlickDetector, HudOverlay, type StartChoice } from './ui/HudOverlay';

const params = new URLSearchParams(location.search);

// Landscape-first: on touch devices a portrait screen shows a rotate prompt (see style.css #rotate)
if (window.matchMedia('(pointer: coarse)').matches || params.get('landscape') === '1') {
  document.body.classList.add('need-landscape');
}

/** Best effort only: works on Android Chrome when fullscreen, ignored elsewhere (rotate prompt covers it). */
async function tryLockLandscape(): Promise<void> {
  try {
    const o = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> };
    await o.lock?.('landscape');
  } catch {
    /* not allowed here */
  }
}
const overlayEl = document.getElementById('overlay') as HTMLElement;

// ---------- systems ----------
const bus = new EventBus();
const game = new GameState(bus);
const audio = new SynthAudio();
const xr = new XRSessionManager();
const origin = new OriginAnchor(xr.scene);
const tracer = new TracerSystem(origin.arenaRoot);
const weapons = new WeaponController(bus);
const viewmodel = new BlasterViewmodel(xr.camera);
const hud = new HudOverlay(overlayEl, bus);
const flick = new FlickDetector(bus, () => game.isCombatActive);
const arena = new ArenaBuilder(origin.arenaRoot, tracer, origin, bus);
const drones = new DroneManager(origin.arenaRoot, tracer, bus);
const pose = new PoseHitDetector(hud.bracketsEl);
let fallback: DesktopFallback | null = null;

tracer.onRicochet = () => audio.ricochet();
tracer.onImpact = () => audio.impact();
tracer.onTargetHit = () => audio.hitConfirm();
drones.onDroneShot = () => audio.droneShot();
drones.onDroneCharge = () => audio.droneCharge();
drones.onDroneKilled = () => audio.droneDie();
drones.onPlayerHit = (n) => game.damage(n);
drones.onPickup = () => {
  game.heal(25);
  audio.pickup();
  hud.toast('+25 HP');
};
hud.setWeapon(WEAPONS[0]);

// ---------- helpers ----------
const tmpMuzzle = new THREE.Vector3();
const tmpCam = new THREE.Vector3();
const tmpDir = new THREE.Vector3();
const tmpTarget = new THREE.Vector3();

const eyeLocal = new THREE.Vector3();
const tmpW = new THREE.Vector3();

/** Full teardown of a run (drones, bolts, walls stay unless `walls`). */
function stopRun(walls: boolean): void {
  drones.reset();
  tracer.clear();
  weapons.reset();
  game.resetPlayer();
  viewmodel.setAim(false);
  if (walls) {
    arena.clear();
    arena.setActive(false);
  }
}

function startWaves(): void {
  stopRun(false);
  arena.setActive(false);
  game.set('PLAYING');
  drones.start();
  if (fallback?.cameraOk) void pose.init(document.getElementById('cam') as HTMLVideoElement);
}

// ---------- events ----------
bus.on('state', ({ to }) => {
  hud.setState(to);
  origin.showPreview(to === 'CALIBRATING');
  if (to !== 'PLAYING') weapons.setTrigger(false);
});

bus.on('input:fire', ({ down }) => weapons.setTrigger(down && game.isCombatActive));
bus.on('input:aim', ({ down }) => viewmodel.setAim(down && game.isCombatActive));
bus.on('input:swap', () => {
  if (!game.isCombatActive) return;
  weapons.swap();
  audio.swap();
});
bus.on('input:vent', ({ flick: byFlick }) => {
  if (!game.isCombatActive) return;
  weapons.vent(byFlick);
});
bus.on('weapon', ({ index }) => {
  viewmodel.setWeapon(index);
  hud.setWeapon(WEAPONS[index]);
});
bus.on('vent', ({ flick: byFlick }) => {
  audio.vent(byFlick);
  viewmodel.ventBurst();
  hud.toast(byFlick ? 'FLICK VENT' : 'PLASMA VENT');
});
bus.on('overheat', () => {
  audio.overheat();
  hud.toast('OVERHEATED // VENT');
});
bus.on('shot', ({ weaponId }) => {
  const spec = WEAPONS.find((w) => w.id === weaponId)!;
  const cam = xr.camera;
  cam.updateMatrixWorld(true);
  viewmodel.muzzleWorld(tmpMuzzle);
  cam.getWorldPosition(tmpCam);
  cam.getWorldDirection(tmpDir);
  tmpTarget.copy(tmpCam).addScaledVector(tmpDir, 30);
  tmpDir.copy(tmpTarget).sub(tmpMuzzle).normalize(); // converge on the crosshair
  tracer.fire(spec, tmpMuzzle, tmpDir);
  viewmodel.kick(1);
  audio.shot(weaponId);
});
bus.on('toast', ({ text }) => hud.toast(text));
bus.on('ui:lock', () => {
  if (game.state !== 'CALIBRATING') return;
  const o = origin.lock(xr.camera);
  audio.lock();
  bus.emit('origin:locked', o);
  game.set('ARENA_SETUP');
  arena.setActive(true);
  hud.setWallCount(arena.count, 3);
  // dev aid (?testwall=1): pre-place one angled wall
  if (params.get('testwall') === '1') arena.add({ x: 0, z: -5, yaw: 0.45, w: 1.6, h: 1.9 });
});
// Desktop: LMB acts on the current setup step, Enter confirms (lock origin / start waves)
bus.on('input:fire', ({ down }) => {
  if (!down) return;
  if (game.state === 'CALIBRATING') bus.emit('ui:lock');
  else if (game.state === 'ARENA_SETUP') bus.emit('arena:place');
});
bus.on('input:confirm', () => {
  if (game.state === 'CALIBRATING') bus.emit('ui:lock');
  else if (game.state === 'ARENA_SETUP') bus.emit('arena:start');
  else if (game.state === 'GAMEOVER') bus.emit('ui:restart');
});
bus.on('arena:place', () => {
  if (game.state !== 'ARENA_SETUP') return;
  const ok = arena.place();
  audio.ui();
  hud.toast(ok ? `WALL ${arena.count}/3 PLACED` : arena.count >= 3 ? 'WALL LIMIT REACHED' : 'TOO FAR AWAY');
});
bus.on('arena:undo', () => {
  if (game.state === 'ARENA_SETUP') arena.undo();
});
bus.on('arena:count', ({ n, max }) => hud.setWallCount(n, max));
bus.on('arena:start', () => {
  if (game.state === 'ARENA_SETUP') startWaves();
});
bus.on('ui:restart', () => {
  if (game.state === 'GAMEOVER') startWaves();
});
bus.on('ui:rebuild', () => {
  stopRun(false);
  arena.setActive(true);
  game.set('ARENA_SETUP');
});
bus.on('wave', ({ n }) => {
  hud.banner(`WAVE ${n}`);
  audio.wave();
});
bus.on('damage', () => {
  audio.hurt();
  hud.flashDamage();
  if (game.hp <= 0 && game.state === 'PLAYING') {
    const r = drones.finish();
    game.set('GAMEOVER');
    hud.showGameOver(r.wave, r.best);
    audio.gameOver();
    bus.emit('gameover', r);
  }
});
bus.on('ui:reset', () => {
  stopRun(true);
  origin.unlock();
  game.set('CALIBRATING');
});
bus.on('ui:recenter', () => {
  fallback?.recenter();
  viewmodel.recenter();
});
bus.on('ui:sound', ({ on }) => audio.setMuted(!on));
bus.on('ui:flick', ({ on }) => (flick.enabled = on));
bus.on('ui:pause', ({ paused }) => {
  game.paused = paused;
  if (paused) {
    weapons.setTrigger(false);
    viewmodel.setAim(false);
  }
});

// ---------- start flow ----------
async function begin(choice: StartChoice): Promise<void> {
  audio.unlock();
  void flick.enable(); // iOS needs this inside the tap handler
  hud.setStartError('');
  try {
    if (choice === 'xr') {
      await xr.startAR(overlayEl);
      document.body.classList.add('xr-active');
      xr.onSessionEnd = () => {
        document.body.classList.remove('xr-active');
        stopRun(true);
        origin.unlock();
        game.set('LOBBY');
        void showStart();
      };
    } else {
      if (choice === 'ios') await tryLockLandscape();
      fallback = new DesktopFallback(
        choice as FallbackMode,
        bus,
        () => ['CALIBRATING', 'ARENA_SETUP', 'PLAYING'].includes(game.state) && !game.paused,
        () => game.state === 'PLAYING',
      );
      await fallback.start();
    }
  } catch (e) {
    console.error(e);
    hud.setStartError(
      choice === 'xr'
        ? 'Could not start AR: ' + ((e as Error).message || 'unknown error') + '. Try Desktop or iPhone mode.'
        : 'Could not start: ' + ((e as Error).message || 'unknown error'),
    );
    return;
  }
  hud.hideStart();
  game.set('CALIBRATING');
}

async function showStart(): Promise<void> {
  const xrOk = await xr.isXRSupported();
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent);
  let preferred: StartChoice = xrOk ? 'xr' : ios ? 'ios' : 'desktop';
  if (params.get('desktop') === '1') preferred = 'desktop';
  if (params.get('ios-fallback') === '1') preferred = 'ios';
  let reason: string;
  if (xrOk) reason = '<b>WebXR AR ready.</b> Hold your phone like a blaster scope and enter the arena.';
  else if (!window.isSecureContext) reason = 'Not a secure context: WebXR and camera need <b>HTTPS</b>.';
  else reason = 'WebXR AR is not available here. Use <b>Desktop</b> (webcam/sim) or <b>iPhone</b> (camera + gyro) mode.';
  hud.showStart({ xrSupported: xrOk, preferred, reason, onChoose: (c) => void begin(c) });
}

// ---------- frame loop ----------
xr.run((dt) => {
  if (!xr.isPresenting && fallback) fallback.update(dt, xr.camera);

  if (game.state === 'CALIBRATING') {
    origin.updatePreview(xr.camera, xr.isPresenting ? xr.getHit() : null, dt);
    hud.setCalibStatus(
      xr.isPresenting
        ? origin.onRealFloor
          ? 'FLOOR DETECTED // HEX SNAPPED TO REAL FLOOR'
          : 'SCANNING FLOOR... move the phone slowly (estimated floor in use)'
        : 'SIMULATED FLOOR // desktop: click to look around, then Enter or LMB to lock',
    );
  }

  xr.camera.getWorldPosition(tmpCam);
  origin.toArenaLocal(tmpCam, eyeLocal);

  if (game.state === 'ARENA_SETUP') arena.updateReticle(xr.camera, xr.isPresenting ? xr.getHit() : null, 0);

  weapons.update(dt, game.isCombatActive);
  viewmodel.update(dt, weapons.heat, weapons.venting, weapons.ventProgress);
  drones.update(dt, eyeLocal, game.isCombatActive);
  tracer.update(dt);
  pose.update(performance.now(), game.isCombatActive);
  updateCompass();
  hud.setWaveInfo(
    game.state === 'PLAYING' ? `WAVE ${drones.wave} · ${drones.aliveCount} DRONES · BEST ${drones.best}` : '',
  );
  hud.update(game.hp, game.maxHp, weapons.heat, weapons.overheated, viewmodel.adsAmount);
});

/** Visor arc: chevrons for drones that are outside the camera's horizontal field of view. */
function updateCompass(): void {
  if (game.state !== 'PLAYING') {
    hud.updateCompass([]);
    return;
  }
  const cam = xr.camera;
  cam.getWorldPosition(tmpCam);
  cam.getWorldDirection(tmpDir);
  const yawF = Math.atan2(-tmpDir.x, -tmpDir.z);
  const halfFov = Math.atan(1 / Math.max(0.1, cam.projectionMatrix.elements[0]));
  const items: { rel: number; urgency: number }[] = [];
  for (const t of drones.threats) {
    origin.toWorld(t.pos, tmpW);
    const dx = tmpW.x - tmpCam.x;
    const dz = tmpW.z - tmpCam.z;
    let rel = -(Math.atan2(-dx, -dz) - yawF); // positive = to the right
    rel = Math.atan2(Math.sin(rel), Math.cos(rel));
    if (Math.abs(rel) < halfFov * 0.95) continue; // on screen already
    const dist = Math.hypot(dx, dz);
    items.push({ rel, urgency: t.charging ? 1 : Math.min(0.8, Math.max(0.1, 1 - dist / 12)) });
  }
  hud.updateCompass(items);
}

void showStart();

if (import.meta.env.DEV) {
  (window as unknown as Record<string, unknown>).__prism = { game, weapons, tracer, origin, viewmodel, xr, bus, arena, drones, pose, hud, get fallback() { return fallback; } };
}
