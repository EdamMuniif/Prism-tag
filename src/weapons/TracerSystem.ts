import * as THREE from 'three';
import { BOLT_POOL_SIZE, MAX_RANGE, SPARK_POOL_SIZE } from '../core/GameConfig';
import type { WeaponSpec } from './WeaponCatalog';
import { ParticlePool } from './ParticlePool';

/** Oriented rectangle in Arena Local space. Used for Hard-Light Cover Walls. */
export interface Obstacle {
  center: THREE.Vector3;
  normal: THREE.Vector3;
  right: THREE.Vector3;
  up: THREE.Vector3;
  halfW: number;
  halfH: number;
}

export function makeObstacle(center: THREE.Vector3, yaw: number, w: number, h: number): Obstacle {
  const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
  return {
    center: center.clone(),
    normal: new THREE.Vector3(0, 0, 1).applyQuaternion(q),
    right: new THREE.Vector3(1, 0, 0).applyQuaternion(q),
    up: new THREE.Vector3(0, 1, 0),
    halfW: w / 2,
    halfH: h / 2,
  };
}

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();

/** Nearest cover hit along p0 + dir*t, t in [0, maxT]. Swept (segment) test, so fast bolts cannot tunnel. */
export function raycastObstacles(
  obstacles: readonly Obstacle[],
  p0: THREE.Vector3,
  dir: THREE.Vector3,
  maxT: number,
): { t: number; obstacle: Obstacle } | null {
  let bestT = Infinity;
  let hit: Obstacle | null = null;
  for (const o of obstacles) {
    const denom = dir.dot(o.normal);
    if (Math.abs(denom) < 1e-5) continue;
    const t = _a.copy(o.center).sub(p0).dot(o.normal) / denom;
    if (t < 0 || t > maxT || t >= bestT) continue;
    const h = _b.copy(p0).addScaledVector(dir, t).sub(o.center);
    if (Math.abs(h.dot(o.right)) <= o.halfW && Math.abs(h.dot(o.up)) <= o.halfH) {
      bestT = t;
      hit = o;
    }
  }
  return hit ? { t: bestT, obstacle: hit } : null;
}

/** Segment vs sphere. Returns entry t in [0, maxT] or -1. */
export function raySphere(
  p0: THREE.Vector3,
  dir: THREE.Vector3,
  maxT: number,
  c: THREE.Vector3,
  r: number,
): number {
  const m = _a.copy(p0).sub(c);
  const b = m.dot(dir);
  const cc = m.dot(m) - r * r;
  if (cc > 0 && b > 0) return -1;
  const disc = b * b - cc;
  if (disc < 0) return -1;
  const t = Math.max(0, -b - Math.sqrt(disc));
  return t <= maxT ? t : -1;
}

/** Something player bolts can damage (drones now, remote players in Phase 3). Arena Local space. */
export interface HitTarget {
  center: THREE.Vector3;
  radius: number;
  alive: () => boolean;
  onHit: (damage: number, point: THREE.Vector3) => void;
}

interface Bolt {
  mesh: THREE.Mesh;
  active: boolean;
  dir: THREE.Vector3;
  speed: number;
  travelled: number;
  bounces: number;
  maxBounces: number;
  damage: number;
  remote: boolean; // a teammate's/opponent's bolt: visuals + cover only, hits are decided on the shooter's device
}

/**
 * Pooled plasma bolts. Every bolt lives under `arenaRoot`, so positions are Arena Local
 * by construction (rule 2). Cover is tested before targets/floor (rule 3).
 */
export class TracerSystem {
  readonly obstacles: Obstacle[] = [];
  readonly targets: HitTarget[] = [];
  /** EQUAL STATS: when set, every player bolt deals this damage regardless of weapon. */
  damageOverride: number | null = null;
  private bolts: Bolt[] = [];
  private sparks: ParticlePool;
  private mats = new Map<string, THREE.MeshBasicMaterial>();
  private geo: THREE.CylinderGeometry;
  private tmpA = new THREE.Vector3();
  private tmpB = new THREE.Vector3();
  private tmpC = new THREE.Vector3();
  private tmpCol = new THREE.Color();
  private zAxis = new THREE.Vector3(0, 0, 1);
  private tmpQ = new THREE.Quaternion();

  onRicochet?: () => void;
  onImpact?: () => void;
  onTargetHit?: () => void;

  constructor(private arenaRoot: THREE.Object3D) {
    this.geo = new THREE.CylinderGeometry(1, 1, 1, 6, 1, true);
    this.geo.rotateX(Math.PI / 2);
    for (let i = 0; i < BOLT_POOL_SIZE; i++) {
      const mesh = new THREE.Mesh(this.geo);
      mesh.visible = false;
      mesh.frustumCulled = false;
      arenaRoot.add(mesh);
      this.bolts.push({
        mesh,
        active: false,
        dir: new THREE.Vector3(),
        speed: 0,
        travelled: 0,
        bounces: 0,
        maxBounces: 0,
        damage: 0,
        remote: false,
      });
    }
    this.sparks = new ParticlePool(SPARK_POOL_SIZE, 0.05, 2.5);
    arenaRoot.add(this.sparks.points);
  }

  private matFor(spec: WeaponSpec): THREE.MeshBasicMaterial {
    let m = this.mats.get(spec.id);
    if (!m) {
      m = new THREE.MeshBasicMaterial({
        color: new THREE.Color(spec.color).lerp(new THREE.Color(0xffffff), 0.45),
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      this.mats.set(spec.id, m);
    }
    return m;
  }

  /** originWorld / dirWorld in world space; converted into Arena Local here. Returns the local copies (for networking). */
  fire(spec: WeaponSpec, originWorld: THREE.Vector3, dirWorld: THREE.Vector3): { origin: THREE.Vector3; dir: THREE.Vector3 } | null {
    this.arenaRoot.updateWorldMatrix(true, false);
    const origin = this.arenaRoot.worldToLocal(originWorld.clone());
    this.arenaRoot.getWorldQuaternion(this.tmpQ).invert();
    const dir = dirWorld.clone().applyQuaternion(this.tmpQ).normalize();
    return this.fireLocal(spec, origin, dir, false) ? { origin, dir } : null;
  }

  /** Already in Arena Local space. `remote` bolts never damage anything on this device. */
  fireLocal(spec: WeaponSpec, origin: THREE.Vector3, dir: THREE.Vector3, remote: boolean): boolean {
    const b = this.bolts.find((x) => !x.active);
    if (!b) return false;
    b.active = true;
    b.remote = remote;
    b.dir.copy(dir);
    b.speed = spec.speed;
    b.travelled = 0;
    b.bounces = 0;
    b.maxBounces = spec.maxBounces;
    b.damage = this.damageOverride ?? spec.damage;
    b.mesh.material = this.matFor(spec);
    b.mesh.scale.set(spec.boltRadius, spec.boltRadius, spec.boltLength);
    b.mesh.position.copy(origin);
    b.mesh.quaternion.setFromUnitVectors(this.zAxis, b.dir);
    b.mesh.visible = true;
    return true;
  }

  /** Spark burst at an Arena Local position (used for drone deaths, impacts). */
  burst(pos: THREE.Vector3, normal: THREE.Vector3 | null, color: number, n: number): void {
    this.sparks.emit(pos, normal, n, this.tmpCol.set(color), 3.2, 0.45, 0.8);
  }

  update(dt: number): void {
    for (const b of this.bolts) {
      if (!b.active) continue;
      const step = b.speed * dt;
      const p0 = b.mesh.position;
      const color = (b.mesh.material as THREE.MeshBasicMaterial).color.getHex();

      // 1) nearest cover
      const wall = raycastObstacles(this.obstacles, p0, b.dir, step);
      const wallT = wall ? wall.t : Infinity;

      // 2) nearest target; it only counts if it is nearer than cover
      let tgtT = Infinity;
      let tgt: HitTarget | null = null;
      for (const t of b.remote ? [] : this.targets) {
        if (!t.alive()) continue;
        const d = raySphere(p0, b.dir, Math.min(step, wallT), t.center, t.radius);
        if (d >= 0 && d < tgtT) {
          tgtT = d;
          tgt = t;
        }
      }
      if (tgt) {
        const hp = this.tmpC.copy(p0).addScaledVector(b.dir, tgtT);
        this.burst(hp, null, color, 10);
        this.kill(b);
        tgt.onHit(b.damage, hp);
        this.onTargetHit?.();
        continue;
      }

      if (wall) {
        const o = wall.obstacle;
        const hp = this.tmpC.copy(p0).addScaledVector(b.dir, wall.t);
        const n = this.tmpB.copy(o.normal);
        if (b.dir.dot(n) > 0) n.negate();
        if (b.bounces < b.maxBounces) {
          b.dir.addScaledVector(n, -2 * b.dir.dot(n)).normalize();
          p0.copy(hp).addScaledVector(n, 0.02);
          b.bounces++;
          b.mesh.quaternion.setFromUnitVectors(this.zAxis, b.dir);
          this.burst(hp, n, color, 14);
          this.onRicochet?.();
        } else {
          this.burst(hp, n, color, 18);
          this.kill(b);
          this.onImpact?.();
        }
        continue;
      }

      // 3) floor (arena local y = 0): impact only
      const p1 = this.tmpA.copy(p0).addScaledVector(b.dir, step);
      if (p0.y > 0 && p1.y <= 0 && b.dir.y < 0) {
        const t = p0.y / -b.dir.y;
        const hp = this.tmpC.copy(p0).addScaledVector(b.dir, t);
        this.burst(hp, this.tmpB.set(0, 1, 0), color, 12);
        this.kill(b);
        this.onImpact?.();
        continue;
      }

      // 4) advance / range limit
      p0.copy(p1);
      b.travelled += step;
      if (b.travelled >= MAX_RANGE) this.kill(b);
    }
    this.sparks.update(dt);
  }

  clear(): void {
    for (const b of this.bolts) this.kill(b);
  }

  private kill(b: Bolt): void {
    b.active = false;
    b.mesh.visible = false;
  }
}
