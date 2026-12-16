import * as THREE from 'three';
import { COLORS } from '../core/GameConfig';
import type { EventBus } from '../core/EventBus';
import { raycastObstacles, type HitTarget, type Obstacle, type TracerSystem } from '../weapons/TracerSystem';

const BEST_KEY = 'prism.bestWave';
const MAX_DRONES = 6;
const DRONE_RADIUS = 0.34;
const BOLT_SPEED = 9; // m/s, slow enough to dodge
const BOLT_RANGE = 22;
const CHARGE_TIME = 1.0;
const AIM_FREEZE = 0.28; // sight stops tracking the player this long before firing
const PLAYER_RADIUS = 0.3;
const PLAYER_BODY = 0.55; // metres below the eye that still count as the player
const DROP_COLLECT = 0.9;

type DState = 'cooldown' | 'charge';

interface Drone {
  group: THREE.Group;
  core: THREE.Mesh;
  sight: THREE.Line;
  sightGeo: THREE.BufferGeometry;
  pos: THREE.Vector3; // Arena Local, live reference used by the HitTarget
  anchor: THREE.Vector3;
  axis: THREE.Vector3;
  amp: number;
  phase: number;
  t: number;
  reposition: number;
  state: DState;
  timer: number;
  aim: THREE.Vector3;
  hp: number;
  maxHp: number;
  dead: boolean;
  stun: number;
  target: HitTarget;
}

interface EBolt {
  mesh: THREE.Mesh;
  active: boolean;
  dir: THREE.Vector3;
  travelled: number;
  damage: number;
}

interface Drop {
  mesh: THREE.Mesh;
  life: number;
  active: boolean;
}

export interface Threat {
  pos: THREE.Vector3; // Arena Local
  charging: boolean;
}

function loadBest(): number {
  try {
    return parseInt(localStorage.getItem(BEST_KEY) ?? '0', 10) || 0;
  } catch {
    return 0;
  }
}
function saveBest(n: number): void {
  try {
    localStorage.setItem(BEST_KEY, String(n));
  } catch {
    /* storage unavailable */
  }
}

/** Solo wave AI. Hovering drones strafe behind/around cover, telegraph, then fire dodgeable bolts. */
export class DroneManager {
  wave = 0;
  best = loadBest();
  running = false;
  private drones: Drone[] = [];
  private bolts: EBolt[] = [];
  private drops: Drop[] = [];
  private waveDelay = 0;
  private serial = 0;
  private bodyGeo: THREE.BufferGeometry;
  private ringGeo: THREE.BufferGeometry;
  private finGeo: THREE.BufferGeometry;
  private coreGeo: THREE.BufferGeometry;
  private bodyMat = new THREE.MeshStandardMaterial({ color: 0x24324a, metalness: 0.6, roughness: 0.4, flatShading: true });
  private ringMat = new THREE.MeshBasicMaterial({ color: COLORS.magenta, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false });
  private coreMat = new THREE.MeshBasicMaterial({ color: COLORS.magenta });
  private boltMat = new THREE.MeshBasicMaterial({ color: 0xff7ab8, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false });
  private dropMat = new THREE.MeshBasicMaterial({ color: COLORS.lime, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false });
  private sightMat = new THREE.LineBasicMaterial({ color: COLORS.magenta, transparent: true, opacity: 0.0, blending: THREE.AdditiveBlending, depthWrite: false });
  private boltGeo = new THREE.SphereGeometry(0.07, 6, 4);
  private dropGeo = new THREE.OctahedronGeometry(0.1, 0);
  private v1 = new THREE.Vector3();
  private v2 = new THREE.Vector3();
  private v3 = new THREE.Vector3();
  private tmpCol = new THREE.Color();

  /** Hooks (audio / game) */
  onPlayerHit?: (damage: number) => void;
  onDroneShot?: () => void;
  onDroneCharge?: () => void;
  onDroneKilled?: () => void;
  onPickup?: () => void;

  constructor(
    private arenaRoot: THREE.Object3D,
    private tracer: TracerSystem,
    private bus: EventBus,
  ) {
    this.bodyGeo = new THREE.IcosahedronGeometry(0.17, 0);
    this.ringGeo = new THREE.TorusGeometry(0.28, 0.018, 4, 12);
    this.ringGeo.rotateX(Math.PI / 2);
    this.finGeo = new THREE.BoxGeometry(0.34, 0.012, 0.08);
    this.coreGeo = new THREE.OctahedronGeometry(0.075, 0);
    for (let i = 0; i < 24; i++) {
      const m = new THREE.Mesh(this.boltGeo, this.boltMat);
      m.visible = false;
      m.frustumCulled = false;
      arenaRoot.add(m);
      this.bolts.push({ mesh: m, active: false, dir: new THREE.Vector3(), travelled: 0, damage: 0 });
    }
    for (let i = 0; i < 8; i++) {
      const m = new THREE.Mesh(this.dropGeo, this.dropMat);
      m.visible = false;
      arenaRoot.add(m);
      this.drops.push({ mesh: m, life: 0, active: false });
    }
  }

  get aliveCount(): number {
    let n = 0;
    for (const d of this.drones) if (!d.dead) n++;
    return n;
  }

  /** allocation-free iteration for the per-frame compass */
  forEachThreat(fn: (pos: THREE.Vector3, charging: boolean) => void): void {
    for (const d of this.drones) if (!d.dead) fn(d.pos, d.state === 'charge');
  }

  get threats(): Threat[] {
    return this.drones.filter((d) => !d.dead).map((d) => ({ pos: d.pos, charging: d.state === 'charge' }));
  }

  // ---------- lifecycle ----------
  start(): void {
    this.reset();
    this.running = true;
    this.beginWave(1);
  }

  /** Remove every drone, bolt and drop. Keeps best wave. */
  reset(): void {
    this.running = false;
    for (const d of this.drones) this.removeDrone(d);
    this.drones.length = 0;
    for (const b of this.bolts) this.killBolt(b);
    for (const d of this.drops) {
      d.active = false;
      d.mesh.visible = false;
    }
    this.wave = 0;
    this.waveDelay = 0;
  }

  /** Called when the player is down. Persists best wave and stops the AI. */
  finish(): { wave: number; best: number } {
    this.running = false;
    if (this.wave > this.best) {
      this.best = this.wave;
      saveBest(this.best);
    }
    return { wave: this.wave, best: this.best };
  }

  private beginWave(n: number): void {
    this.wave = n;
    if (n > this.best) {
      this.best = n;
      saveBest(n);
    }
    const count = Math.min(MAX_DRONES, [0, 2, 3, 3, 4, 4, 5][Math.min(n, 6)] || 2);
    const count2 = n >= 7 ? MAX_DRONES : count;
    for (let i = 0; i < count2; i++) this.spawn(n);
    this.bus.emit('wave', { n, drones: count2 });
  }

  // ---------- drones ----------
  private spawn(wave: number): void {
    const group = new THREE.Group();
    const body = new THREE.Mesh(this.bodyGeo, this.bodyMat);
    const ring = new THREE.Mesh(this.ringGeo, this.ringMat);
    const fin = new THREE.Mesh(this.finGeo, this.bodyMat);
    const core = new THREE.Mesh(this.coreGeo, this.coreMat.clone());
    core.position.z = -0.17;
    group.add(body, ring, fin, core);

    const sightGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, -1)]);
    const sight = new THREE.Line(sightGeo, this.sightMat.clone());
    sight.frustumCulled = false;
    this.arenaRoot.add(group);
    this.arenaRoot.add(sight);

    const ang = Math.random() * Math.PI * 2;
    const r = 6 + Math.random() * 2.5;
    const pos = new THREE.Vector3(Math.cos(ang) * r, 1.2 + Math.random() * 0.6, Math.sin(ang) * r);
    group.position.copy(pos);
    const maxHp = 55 + wave * 10;
    const d: Drone = {
      group,
      core,
      sight,
      sightGeo,
      pos,
      anchor: pos.clone(),
      axis: new THREE.Vector3(1, 0, 0),
      amp: 0.9,
      phase: Math.random() * 6.28,
      t: 0,
      reposition: 0,
      state: 'cooldown',
      timer: 1.5 + Math.random() * 2,
      aim: new THREE.Vector3(),
      hp: maxHp,
      maxHp,
      dead: false,
      stun: 0,
      target: undefined as unknown as HitTarget,
    };
    d.target = {
      center: pos,
      radius: DRONE_RADIUS,
      owner: 'drone' + this.serial++,
      alive: () => !d.dead,
      onHit: (dmg, point) => this.damageDrone(d, dmg, point),
    };
    this.tracer.targets.push(d.target);
    this.drones.push(d);
  }

  private damageDrone(d: Drone, dmg: number, point: THREE.Vector3): void {
    if (d.dead) return;
    d.hp -= dmg;
    this.tracer.burst(point, null, COLORS.magenta, 8);
    (d.core.material as THREE.MeshBasicMaterial).color.setHex(0xffffff);
    if (d.hp <= 0) {
      d.dead = true;
      this.tracer.burst(d.pos, null, COLORS.magenta, 30);
      this.tracer.burst(d.pos, null, 0xffffff, 12);
      this.spawnDrop(d.pos);
      this.removeDrone(d);
      this.onDroneKilled?.();
    }
  }

  private removeDrone(d: Drone): void {
    d.dead = true;
    this.arenaRoot.remove(d.group);
    this.arenaRoot.remove(d.sight);
    d.sightGeo.dispose();
    (d.sight.material as THREE.Material).dispose();
    (d.core.material as THREE.Material).dispose();
    const i = this.tracer.targets.indexOf(d.target);
    if (i >= 0) this.tracer.targets.splice(i, 1);
  }

  private pickAnchor(d: Drone, player: THREE.Vector3): void {
    const walls = this.tracer.obstacles;
    if (walls.length && Math.random() < 0.8) {
      // hide on the far side of a wall from the player, strafing along it (peeking out at the extremes)
      const w: Obstacle = walls[Math.floor(Math.random() * walls.length)];
      const away = this.v1.set(w.center.x - player.x, 0, w.center.z - player.z).normalize();
      d.anchor.set(w.center.x + away.x * 1.3, 1.2 + Math.random() * 0.6, w.center.z + away.z * 1.3);
      d.axis.copy(w.right);
      d.amp = w.halfW + 0.7;
    } else {
      const a = Math.random() * Math.PI * 2;
      const r = 4 + Math.random() * 2.5;
      d.anchor.set(player.x + Math.cos(a) * r, 1.2 + Math.random() * 0.6, player.z + Math.sin(a) * r);
      d.axis.set(-Math.sin(a), 0, Math.cos(a));
      d.amp = 0.9;
    }
    d.reposition = 4 + Math.random() * 3;
  }

  private hasLineOfSight(from: THREE.Vector3, to: THREE.Vector3): boolean {
    const dir = this.v2.copy(to).sub(from);
    const len = dir.length();
    if (len < 1e-3) return true;
    dir.divideScalar(len);
    return !raycastObstacles(this.tracer.obstacles, from, dir, len);
  }

  /** Prism Flash-Orb: drones near the blast lose their targeting for a few seconds. */
  stun(center: THREE.Vector3, radius: number, seconds: number): number {
    let n = 0;
    for (const d of this.drones) {
      if (d.dead || d.pos.distanceTo(center) > radius) continue;
      d.stun = seconds;
      d.state = 'cooldown';
      d.timer = Math.max(d.timer, seconds);
      n++;
    }
    return n;
  }

  // ---------- per frame ----------
  /** playerEye is the camera position in Arena Local space. */
  update(dt: number, playerEye: THREE.Vector3, active: boolean): void {
    this.updateDrops(dt, playerEye, active);
    this.updateBolts(dt, playerEye, active);
    if (!this.running || !active) return;

    const wave = this.wave;
    const cooldownBase = Math.max(1.3, 3.4 - wave * 0.2);
    const charge = Math.max(0.75, CHARGE_TIME - wave * 0.02);

    for (const d of this.drones) {
      if (d.dead) continue;
      d.t += dt;
      d.reposition -= dt;
      if (d.reposition <= 0) this.pickAnchor(d, playerEye);

      // move toward anchor + strafe offset
      const strafe = Math.sin(d.t * 1.1 + d.phase) * d.amp;
      const target = this.v1.copy(d.anchor).addScaledVector(d.axis, strafe);
      target.y += Math.sin(d.t * 2 + d.phase) * 0.08;
      const to = this.v2.copy(target).sub(d.pos);
      const dist = to.length();
      const speed = 2.4 + wave * 0.08;
      if (dist > 1e-3) d.pos.addScaledVector(to, Math.min(1, (speed * dt) / dist));
      d.pos.y = THREE.MathUtils.clamp(d.pos.y, 1.15, 1.85);

      // face the player
      d.group.position.copy(d.pos);
      d.group.rotation.y = Math.atan2(playerEye.x - d.pos.x, playerEye.z - d.pos.z) + Math.PI;
      d.group.children[1].rotation.y += dt * 4;
      (d.core.material as THREE.MeshBasicMaterial).color.lerp(this.tmpCol.setHex(COLORS.magenta), Math.min(1, dt * 6));

      // attack cycle (a blinded drone only drifts)
      const sightMat = d.sight.material as THREE.LineBasicMaterial;
      if (d.stun > 0) {
        d.stun -= dt;
        sightMat.opacity = 0;
        (d.core.material as THREE.MeshBasicMaterial).color.setHex(Math.sin(d.t * 30) > 0 ? 0xffffff : 0x331122);
        continue;
      }
      if (d.state === 'cooldown') {
        sightMat.opacity = 0;
        d.timer -= dt;
        if (d.timer <= 0 && this.hasLineOfSight(d.pos, playerEye)) {
          d.state = 'charge';
          d.timer = charge;
          d.aim.copy(playerEye);
          this.onDroneCharge?.();
        } else if (d.timer <= 0) {
          d.timer = 0.15; // keep waiting for a clear shot (peeks out of cover)
        }
      } else {
        d.timer -= dt;
        if (d.timer > AIM_FREEZE) d.aim.copy(playerEye).y -= 0.25; // track torso, then freeze so it can be dodged
        const k = 1 - Math.max(0, d.timer) / charge;
        sightMat.opacity = 0.15 + 0.7 * k;
        d.core.scale.setScalar(1 + k * 1.2);
        (d.core.material as THREE.MeshBasicMaterial).color.setHex(0xffffff);
        const pa = d.sightGeo.attributes.position as THREE.BufferAttribute;
        pa.setXYZ(0, d.pos.x, d.pos.y, d.pos.z);
        // the sight stops at cover, like the bolt will
        const dir = this.v3.copy(d.aim).sub(d.pos);
        const len = dir.length();
        dir.divideScalar(Math.max(len, 1e-3));
        const hit = raycastObstacles(this.tracer.obstacles, d.pos, dir, len);
        const end = this.v1.copy(d.pos).addScaledVector(dir, hit ? hit.t : len);
        pa.setXYZ(1, end.x, end.y, end.z);
        pa.needsUpdate = true;
        if (d.timer <= 0) {
          this.fire(d, wave);
          d.state = 'cooldown';
          d.timer = cooldownBase * (0.8 + Math.random() * 0.5);
          d.core.scale.setScalar(1);
          sightMat.opacity = 0;
        }
      }
    }

    // wave clear -> next wave
    if (this.drones.every((d) => d.dead) && this.drones.length > 0) {
      this.drones.length = 0;
      this.waveDelay = 3;
      this.bus.emit('toast', { text: `WAVE ${this.wave} CLEAR` });
    }
    if (this.drones.length === 0 && this.waveDelay > 0) {
      this.waveDelay -= dt;
      if (this.waveDelay <= 0) this.beginWave(this.wave + 1);
    }
  }

  private fire(d: Drone, wave: number): void {
    const b = this.bolts.find((x) => !x.active);
    if (!b) return;
    b.active = true;
    b.travelled = 0;
    b.damage = Math.min(40, 18 + wave * 2);
    b.dir.copy(d.aim).sub(d.pos).normalize();
    b.mesh.position.copy(d.pos).addScaledVector(b.dir, 0.25);
    b.mesh.visible = true;
    this.onDroneShot?.();
  }

  private killBolt(b: EBolt): void {
    b.active = false;
    b.mesh.visible = false;
  }

  private updateBolts(dt: number, eye: THREE.Vector3, active: boolean): void {
    for (const b of this.bolts) {
      if (!b.active) continue;
      if (!active) {
        continue;
      }
      const step = BOLT_SPEED * dt;
      const p = b.mesh.position;
      const wall = raycastObstacles(this.tracer.obstacles, p, b.dir, step);
      if (wall) {
        this.tracer.burst(this.v1.copy(p).addScaledVector(b.dir, wall.t), null, COLORS.magenta, 8);
        this.killBolt(b);
        continue;
      }
      p.addScaledVector(b.dir, step);
      b.travelled += step;
      // player = vertical capsule hanging from the eye
      const dx = p.x - eye.x;
      const dz = p.z - eye.z;
      if (dx * dx + dz * dz < PLAYER_RADIUS * PLAYER_RADIUS && p.y < eye.y + 0.1 && p.y > eye.y - PLAYER_BODY) {
        this.killBolt(b);
        this.onPlayerHit?.(b.damage);
        continue;
      }
      if (p.y <= 0 || b.travelled > BOLT_RANGE) {
        this.tracer.burst(p, null, COLORS.magenta, 4);
        this.killBolt(b);
      }
    }
  }

  // ---------- energy drops ----------
  private spawnDrop(at: THREE.Vector3): void {
    const d = this.drops.find((x) => !x.active);
    if (!d) return;
    d.active = true;
    d.life = 12;
    d.mesh.position.set(at.x, Math.max(0.35, at.y - 0.6), at.z);
    d.mesh.visible = true;
  }

  private updateDrops(dt: number, eye: THREE.Vector3, active: boolean): void {
    for (const d of this.drops) {
      if (!d.active) continue;
      d.life -= dt;
      d.mesh.rotation.y += dt * 2.5;
      d.mesh.position.y = 0.45 + Math.sin(d.life * 3) * 0.06;
      const dx = d.mesh.position.x - eye.x;
      const dz = d.mesh.position.z - eye.z;
      if (active && dx * dx + dz * dz < DROP_COLLECT * DROP_COLLECT) {
        d.active = false;
        d.mesh.visible = false;
        this.onPickup?.();
      } else if (d.life <= 0) {
        d.active = false;
        d.mesh.visible = false;
      }
    }
  }
}
