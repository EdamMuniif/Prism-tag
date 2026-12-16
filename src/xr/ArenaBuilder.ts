import * as THREE from 'three';
import { COLORS } from '../core/GameConfig';
import type { EventBus } from '../core/EventBus';
import { makeObstacle, type TracerSystem } from '../weapons/TracerSystem';
import { estimateFloorPoint, type OriginAnchor } from './OriginAnchor';

/** Plain data, Arena Local. This is exactly what Phase 3 will send as BARRIER_SYNC. */
export interface WallData {
  x: number;
  z: number;
  yaw: number;
  w: number;
  h: number;
}

export const MAX_WALLS = 3;
export const WALL_W = 1.6;
export const WALL_H = 1.9; // must exceed drone hover height (1.2-1.8 m) and eye height, or cover does nothing
const MAX_PLACE_DIST = 6;

/** Chamfered-rectangle outline (cyber panel) in the XY plane, bottom edge on y = 0. */
function panelShape(w: number, h: number, c: number): THREE.Shape {
  const hw = w / 2;
  const s = new THREE.Shape();
  s.moveTo(-hw + c, 0);
  s.lineTo(hw - c, 0);
  s.lineTo(hw, c);
  s.lineTo(hw, h - c);
  s.lineTo(hw - c, h);
  s.lineTo(-hw + c, h);
  s.lineTo(-hw, h - c);
  s.lineTo(-hw, c);
  s.closePath();
  return s;
}

/**
 * Hard-Light Cover Walls placed during ARENA_SETUP. Walls live in Arena Local space and feed
 * `tracer.obstacles`, so bolts (player and drone) collide with exactly what is drawn.
 */
export class ArenaBuilder {
  readonly walls: WallData[] = [];
  private meshes: THREE.Group[] = [];
  private obstacleRefs: ReturnType<typeof makeObstacle>[] = [];
  private ghost: THREE.Group;
  private reticle: THREE.Mesh;
  private shape = panelShape(WALL_W, WALL_H, 0.14);
  private fillGeo: THREE.ShapeGeometry;
  private edgeGeo: THREE.BufferGeometry;
  private active = false;
  private aim = { x: 0, z: -2, yaw: 0, ok: false };
  private tmpW = new THREE.Vector3();
  private tmpL = new THREE.Vector3();
  private tmpC = new THREE.Vector3();

  constructor(
    private arenaRoot: THREE.Object3D,
    private tracer: TracerSystem,
    private origin: OriginAnchor,
    private bus: EventBus,
  ) {
    this.fillGeo = new THREE.ShapeGeometry(this.shape);
    this.edgeGeo = new THREE.BufferGeometry().setFromPoints(this.shape.getPoints());
    this.ghost = this.buildWall(0.1, COLORS.lime);
    this.ghost.visible = false;
    arenaRoot.add(this.ghost);

    const rg = new THREE.RingGeometry(0.16, 0.2, 24);
    rg.rotateX(-Math.PI / 2);
    this.reticle = new THREE.Mesh(
      rg,
      new THREE.MeshBasicMaterial({
        color: COLORS.lime,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    this.reticle.visible = false;
    arenaRoot.add(this.reticle);
  }

  private buildWall(opacity: number, color: number): THREE.Group {
    const g = new THREE.Group();
    const fill = new THREE.Mesh(
      this.fillGeo,
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    const edge = new THREE.LineLoop(this.edgeGeo, new THREE.LineBasicMaterial({ color, transparent: true, opacity: Math.min(1, opacity * 6 + 0.2) }));
    // glowing floor strip so the wall reads as "standing" on the floor
    const strip = new THREE.Mesh(
      new THREE.PlaneGeometry(WALL_W, 0.05),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.8, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }),
    );
    strip.position.y = 0.02;
    g.add(fill, edge, strip);
    return g;
  }

  setActive(on: boolean): void {
    this.active = on;
    this.ghost.visible = on;
    this.reticle.visible = on;
  }

  get count(): number {
    return this.walls.length;
  }

  /** Aim at the floor under the crosshair; the wall will face the player. */
  updateReticle(camera: THREE.Camera, hitWorld: THREE.Vector3 | null, floorY: number): void {
    if (!this.active) return;
    const w = hitWorld ?? estimateFloorPoint(camera, floorY, this.tmpW, 1.2, MAX_PLACE_DIST, 2.5);
    this.origin.toArenaLocal(w, this.tmpL);
    camera.getWorldPosition(this.tmpC);
    this.origin.toArenaLocal(this.tmpC, this.tmpC);
    const dx = this.tmpC.x - this.tmpL.x;
    const dz = this.tmpC.z - this.tmpL.z;
    this.aim.x = this.tmpL.x;
    this.aim.z = this.tmpL.z;
    this.aim.yaw = Math.atan2(dx, dz); // wall normal (+Z) faces the player
    this.aim.ok = Math.hypot(this.tmpL.x - this.tmpC.x, this.tmpL.z - this.tmpC.z) <= MAX_PLACE_DIST;
    this.ghost.position.set(this.aim.x, 0, this.aim.z);
    this.ghost.rotation.y = this.aim.yaw;
    this.reticle.position.set(this.aim.x, 0.01, this.aim.z);
    (this.reticle.material as THREE.MeshBasicMaterial).color.setHex(this.aim.ok && this.walls.length < MAX_WALLS ? COLORS.lime : COLORS.magenta);
  }

  /** Place at the current reticle. Returns false when refused (limit / out of range). */
  place(): boolean {
    if (!this.active || !this.aim.ok || this.walls.length >= MAX_WALLS) return false;
    this.add({ x: this.aim.x, z: this.aim.z, yaw: this.aim.yaw, w: WALL_W, h: WALL_H });
    return true;
  }

  /** Add from data (also used by ?testwall=1 and, in Phase 3, by BARRIER_SYNC). */
  add(d: WallData): void {
    if (this.walls.length >= MAX_WALLS) return;
    const g = this.buildWall(0.16, COLORS.cyan);
    g.position.set(d.x, 0, d.z);
    g.rotation.y = d.yaw;
    this.arenaRoot.add(g);
    const ob = makeObstacle(new THREE.Vector3(d.x, d.h / 2, d.z), d.yaw, d.w, d.h);
    this.tracer.obstacles.push(ob);
    this.walls.push(d);
    this.meshes.push(g);
    this.obstacleRefs.push(ob);
    this.bus.emit('arena:count', { n: this.walls.length, max: MAX_WALLS });
  }

  undo(): void {
    const g = this.meshes.pop();
    const ob = this.obstacleRefs.pop();
    this.walls.pop();
    if (g) this.arenaRoot.remove(g);
    if (ob) {
      const i = this.tracer.obstacles.indexOf(ob);
      if (i >= 0) this.tracer.obstacles.splice(i, 1);
    }
    this.bus.emit('arena:count', { n: this.walls.length, max: MAX_WALLS });
  }

  clear(): void {
    while (this.walls.length) this.undo();
  }
}
