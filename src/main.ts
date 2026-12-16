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
import { RoomClient, normalizeCode, TARGET_TAGS } from './net/RoomClient';
import { RemoteAvatars } from './net/SyncInterpolator';
import type { MatchMode } from './net/Transport';
import { LobbyOverlay } from './ui/LobbyOverlay';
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
const lobby = new LobbyOverlay(overlayEl, bus);
const room = new RoomClient(() => arena.walls, params.get('net') === 'local');
const avatars = new RemoteAvatars(origin.arenaRoot, tracer, (id, dmg) => room.sendHit(id, dmg));
let fallback: DesktopFallback | null = null;
let multi = false; // current run is a multiplayer match
let lobbyMode: MatchMode = 'solo';
let lobbyStatus = '';
let lastHitBy = '';
let respawnTimer = 0;
let poseAcc = 0;
const EQUAL_DAMAGE = 30;
const RESPAWN_S = 4;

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

/** Enter PLAYING (solo waves or a multiplayer match). */
function beginPlay(): void {
  stopRun(false);
  arena.setActive(false);
  tracer.damageOverride = multi && room.equal ? EQUAL_DAMAGE : null;
  game.set('PLAYING');
  if (fallback?.cameraOk) void pose.init(document.getElementById('cam') as HTMLVideoElement);
}

function startWaves(): void {
  beginPlay();
  drones.start();
}

// ---------- multiplayer glue ----------
function joinUrl(code: string): string {
  const u = new URL(location.origin + location.pathname);
  u.searchParams.set('room', code);
  if (params.get('net') === 'local') u.searchParams.set('net', 'local');
  return u.toString();
}

function renderLobby(): void {
  lobby.render({
    mode: room.role ? room.mode : lobbyMode,
    role: room.role,
    code: room.code,
    players: room.players,
    myId: room.myId,
    equal: room.equal,
    joinUrl: room.code ? joinUrl(room.code) : '',
    status: lobbyStatus,
  });
}

function scoreText(): string {
  if (!multi) return '';
  const mine = room.scores[room.myId] ?? 0;
  if (room.mode === 'squad') return `ALPHA ${room.teamScores[0]}  —  BRAVO ${room.teamScores[1]}   (FIRST TO ${TARGET_TAGS})`;
  const top = Math.max(0, ...Object.values(room.scores));
  return `YOU ${mine} · TOP ${top} · FIRST TO ${TARGET_TAGS}`;
}

function leaveToLobby(): void {
  window.clearTimeout(respawnTimer);
  room.leave();
  avatars.clear();
  stopRun(true);
  tracer.damageOverride = null;
  origin.unlock();
  multi = false;
  hud.setSetupRole('owner');
  lobbyStatus = '';
  game.set('LOBBY');
  lobby.show();
  renderLobby();
}

room.ev.onRoster = () => {
  if (room.role === 'guest') lobbyMode = room.mode;
  avatars.setPlayers(room.players, room.myId, room.mode);
  renderLobby();
};
room.ev.onStart = () => {
  multi = true;
  lobby.hide();
  game.set('CALIBRATING');
};
room.ev.onBarriers = (walls) => {
  arena.clear();
  for (const w of walls) arena.add(w);
};
room.ev.onGo = () => {
  if (game.state === 'ARENA_SETUP') beginPlay();
};
room.ev.onPose = (id, m) => avatars.interp.push(id, m.p, m.yaw, m.alive, performance.now());
room.ev.onShot = (_id, m) => {
  const spec = WEAPONS.find((w) => w.id === m.w);
  if (!spec) return;
  tracer.fireLocal(spec, new THREE.Vector3(...m.o), new THREE.Vector3(...m.d), true);
  audio.shot(spec.id);
};
room.ev.onHit = (from, dmg) => {
  if (game.state !== 'PLAYING') return;
  lastHitBy = from;
  game.damage(dmg);
};
room.ev.onScore = () => hud.setScoreLine(scoreText());
room.ev.onEnd = (winner) => {
  window.clearTimeout(respawnTimer);
  tracer.clear();
  game.set('GAMEOVER');
  hud.showMatchOver(winner, scoreText().replace(/\s+/g, ' '));
  audio.gameOver();
};
room.ev.onPeerLeft = (id) => {
  hud.toast(`${room.playerName(id)} LEFT`);
  avatars.remove(id);
};
room.ev.onHostLeft = () => {
  hud.toast('HOST LEFT THE ROOM');
  leaveToLobby();
  lobbyStatus = 'HOST LEFT THE ROOM';
  renderLobby();
};
room.ev.onKicked = (reason) => {
  room.leave();
  avatars.clear();
  lobbyStatus = reason;
  renderLobby();
};

bus.on('lobby:mode', ({ mode }) => {
  if (room.role === 'host') room.setMode(mode);
  else if (!room.role) lobbyMode = mode;
  renderLobby();
});
bus.on('lobby:host', async () => {
  lobbyStatus = 'OPENING ROOM...';
  renderLobby();
  try {
    await room.host(lobbyMode === 'solo' ? 'ffa' : lobbyMode);
    lobbyMode = room.mode;
    lobbyStatus = 'SHARE THE CODE OR QR. START WHEN READY.';
  } catch (e) {
    lobbyStatus = (e as Error).message || 'COULD NOT HOST';
  }
  renderLobby();
});
bus.on('lobby:join', async ({ code }) => {
  const c = normalizeCode(code);
  if (c.length !== 4) {
    lobbyStatus = 'ENTER THE 4-CHARACTER CODE';
    renderLobby();
    return;
  }
  lobbyStatus = `JOINING ${c}...`;
  renderLobby();
  try {
    await room.join(c);
    lobbyMode = room.mode;
    lobbyStatus = 'JOINED. WAITING FOR THE HOST TO START.';
  } catch (e) {
    room.leave();
    lobbyStatus = (e as Error).message || 'COULD NOT JOIN';
  }
  renderLobby();
});
bus.on('lobby:team', () => room.switchTeam());
bus.on('lobby:equal', ({ on }) => room.setEqual(on));
bus.on('lobby:leave', () => {
  room.leave();
  avatars.clear();
  lobbyStatus = '';
  renderLobby();
});
bus.on('lobby:start', () => {
  if (!room.role) {
    // solo wave
    multi = false;
    lobby.hide();
    game.set('CALIBRATING');
  } else if (room.role === 'host' && room.players.length >= 2) {
    multi = true;
    room.start();
    lobby.hide();
    game.set('CALIBRATING');
  }
});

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
  const f = tracer.fire(spec, tmpMuzzle, tmpDir);
  if (multi && f) room.sendShot(weaponId, [f.origin.x, f.origin.y, f.origin.z], [f.dir.x, f.dir.y, f.dir.z]);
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
  const guest = multi && room.role === 'guest';
  arena.setActive(!guest);
  hud.setSetupRole(guest ? 'guest' : 'owner', multi ? 'START MATCH' : 'START WAVES');
  hud.setWallCount(arena.count, 3);
  // dev aid (?testwall=1): pre-place one angled wall
  if (!guest && params.get('testwall') === '1') arena.add({ x: 0, z: -5, yaw: 0.45, w: 1.6, h: 1.9 });
  if (guest && room.live) beginPlay(); // the host already started: jump straight in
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
bus.on('arena:count', ({ n, max }) => {
  hud.setWallCount(n, max);
  if (multi && room.role === 'host') room.sendBarriers();
});
bus.on('arena:start', () => {
  if (game.state !== 'ARENA_SETUP') return;
  if (!multi) startWaves();
  else if (room.role === 'host') {
    room.go();
    beginPlay();
  }
});
bus.on('ui:restart', () => {
  if (game.state === 'GAMEOVER' && !multi) startWaves();
});
bus.on('ui:rebuild', () => {
  if (multi) {
    leaveToLobby();
    return;
  }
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
  if (game.hp <= 0 && game.state === 'PLAYING' && multi) {
    // tagged by another player: report the kill, sit out RESPAWN_S seconds, come back at full HP
    game.set('TAGGED');
    room.sendTagged(lastHitBy);
    hud.banner(`TAGGED BY ${room.playerName(lastHitBy)}`);
    audio.gameOver();
    respawnTimer = window.setTimeout(() => {
      if (game.state !== 'TAGGED') return;
      game.resetPlayer();
      weapons.reset();
      game.set('PLAYING');
      hud.banner('BACK IN');
    }, RESPAWN_S * 1000);
  } else if (game.hp <= 0 && game.state === 'PLAYING') {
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
  if (multi && room.role === 'host') room.sendBarriers(); // walls were cleared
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
        leaveToLobby();
        lobby.hide();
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
  game.set('LOBBY');
  lobby.show();
  renderLobby();
  const roomParam = params.get('room');
  if (roomParam) {
    lobby.setJoinCode(normalizeCode(roomParam));
    lobbyMode = 'ffa';
    bus.emit('lobby:join', { code: roomParam });
  }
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

  avatars.update(performance.now());
  if (multi && room.connected && (game.state === 'PLAYING' || game.state === 'TAGGED' || game.state === 'ARENA_SETUP')) {
    poseAcc += dt;
    if (poseAcc >= 0.04) {
      poseAcc = 0;
      xr.camera.getWorldDirection(tmpDir);
      const yaw = Math.atan2(-tmpDir.x, -tmpDir.z) - origin.arenaRoot.rotation.y;
      room.sendPose([eyeLocal.x, eyeLocal.y, eyeLocal.z], yaw, game.state !== 'TAGGED');
    }
  }
  if (game.state === 'ARENA_SETUP') arena.updateReticle(xr.camera, xr.isPresenting ? xr.getHit() : null, 0);

  weapons.update(dt, game.isCombatActive);
  viewmodel.update(dt, weapons.heat, weapons.venting, weapons.ventProgress);
  drones.update(dt, eyeLocal, game.isCombatActive);
  tracer.update(dt);
  pose.update(performance.now(), game.isCombatActive);
  updateCompass();
  hud.setWaveInfo(
    game.state === 'PLAYING' && !multi ? `WAVE ${drones.wave} · ${drones.aliveCount} DRONES · BEST ${drones.best}` : '',
  );
  hud.setScoreLine(scoreText());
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
  const threats = [...drones.threats, ...avatars.enemyPositions().map((pos) => ({ pos, charging: false }))];
  for (const t of threats) {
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
  (window as unknown as Record<string, unknown>).__prism = { game, weapons, tracer, origin, viewmodel, xr, bus, arena, drones, pose, hud, room, avatars, lobby, get fallback() { return fallback; } };
}
