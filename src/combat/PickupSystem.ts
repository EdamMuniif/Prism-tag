import * as THREE from 'three';
import { COLORS } from '../core/GameConfig';
import type { Obstacle } from '../weapons/TracerSystem';

export type PadType = 'cryo' | 'overshield' | 'overdrive';

export interface PadDef {
  type: PadType;
  label: string;
  color: number;
}

export const PADS: readonly PadDef[] = [
  { type: 'cryo', label: 'CRYO VENT', color: COLORS.cyan },
  { type: 'overshield', label: 'PRISM OVERSHIELD', color: COLORS.magenta },
  { type: 'overdrive', label: 'OVERDRIVE CORE', color: COLORS.lime },
];

const PAD_RADIUS = 2.2; // metres from the arena origin
const TRIGGER_DIST = 1.0; // walk this close to claim
const COOLDOWN_S = 25;
const WARMUP_S = 8; // pads charge up at match start so nobody claims one just by standing on it while calibrating

interface Pad {
  def: PadDef;
  group: THREE.Group;
  disc: THREE.Mesh;
  beam: THREE.Mesh;
  ring: THREE.Mesh;
  pos: THREE.Vector3;
  cooldown: number;
}

/**
 * Holographic floor Supply Pads in Arena Local space. Layout is deterministic from the wall list,
 * so every phone computes the same pad positions; only claims travel over the network.
 */
export class PickupSystem {
  private pads: Pad[] = [];
  private discGeo = new THREE.CircleGeometry(0.5, 20);
  private ringGeo = new THREE.TorusGeometry(0.5, 0.02, 4, 24);
  private beamGeo = new THREE.CylinderGeometry(0.4, 0.4, 1.4, 12, 1, true);
  private time = 0;
  onClaim?: (index: number, def: PadDef) => void;

  constructor(private arenaRoot: THREE.Object3D) {
    this.discGeo.rotateX(-Math.PI / 2);
    this.ringGeo.rotateX(Math.PI / 2);
    this.beamGeo.translate(0, 0.7, 0);
  }

  /** Place the pads around the origin, nudged away from cover walls. Call when a match starts. */
  build(walls: readonly Obstacle[]): void {
    this.clear();
    PADS.forEach((def, i) => {
      let ang = ((i * 120 + 60) * Math.PI) / 180;
      const pos = new THREE.Vector3();
      for (let k = 0; k < 14; k++) {
        pos.set(Math.sin(ang) * PAD_RADIUS, 0, -Math.cos(ang) * PAD_RADIUS);
        if (!walls.some((w) => Math.hypot(w.center.x - pos.x, w.center.z - pos.z) < 1.3)) break;
        ang += (25 * Math.PI) / 180;
      }
      const mat = (op: number, side: THREE.Side = THREE.FrontSide) =>
        new THREE.MeshBasicMaterial({ color: def.color, transparent: true, opacity: op, blending: THREE.AdditiveBlending, depthWrite: false, side });
      const group = new THREE.Group();
      const disc = new THREE.Mesh(this.discGeo, mat(0.28, THREE.DoubleSide));
      const ring = new THREE.Mesh(this.ringGeo, mat(0.9));
      const beam = new THREE.Mesh(this.beamGeo, mat(0.16, THREE.DoubleSide));
      ring.position.y = 0.02;
      disc.position.y = 0.01;
      group.add(disc, ring, beam);
      group.position.copy(pos);
      this.arenaRoot.add(group);
      this.pads.push({ def, group, disc, beam, ring, pos: pos.clone(), cooldown: WARMUP_S });
    });
  }

  clear(): void {
    for (const p of this.pads) this.arenaRoot.remove(p.group);
    this.pads = [];
  }

  get count(): number {
    return this.pads.length;
  }

  /** A pad claimed by someone else (network) starts its cooldown here too. */
  markClaimed(i: number): void {
    const p = this.pads[i];
    if (p) p.cooldown = COOLDOWN_S;
  }

  /** `eye` in Arena Local space. Only the floor distance matters, height is ignored. */
  update(dt: number, eye: THREE.Vector3, active: boolean): void {
    this.time += dt;
    this.pads.forEach((p, i) => {
      if (p.cooldown > 0) p.cooldown = Math.max(0, p.cooldown - dt);
      const ready = p.cooldown <= 0;
      const pulse = 0.5 + 0.5 * Math.sin(this.time * 3 + i);
      (p.disc.material as THREE.MeshBasicMaterial).opacity = ready ? 0.22 + 0.14 * pulse : 0.05;
      (p.beam.material as THREE.MeshBasicMaterial).opacity = ready ? 0.1 + 0.1 * pulse : 0;
      (p.ring.material as THREE.MeshBasicMaterial).opacity = ready ? 0.9 : 0.25;
      p.ring.rotation.z += dt * 0.8;
      p.beam.scale.y = ready ? 1 : 0.01;
      if (active && ready && Math.hypot(eye.x - p.pos.x, eye.z - p.pos.z) < TRIGGER_DIST) {
        p.cooldown = COOLDOWN_S;
        this.onClaim?.(i, p.def);
      }
    });
  }
}
