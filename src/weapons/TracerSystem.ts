import * as THREE from 'three';
import { BOLT_POOL_SIZE, MAX_RANGE, SPARK_POOL_SIZE } from '../core/GameConfig';
import type { WeaponSpec } from './WeaponCatalog';
import { ParticlePool } from './ParticlePool';

/** Oriented rectangle in Arena Local space. Used for Hard-Light Cover Walls (Phase 2). */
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

interface Bolt {
  mesh: THREE.Mesh;
  active: boolean;
  dir: THREE.Vector3;
  speed: number;
  travelled: number;
  bounces: number;
  maxBounces: number;
}

/**
 * Pooled plasma bolts. Every bolt lives under `arenaRoot`, so positions are Arena Local
 * by construction (rule 2). Bolts test virtual cover before anything else (rule 3).
 */
export class TracerSystem {
  readonly obstacles: Obstacle[] = [];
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

  constructor(private arenaRoot: THREE.Object3D) {
    // unit-length cylinder along +Z, scaled per weapon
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

  /** originWorld / dirWorld in world space; converted into Arena Local here. */
  fire(spec: WeaponSpec, originWorld: THREE.Vector3, dirWorld: THREE.Vector3): void {
    const b = this.bolts.find((x) => !x.active);
    if (!b) return;
    this.arenaRoot.updateWorldMatrix(true, false);
    const local = this.arenaRoot.worldToLocal(this.tmpA.copy(originWorld));
    this.arenaRoot.getWorldQuaternion(this.tmpQ).invert();
    const dirLocal = this.tmpB.copy(dirWorld).applyQuaternion(this.tmpQ).normalize();
    b.active = true;
    b.dir.copy(dirLocal);
    b.speed = spec.speed;
    b.travelled = 0;
    b.bounces = 0;
    b.maxBounces = spec.maxBounces;
    b.mesh.material = this.matFor(spec);
    b.mesh.scale.set(spec.boltRadius, spec.boltRadius, spec.boltLength);
    b.mesh.position.copy(local);
    b.mesh.quaternion.setFromUnitVectors(this.zAxis, b.dir);
    b.mesh.visible = true;
  }

  private spark(pos: THREE.Vector3, normal: THREE.Vector3 | null, color: number, n: number): void {
    this.sparks.emit(pos, normal, n, this.tmpCol.set(color), 3.2, 0.45, 0.8);
  }

  update(dt: number): void {
    for (const b of this.bolts) {
      if (!b.active) continue;
      const step = b.speed * dt;
      const p0 = b.mesh.position;
      const p1 = this.tmpA.copy(p0).addScaledVector(b.dir, step);

      // 1) virtual cover first
      let bestT = Infinity;
      let hit: Obstacle | null = null;
      for (const o of this.obstacles) {
        const denom = b.dir.dot(o.normal);
        if (Math.abs(denom) < 1e-5) continue;
        const t = this.tmpB.copy(o.center).sub(p0).dot(o.normal) / denom;
        if (t < 0 || t > step || t >= bestT) continue;
        const h = this.tmpC.copy(p0).addScaledVector(b.dir, t).sub(o.center);
        if (Math.abs(h.dot(o.right)) <= o.halfW && Math.abs(h.dot(o.up)) <= o.halfH) {
          bestT = t;
          hit = o;
        }
      }

      const color = (b.mesh.material as THREE.MeshBasicMaterial).color.getHex();
      if (hit) {
        const hp = this.tmpC.copy(p0).addScaledVector(b.dir, bestT);
        const n = this.tmpB.copy(hit.normal);
        if (b.dir.dot(n) > 0) n.negate();
        if (b.bounces < b.maxBounces) {
          b.dir.addScaledVector(n, -2 * b.dir.dot(n)).normalize();
          p0.copy(hp).addScaledVector(n, 0.02);
          b.bounces++;
          b.mesh.quaternion.setFromUnitVectors(this.zAxis, b.dir);
          this.spark(hp, n, color, 14);
          this.onRicochet?.();
        } else {
          this.spark(hp, n, color, 18);
          this.kill(b);
          this.onImpact?.();
        }
        continue;
      }

      // 2) floor (arena local y = 0): impact only
      if (p0.y > 0 && p1.y <= 0 && b.dir.y < 0) {
        const t = p0.y / -b.dir.y;
        const hp = this.tmpC.copy(p0).addScaledVector(b.dir, t);
        this.spark(hp, this.tmpB.set(0, 1, 0), color, 12);
        this.kill(b);
        this.onImpact?.();
        continue;
      }

      // 3) advance / range limit
      p0.copy(p1);
      b.travelled += step;
      if (b.travelled >= MAX_RANGE) this.kill(b);
    }
    this.sparks.update(dt);
  }

  onRicochet?: () => void;
  onImpact?: () => void;

  clear(): void {
    for (const b of this.bolts) this.kill(b);
  }

  private kill(b: Bolt): void {
    b.active = false;
    b.mesh.visible = false;
  }
}
