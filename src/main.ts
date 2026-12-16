import * as THREE from 'three';
import './style.css';
import { EventBus } from './core/EventBus';
import { GameState } from './core/GameState';
import { SynthAudio } from './audio/SynthAudio';
import { XRSessionManager } from './xr/XRSessionManager';
import { OriginAnchor } from './xr/OriginAnchor';
import { DesktopFallback, type FallbackMode } from './xr/DesktopFallback';
import { TracerSystem, makeObstacle } from './weapons/TracerSystem';
import { WeaponController } from './weapons/WeaponController';
import { BlasterViewmodel } from './weapons/BlasterViewmodel';
import { WEAPONS } from './weapons/WeaponCatalog';
import { FlickDetector, HudOverlay, type StartChoice } from './ui/HudOverlay';
import { COLORS } from './core/GameConfig';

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
let fallback: DesktopFallback | null = null;
let testWall: THREE.Object3D | null = null;

tracer.onRicochet = () => audio.ricochet();
tracer.onImpact = () => audio.impact();
hud.setWeapon(WEAPONS[0]);

// ---------- helpers ----------
const tmpMuzzle = new THREE.Vector3();
const tmpCam = new THREE.Vector3();
const tmpDir = new THREE.Vector3();
const tmpTarget = new THREE.Vector3();

function addTestWall(): void {
  // dev aid (?testwall=1): one angled cover wall so PRISM-X ricochet can be verified before Phase 2
  const yaw = 0.45;
  const g = new THREE.Group();
  const plane = new THREE.Mesh(
    new THREE.PlaneGeometry(2.4, 1.8),
    new THREE.MeshBasicMaterial({ color: COLORS.cyan, transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }),
  );
  const edges = new THREE.LineSegments(
    new THREE.EdgesGeometry(plane.geometry),
    new THREE.LineBasicMaterial({ color: COLORS.cyan }),
  );
  g.add(plane, edges);
  g.position.set(0, 0.9, -5);
  g.rotation.y = yaw;
  origin.arenaRoot.add(g);
  testWall = g;
  tracer.obstacles.push(makeObstacle(g.position, yaw, 2.4, 1.8));
}

function clearTestWall(): void {
  if (testWall) origin.arenaRoot.remove(testWall);
  testWall = null;
  tracer.obstacles.length = 0;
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
  const o = origin.lock(xr.camera);
  audio.lock();
  bus.emit('origin:locked', o);
  if (params.get('testwall') === '1') addTestWall();
  hud.toast('ARENA ORIGIN LOCKED');
  game.set('PLAYING');
});
bus.on('ui:reset', () => {
  tracer.clear();
  clearTestWall();
  origin.unlock();
  weapons.reset();
  viewmodel.setAim(false);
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
        tracer.clear();
        clearTestWall();
        origin.unlock();
        weapons.reset();
        game.set('LOBBY');
        void showStart();
      };
    } else {
      if (choice === 'ios') await tryLockLandscape();
      fallback = new DesktopFallback(choice as FallbackMode, bus, () => game.state === 'PLAYING' && !game.paused);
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
        : 'SIMULATED FLOOR // fallback mode',
    );
  }

  weapons.update(dt, game.isCombatActive);
  viewmodel.update(dt, weapons.heat, weapons.venting, weapons.ventProgress);
  tracer.update(dt);
  hud.update(game.hp, game.maxHp, weapons.heat, weapons.overheated, viewmodel.adsAmount);
});

void showStart();

if (import.meta.env.DEV) {
  (window as unknown as Record<string, unknown>).__prism = { game, weapons, tracer, origin, viewmodel, xr, bus, get fallback() { return fallback; } };
}
