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
import { PickupSystem, type PadDef } from './combat/PickupSystem';
import { FLASH_RADIUS, GadgetSystem } from './combat/GadgetSystem';
import { raycastObstacles } from './weapons/TracerSystem';
import { RoomClient, normalizeCode, TARGET_TAGS } from './net/RoomClient';
import { RemoteAvatars } from './net/SyncInterpolator';
import type { MatchMode } from './net/Transport';
import { LobbyOverlay } from './ui/LobbyOverlay';
import { Progression, colorwayHex, DEFAULT_EQUIPPED } from './core/Progression';
import { HoloBanner } from './ui/HoloBanner';
import { ArmoryOverlay } from './ui/ArmoryOverlay';
import { RecoveryOverlay } from './ui/RecoveryOverlay';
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
const avatars = new RemoteAvatars(origin.arenaRoot, tracer, (id, dmg, shred) => room.sendHit(id, dmg, shred));
const pickups = new PickupSystem(origin.arenaRoot);
const gadget = new GadgetSystem(origin.arenaRoot, tracer.obstacles);

// ---------- progression, cosmetics, post-match summary (all local, saved on this device) ----------
const recovery = new RecoveryOverlay(overlayEl);
const progression = new Progression();
const holo = new HoloBanner(overlayEl);
const armory = new ArmoryOverlay(overlayEl, progression);
const stats = { fired: 0, hit: 0, tags: 0, bank: 0 };
let lastBankHitAt = -1e9;

function applyCosmetics(): void {
  const eq = progression.profile.equipped;
  // Cyber Cyan is the default: keep each blaster's own colour; any other colorway recolours my blaster core + bolts
  const tint = eq.colorway === 'cyber-cyan' ? null : parseInt(colorwayHex(eq.colorway).slice(1), 16);
  viewmodel.colorway = tint;
  tracer.colorway = tint;
  room.setCosmetics({ colorway: eq.colorway, crest: eq.crest, dissolve: eq.dissolve });
}

/** Record the finished run and show the summary on top of the game-over panel. */
function finishMatch(won: boolean, wave: number): void {
  const summary = progression.recordMatch({
    won,
    tags: stats.tags,
    bankShotTags: stats.bank,
    shotsFired: stats.fired,
    shotsHit: stats.hit,
    wave,
  });
  armory.showSummary(summary);
}

// ---------- loadout (saved on this device) ----------
type GadgetKind = 'cryo' | 'orb';
const LOADOUT_KEY = 'prism.loadout';
let loadoutCfg: { primary: number; secondary: number; gadget: GadgetKind } = { primary: 0, secondary: 1, gadget: 'cryo' };
try {
  const saved = JSON.parse(localStorage.getItem(LOADOUT_KEY) ?? 'null');
  if (saved && WEAPONS[saved.primary] && WEAPONS[saved.secondary]) loadoutCfg = { ...loadoutCfg, ...saved };
} catch {
  /* storage unavailable */
}
lobby.setLoadout(loadoutCfg.primary, loadoutCfg.secondary, loadoutCfg.gadget);
let gadgetReady = true;
let streak = 0;
let wasRegen = false;
let lastMyScore = 0;
let scoreCache = '';
let boostT = 0;
const GADGET_LABEL: Record<GadgetKind, string> = { cryo: 'CRYO PULSE', orb: 'FLASH-ORB' };
const BASE_FOV = xr.camera.fov;
let fallback: DesktopFallback | null = null;
let multi = false; // current run is a multiplayer match
let lobbyMode: MatchMode = 'solo';
let lobbyStatus = '';
let lastHitBy = '';
let respawnTimer = 0;
let poseAcc = 0;
const RESPAWN_S = 4;

tracer.onRicochet = () => audio.ricochet();
tracer.onImpact = () => audio.impact();
tracer.onTargetHit = () => {
  audio.hitConfirm();
  stats.hit++;
  if (tracer.lastHitBounces > 0) lastBankHitAt = performance.now();
};
drones.onDroneShot = () => audio.droneShot();
drones.onDroneCharge = () => audio.droneCharge();
drones.onDroneKilled = () => {
  audio.droneDie();
  stats.tags++;
  if (tracer.lastHitBounces > 0) stats.bank++;
  viewmodel.setStreak(++streak);
};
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
const tmpQ = new THREE.Quaternion();

const eyeLocal = new THREE.Vector3();
const tmpW = new THREE.Vector3();

/** Full teardown of a run (drones, bolts, walls stay unless `walls`). */
function stopRun(walls: boolean): void {
  pickups.clear();
  gadget.clear();
  boostT = 0;
  if (fallback) fallback.speedMult = 1;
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
  tracer.equalStats = multi && room.equal;
  weapons.setLoadout(loadoutCfg.primary, loadoutCfg.secondary);
  gadgetReady = true;
  streak = 0;
  lastMyScore = 0;
  stats.fired = stats.hit = stats.tags = stats.bank = 0;
  scoreCache = multi ? scoreText() : '';
  holo.hide();
  viewmodel.setStreak(0);
  hud.setGadget(GADGET_LABEL[loadoutCfg.gadget], true);
  pickups.build(tracer.obstacles);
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
  holo.hide();
  hud.setPaused(false);
  room.leave();
  avatars.clear();
  stopRun(true);
  tracer.equalStats = false;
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
room.ev.onHit = (from, dmg, shred) => {
  if (game.state !== 'PLAYING') return;
  lastHitBy = from;
  game.damage(dmg, shred);
};
room.ev.onScore = () => {
  scoreCache = scoreText();
  hud.setScoreLine(scoreCache);
  const mine = room.scores[room.myId] ?? 0;
  if (mine > lastMyScore) {
    const gained = mine - lastMyScore;
    viewmodel.setStreak((streak += gained));
    stats.tags += gained;
    if (performance.now() - lastBankHitAt < 1500) stats.bank++;
  }
  lastMyScore = mine;
};
room.ev.onEnd = (winner) => {
  window.clearTimeout(respawnTimer);
  tracer.clear();
  game.set('GAMEOVER');
  hud.showMatchOver(winner, scoreText().replace(/\s+/g, ' '));
  audio.gameOver();
  holo.hide();
  const me = room.me;
  const won = room.mode === 'squad' ? !!me && (me.team === 0 ? 'ALPHA' : 'BRAVO') === winner : room.playerName(room.myId) === winner;
  finishMatch(won, 0);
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

function applyPad(def: PadDef): void {
  audio.pickup();
  hud.toast(def.label);
  if (def.type === 'cryo') {
    weapons.purge();
    if (fallback) {
      fallback.speedMult = 1.5; // desktop only; in AR you move at your own speed
      boostT = 6;
    }
  } else if (def.type === 'overshield') game.addShield(150, 20);
  else weapons.overdrive(8);
}
pickups.onClaim = (i, def) => {
  applyPad(def);
  if (multi) room.sendPad(i);
};
room.ev.onPad = (i) => pickups.markClaimed(i);

bus.on('input:gadget', () => {
  if (!game.isCombatActive || !gadgetReady) return;
  gadgetReady = false;
  hud.setGadget(GADGET_LABEL[loadoutCfg.gadget], false);
  if (loadoutCfg.gadget === 'cryo') {
    weapons.purge();
    game.addShield(60, 12);
    audio.pickup();
    hud.toast('CRYO PULSE // HEAT PURGED + SHIELD');
  } else {
    xr.camera.getWorldDirection(tmpDir);
    origin.arenaRoot.getWorldQuaternion(tmpQ).invert();
    const dirL = tmpDir.clone().applyQuaternion(tmpQ).normalize();
    gadget.throwOrb(eyeLocal.clone().addScaledVector(dirL, 0.4).add(new THREE.Vector3(0, -0.2, 0)), dirL);
    audio.swap();
  }
});
gadget.onDetonate = (pos) => {
  tracer.burst(pos, null, 0xff2a85, 40);
  tracer.burst(pos, null, 0xffffff, 20);
  audio.flash();
  drones.stun(pos, FLASH_RADIUS, 3.5);
  if (multi) room.sendFlash([pos.x, pos.y, pos.z]);
};
room.ev.onFlash = (from, p) => {
  if (game.state !== 'PLAYING') return;
  const mine = room.me;
  const sender = room.players.find((x) => x.id === from);
  if (room.mode === 'squad' && mine && sender && mine.team === sender.team) return; // no flashing teammates
  const pos = new THREE.Vector3(...p);
  const dir = eyeLocal.clone().sub(pos);
  const dist = dir.length();
  if (dist > FLASH_RADIUS) return;
  if (dist > 0.01 && raycastObstacles(tracer.obstacles, pos, dir.divideScalar(dist), dist)) return; // cover blocks the flash
  hud.flashBlind(2.5);
  hud.toast('FLASHED');
};
bus.on('lobby:loadout', (l) => {
  loadoutCfg = l;
  try {
    localStorage.setItem(LOADOUT_KEY, JSON.stringify(l));
  } catch {
    /* storage unavailable */
  }
});

bus.on('lobby:armory', () => {
  lobby.hide();
  armory.show();
});
armory.onClose = () => {
  applyCosmetics();
  if (game.state === 'LOBBY') {
    lobby.show();
    renderLobby();
  }
};
applyCosmetics();

bus.on('lobby:mode', ({ mode }) => {
  if (room.role === 'host') room.setMode(mode);
  else if (!room.role) lobbyMode = mode;
  renderLobby();
});
let lobbyBusy = false;
bus.on('lobby:host', async () => {
  if (lobbyBusy) return;
  lobbyBusy = true;
  lobbyStatus = 'OPENING ROOM...';
  renderLobby();
  try {
    await room.host(lobbyMode === 'solo' ? 'ffa' : lobbyMode);
    lobbyMode = room.mode;
    lobbyStatus = 'SHARE THE CODE OR QR. START WHEN READY.';
  } catch (e) {
    lobbyStatus = (e as Error).message || 'COULD NOT HOST';
  }
  lobbyBusy = false;
  renderLobby();
});
bus.on('lobby:join', async ({ code }) => {
  if (lobbyBusy) return;
  const c = normalizeCode(code);
  if (c.length !== 4) {
    lobbyStatus = 'ENTER THE 4-CHARACTER CODE';
    renderLobby();
    return;
  }
  lobbyBusy = true;
  lobbyStatus = `JOINING ${c}...`;
  renderLobby();
  try {
    await room.join(c);
    lobbyMode = room.mode;
    lobbyStatus = 'JOINED. WAITING FOR THE HOST TO START.';
  } catch (e) {
    if ((e as Error).message !== 'CANCELLED') {
      room.leave();
      lobbyStatus = (e as Error).message || 'COULD NOT JOIN';
    }
  }
  lobbyBusy = false;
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
  if (to !== 'PLAYING') weapons.cancelTrigger();
});

bus.on('input:fire', ({ down }) => {
  if (game.isCombatActive) weapons.setTrigger(down);
  else weapons.cancelTrigger(); // never let a release outside combat fire a charged shot
});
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
bus.on('shot', ({ weaponId, charge }) => {
  const spec = WEAPONS.find((w) => w.id === weaponId)!;
  const cam = xr.camera;
  cam.updateMatrixWorld(true);
  viewmodel.muzzleWorld(tmpMuzzle);
  cam.getWorldPosition(tmpCam);
  cam.getWorldDirection(tmpDir);
  tmpTarget.copy(tmpCam).addScaledVector(tmpDir, 30);
  tmpDir.copy(tmpTarget).sub(tmpMuzzle).normalize(); // converge on the crosshair
  stats.fired++;
  const f = tracer.fire(spec, tmpMuzzle, tmpDir, charge);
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
    streak = 0;
    viewmodel.setStreak(0);
    room.sendTagged(lastHitBy);
    const cos = room.players.find((p) => p.id === lastHitBy)?.cos ?? DEFAULT_EQUIPPED;
    holo.show({ by: room.playerName(lastHitBy), crest: cos.crest, dissolve: cos.dissolve, colorway: cos.colorway, seconds: RESPAWN_S });
    audio.gameOver();
    respawnTimer = window.setTimeout(() => {
      if (game.state !== 'TAGGED') return;
      game.resetPlayer();
      weapons.reset();
      game.set('PLAYING');
      holo.hide();
      hud.banner('BACK IN');
    }, RESPAWN_S * 1000);
  } else if (game.hp <= 0 && game.state === 'PLAYING') {
    const r = drones.finish();
    streak = 0;
    viewmodel.setStreak(0);
    game.set('GAMEOVER');
    hud.showGameOver(r.wave, r.best);
    finishMatch(r.wave >= 5, r.wave); // solo "win" = reach wave 5
    audio.gameOver();
    bus.emit('gameover', r);
  }
});
bus.on('ui:reset', () => {
  if (multi && room.live) {
    hud.toast('CANNOT RECALIBRATE MID-MATCH');
    return;
  }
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
    weapons.cancelTrigger();
    viewmodel.setAim(false);
  }
});

// ---------- start flow ----------
let starting = false;
async function begin(choice: StartChoice): Promise<void> {
  if (starting) return; // a second tap while the camera prompt is open would bind everything twice
  starting = true;
  try {
    await beginInner(choice);
  } finally {
    starting = false;
  }
}
async function beginInner(choice: StartChoice): Promise<void> {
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
      if (!fallback.cameraOk) {
        const fb = fallback;
        recovery.show({
          title: 'CAMERA BLOCKED',
          text: 'No camera feed, so the game uses a simulated arena. Allow camera access for this site in the browser settings, then retry.',
          buttons: [
            { label: 'RETRY CAMERA', primary: true, onClick: () => void fb.retryCamera().then((ok) => ok && recovery.hide()) },
            { label: 'CONTINUE WITHOUT CAMERA', onClick: () => recovery.hide() },
          ],
        });
      }
    }
  } catch (e) {
    console.error(e);
    const name = (e as Error).name;
    hud.setStartError(
      choice === 'xr'
        ? name === 'NotAllowedError' || name === 'SecurityError'
          ? 'Camera / AR permission was denied. Allow camera access for this site in the browser settings and tap ENTER AR again, or use Desktop / iPhone mode.'
          : 'Could not start AR: ' + ((e as Error).message || 'unknown error') + '. Try Desktop or iPhone mode.'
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
      `HEADING ${String(origin.headingDeg).padStart(3, '0')}°  //  ` +
      (xr.isPresenting
        ? origin.onRealFloor
          ? 'FLOOR DETECTED // HEX SNAPPED TO REAL FLOOR'
          : 'SCANNING FLOOR... move the phone slowly (estimated floor in use)'
        : 'SIMULATED FLOOR // desktop: click to look around, then Enter or LMB to lock'),
    );
  }

  xr.camera.getWorldPosition(tmpCam);
  origin.toArenaLocal(tmpCam, eyeLocal);
  const playing = game.state === 'PLAYING' || game.state === 'CALIBRATING' || game.state === 'ARENA_SETUP';
  recovery.warn(
    !playing
      ? null
      : xr.isPresenting && xr.trackingLostSec > 1.2
        ? 'TRACKING LOST // MOVE SLOWLY, ADD LIGHT'
        : fallback?.lowLight
          ? 'LOW LIGHT // CAMERA IMAGE IS VERY DARK'
          : null,
  );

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

  game.tick(dt);
  if (game.regenerating !== wasRegen) {
    wasRegen = game.regenerating;
    hud.setRegen(wasRegen);
    if (wasRegen) audio.regenStart();
    else if (game.shield >= game.visorMax) audio.regenFull();
  }
  if (boostT > 0) {
    boostT -= dt;
    if (boostT <= 0 && fallback) fallback.speedMult = 1;
  }
  weapons.update(dt, game.isCombatActive);
  viewmodel.update(dt, weapons.heat, weapons.venting, weapons.ventProgress, weapons.charge);
  pickups.update(dt, eyeLocal, game.isCombatActive);
  gadget.update(dt);
  // RAIL-9 zoom: real FOV zoom when we render the camera ourselves; AR passthrough cannot zoom, so only the holo sight shows
  const zoom = weapons.spec.zoom;
  if (!xr.isPresenting) {
    const z = 1 + (zoom - 1) * viewmodel.adsAmount;
    const fov = (2 * Math.atan(Math.tan((BASE_FOV * Math.PI) / 360) / z) * 180) / Math.PI;
    if (Math.abs(fov - xr.camera.fov) > 0.05) {
      xr.camera.fov = fov;
      xr.camera.updateProjectionMatrix();
    }
  }
  hud.setScope(zoom > 1 && viewmodel.adsAmount > 0.5 && game.isCombatActive, `${zoom}×`);
  drones.update(dt, eyeLocal, game.isCombatActive);
  tracer.update(dt);
  pose.update(performance.now(), game.isCombatActive);
  updateCompass();
  hud.setWaveInfo(
    game.state === 'PLAYING' && !multi ? `WAVE ${drones.wave} · ${drones.aliveCount} DRONES · BEST ${drones.best}` : '',
  );
  hud.setScoreLine(multi ? scoreCache : '');
  hud.update(game.hp, game.maxHp, weapons.heat, weapons.overheated, viewmodel.adsAmount, game.shield, game.maxShield, weapons.charge);
});

/** Visor arc: chevrons for threats outside the camera's horizontal field of view. Allocation-free per frame. */
const compassItems: { rel: number; urgency: number }[] = Array.from({ length: 12 }, () => ({ rel: 0, urgency: 0 }));
let compassN = 0;
let compassHalfFov = 1;
let compassYawF = 0;
function addThreat(pos: THREE.Vector3, charging: boolean): void {
  if (compassN >= compassItems.length) return;
  origin.toWorld(pos, tmpW);
  const dx = tmpW.x - tmpCam.x;
  const dz = tmpW.z - tmpCam.z;
  let rel = -(Math.atan2(-dx, -dz) - compassYawF); // positive = to the right
  rel = Math.atan2(Math.sin(rel), Math.cos(rel));
  if (Math.abs(rel) < compassHalfFov * 0.95) return; // on screen already
  const it = compassItems[compassN++];
  it.rel = rel;
  it.urgency = charging ? 1 : Math.min(0.8, Math.max(0.1, 1 - Math.hypot(dx, dz) / 12));
}
let compassWasEmpty = false;
function updateCompass(): void {
  if (game.state !== 'PLAYING') {
    if (!compassWasEmpty) hud.updateCompass(compassItems, 0);
    compassWasEmpty = true;
    return;
  }
  compassWasEmpty = false;
  const cam = xr.camera;
  cam.getWorldPosition(tmpCam);
  cam.getWorldDirection(tmpDir);
  compassYawF = Math.atan2(-tmpDir.x, -tmpDir.z);
  compassHalfFov = Math.atan(1 / Math.max(0.1, cam.projectionMatrix.elements[0]));
  compassN = 0;
  drones.forEachThreat(addThreat);
  avatars.forEachEnemy((p) => addThreat(p, false));
  hud.updateCompass(compassItems, compassN);
}

void showStart();

if (import.meta.env.DEV) {
  (window as unknown as Record<string, unknown>).__prism = { recovery, progression, armory, holo, stats, pickups, gadget, game, weapons, tracer, origin, viewmodel, xr, bus, arena, drones, pose, hud, room, avatars, lobby, get fallback() { return fallback; } };
}
