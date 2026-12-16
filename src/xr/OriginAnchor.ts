import * as THREE from 'three';
import { COLORS } from '../core/GameConfig';

/**
 * Where the crosshair meets the floor plane (y = floorY), clamped to a sensible distance.
 * Looking level/up falls back to a point `fallbackDist` metres ahead. Used by calibration and wall placement.
 */
export function estimateFloorPoint(
  camera: THREE.Camera,
  floorY: number,
  out: THREE.Vector3,
  minDist = 0.9,
  maxDist = 4,
  fallbackDist = 1.8,
): THREE.Vector3 {
  const pos = new THREE.Vector3();
  const dir = new THREE.Vector3();
  camera.getWorldPosition(pos);
  camera.getWorldDirection(dir);
  if (dir.y < -0.12) {
    const t = (floorY - pos.y) / dir.y;
    const horiz = Math.hypot(dir.x, dir.z) * t;
    const k = THREE.MathUtils.clamp(horiz, minDist, maxDist) / Math.max(horiz, 1e-3);
    return out.set(pos.x + dir.x * t * k, floorY, pos.z + dir.z * t * k);
  }
  const hl = Math.hypot(dir.x, dir.z) || 1;
  return out.set(pos.x + (dir.x / hl) * fallbackDist, floorY, pos.z + (dir.z / hl) * fallbackDist);
}

/**
 * Shared physical room origin. `arenaRoot` is the parent of every networked/simulated object,
 * so anything inside it is automatically in Arena Local coordinates (rule 2).
 */
export class OriginAnchor {
  readonly arenaRoot = new THREE.Group();
  locked = false;
  private preview = new THREE.Group();
  private marker = new THREE.Group();
  private pulse: THREE.Mesh;
  private arrow: THREE.Mesh;
  private grid: THREE.GridHelper;
  private floorY = 0;
  private tmpDir = new THREE.Vector3();
  private tmpPos = new THREE.Vector3();
  private time = 0;
  /** true when the hex sits on a real WebXR hit-test floor hit */
  onRealFloor = false;

  constructor(scene: THREE.Scene) {
    scene.add(this.arenaRoot);
    scene.add(this.preview);

    const ringGeo = new THREE.RingGeometry(0.34, 0.4, 6);
    ringGeo.rotateX(-Math.PI / 2);
    const ring = new THREE.Mesh(ringGeo, this.glow(COLORS.cyan, 0.95));
    const fillGeo = new THREE.CircleGeometry(0.34, 6);
    fillGeo.rotateX(-Math.PI / 2);
    this.pulse = new THREE.Mesh(fillGeo, this.glow(COLORS.cyan, 0.22));
    const arrowGeo = new THREE.ConeGeometry(0.09, 0.22, 3);
    arrowGeo.rotateX(-Math.PI / 2); // tip points to -Z
    arrowGeo.translate(0, 0.01, -0.6);
    this.arrow = new THREE.Mesh(arrowGeo, this.glow(COLORS.lime, 0.9));
    this.preview.add(ring, this.pulse, this.arrow);

    // alignment aids: degree ticks around the hex (every 15 deg, long every 90) and a long ray along arena forward.
    // Line the ray up with a real wall/door edge on every phone and the arenas agree to within a few degrees.
    const tickPts: THREE.Vector3[] = [];
    for (let a = 0; a < 360; a += 15) {
      const r0 = 0.62;
      const r1 = a % 90 === 0 ? 0.86 : 0.72;
      const rad = (a * Math.PI) / 180;
      tickPts.push(new THREE.Vector3(Math.sin(rad) * r0, 0.005, -Math.cos(rad) * r0), new THREE.Vector3(Math.sin(rad) * r1, 0.005, -Math.cos(rad) * r1));
    }
    this.preview.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(tickPts), new THREE.LineBasicMaterial({ color: COLORS.cyan, transparent: true, opacity: 0.7, depthWrite: false, blending: THREE.AdditiveBlending })));
    const ray = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0.01, -0.9), new THREE.Vector3(0, 0.01, -8)]),
      new THREE.LineDashedMaterial({ color: COLORS.lime, dashSize: 0.25, gapSize: 0.15, transparent: true, opacity: 0.85, depthWrite: false }),
    );
    ray.computeLineDistances();
    this.preview.add(ray);

    this.grid = new THREE.GridHelper(4, 8, COLORS.cyan, COLORS.cyan);
    const gm = this.grid.material as THREE.Material;
    gm.transparent = true;
    gm.opacity = 0.18;
    gm.depthWrite = false;
    this.preview.add(this.grid);

    // persistent small marker once locked
    const mRingGeo = new THREE.RingGeometry(0.18, 0.21, 6);
    mRingGeo.rotateX(-Math.PI / 2);
    const mRing = new THREE.Mesh(mRingGeo, this.glow(COLORS.cyan, 0.6));
    const mArrowGeo = arrowGeo.clone().scale(0.5, 0.5, 0.5);
    const mArrow = new THREE.Mesh(mArrowGeo, this.glow(COLORS.lime, 0.5));
    this.marker.add(mRing, mArrow);
    this.marker.position.y = 0.005;
    this.marker.visible = false;
    this.arenaRoot.add(this.marker);
    this.preview.visible = false;
  }

  private glow(color: number, opacity: number): THREE.MeshBasicMaterial {
    return new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
  }

  setFloorY(y: number): void {
    this.floorY = y;
  }

  showPreview(show: boolean): void {
    this.preview.visible = show;
  }

  /** Position the hex under the crosshair: hit-test if given, else ray/plane estimate. */
  updatePreview(camera: THREE.Camera, hit: THREE.Vector3 | null, dt: number): void {
    this.time += dt;
    camera.getWorldPosition(this.tmpPos);
    camera.getWorldDirection(this.tmpDir);

    if (hit) {
      this.preview.position.copy(hit);
      this.onRealFloor = true;
    } else {
      this.onRealFloor = false;
      estimateFloorPoint(camera, this.floorY, this.preview.position);
    }

    // heading arrow follows the camera yaw, so it previews the forward axis that will be locked
    this.preview.rotation.y = this.cameraYaw();
    const s = 1 + Math.sin(this.time * 3) * 0.04;
    this.pulse.scale.set(s, 1, s);
    (this.pulse.material as THREE.MeshBasicMaterial).opacity = 0.18 + 0.1 * Math.sin(this.time * 3);
    this.arrow.visible = true;
  }

  /** current heading of the camera in degrees 0-359 (what lock() would store) */
  get headingDeg(): number {
    const d = (this.cameraYaw() * 180) / Math.PI;
    return Math.round(((d % 360) + 360) % 360);
  }

  /** yaw such that arena-local -Z points where the camera faces (horizontal projection) */
  private cameraYaw(): number {
    return Math.atan2(-this.tmpDir.x, -this.tmpDir.z);
  }

  lock(camera: THREE.Camera): { x: number; y: number; z: number; yaw: number } {
    camera.getWorldDirection(this.tmpDir);
    const yaw = this.cameraYaw();
    this.arenaRoot.position.copy(this.preview.position);
    this.arenaRoot.rotation.set(0, yaw, 0);
    this.arenaRoot.updateMatrixWorld(true);
    this.marker.visible = true;
    this.preview.visible = false;
    this.locked = true;
    const p = this.arenaRoot.position;
    return { x: p.x, y: p.y, z: p.z, yaw };
  }

  unlock(): void {
    this.locked = false;
    this.marker.visible = false;
    this.arenaRoot.position.set(0, 0, 0);
    this.arenaRoot.rotation.set(0, 0, 0);
    this.arenaRoot.updateMatrixWorld(true);
  }

  toArenaLocal(world: THREE.Vector3, out = new THREE.Vector3()): THREE.Vector3 {
    this.arenaRoot.updateWorldMatrix(true, false);
    return this.arenaRoot.worldToLocal(out.copy(world));
  }

  toWorld(local: THREE.Vector3, out = new THREE.Vector3()): THREE.Vector3 {
    this.arenaRoot.updateWorldMatrix(true, false);
    return this.arenaRoot.localToWorld(out.copy(local));
  }
}
