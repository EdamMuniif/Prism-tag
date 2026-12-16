import * as THREE from 'three';
import { COLORS } from '../core/GameConfig';
import { raycastObstacles, type Obstacle } from '../weapons/TracerSystem';

const GRAVITY = 9.8;
const FUSE_S = 1.6;
export const FLASH_RADIUS = 4.5;

/**
 * Prism Flash-Orb: a thrown arc grenade (Arena Local space). It bounces off nothing: it stops on cover or the floor
 * and detonates when the fuse ends. The detonation callback decides who is blinded.
 */
export class GadgetSystem {
  private mesh: THREE.Mesh;
  private vel = new THREE.Vector3();
  private t = 0;
  private active = false;
  private tmp = new THREE.Vector3();
  private dir = new THREE.Vector3();
  onDetonate?: (pos: THREE.Vector3) => void;

  constructor(
    arenaRoot: THREE.Object3D,
    private obstacles: readonly Obstacle[],
  ) {
    this.mesh = new THREE.Mesh(
      new THREE.IcosahedronGeometry(0.07, 0),
      new THREE.MeshBasicMaterial({ color: COLORS.magenta, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending }),
    );
    this.mesh.visible = false;
    arenaRoot.add(this.mesh);
  }

  get flying(): boolean {
    return this.active;
  }

  /** origin / forward in Arena Local space; thrown with a lob. */
  throwOrb(origin: THREE.Vector3, forward: THREE.Vector3): void {
    this.mesh.position.copy(origin);
    this.vel.copy(forward).multiplyScalar(7.5);
    this.vel.y += 3.2;
    this.t = 0;
    this.active = true;
    this.mesh.visible = true;
  }

  update(dt: number): void {
    if (!this.active) return;
    this.t += dt;
    this.vel.y -= GRAVITY * dt;
    const step = this.tmp.copy(this.vel).multiplyScalar(dt);
    const len = step.length();
    const p = this.mesh.position;
    if (len > 1e-5) {
      this.dir.copy(step).divideScalar(len);
      const hit = raycastObstacles(this.obstacles, p, this.dir, len);
      if (hit) {
        // stop against cover: drop straight down from the contact point
        p.addScaledVector(this.dir, Math.max(0, hit.t - 0.05));
        this.vel.set(0, this.vel.y, 0);
      } else {
        p.add(step);
      }
    }
    if (p.y <= 0.07) {
      p.y = 0.07;
      this.vel.set(0, 0, 0);
    }
    this.mesh.rotation.x += dt * 8;
    this.mesh.scale.setScalar(1 + 0.25 * Math.sin(this.t * 18));
    if (this.t >= FUSE_S) {
      this.active = false;
      this.mesh.visible = false;
      this.onDetonate?.(p.clone());
    }
  }

  clear(): void {
    this.active = false;
    this.mesh.visible = false;
  }
}
