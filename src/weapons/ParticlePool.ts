import * as THREE from 'three';

/** Pooled additive point-sprite particles. Parent it to any Object3D (arena root or viewmodel). */
export class ParticlePool {
  readonly points: THREE.Points;
  private pos: Float32Array;
  private col: Float32Array;
  private vel: Float32Array;
  private life: Float32Array;
  private maxLife: Float32Array;
  private base: Float32Array;
  private cursor = 0;
  private geo: THREE.BufferGeometry;

  constructor(private size: number, pointSize: number, private gravity = 0) {
    this.pos = new Float32Array(size * 3);
    this.col = new Float32Array(size * 3);
    this.vel = new Float32Array(size * 3);
    this.life = new Float32Array(size);
    this.maxLife = new Float32Array(size).fill(1);
    this.base = new Float32Array(size * 3);
    this.pos.fill(9999);
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.geo.setAttribute('color', new THREE.BufferAttribute(this.col, 3));
    const mat = new THREE.PointsMaterial({
      size: pointSize,
      vertexColors: true,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      sizeAttenuation: true,
    });
    this.points = new THREE.Points(this.geo, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
  }

  emit(
    origin: THREE.Vector3,
    dir: THREE.Vector3 | null,
    count: number,
    color: THREE.Color,
    speed: number,
    life: number,
    spread = 1,
  ): void {
    for (let n = 0; n < count; n++) {
      const i = this.cursor;
      this.cursor = (this.cursor + 1) % this.size;
      const rx = (Math.random() - 0.5) * 2 * spread;
      const ry = (Math.random() - 0.5) * 2 * spread;
      const rz = (Math.random() - 0.5) * 2 * spread;
      const dx = (dir ? dir.x : 0) + rx;
      const dy = (dir ? dir.y : 0) + ry;
      const dz = (dir ? dir.z : 0) + rz;
      const len = Math.hypot(dx, dy, dz) || 1;
      const sp = speed * (0.4 + Math.random() * 0.6);
      this.pos[i * 3] = origin.x;
      this.pos[i * 3 + 1] = origin.y;
      this.pos[i * 3 + 2] = origin.z;
      this.vel[i * 3] = (dx / len) * sp;
      this.vel[i * 3 + 1] = (dy / len) * sp;
      this.vel[i * 3 + 2] = (dz / len) * sp;
      this.base[i * 3] = color.r;
      this.base[i * 3 + 1] = color.g;
      this.base[i * 3 + 2] = color.b;
      this.life[i] = life * (0.6 + Math.random() * 0.4);
      this.maxLife[i] = this.life[i];
    }
  }

  update(dt: number): void {
    for (let i = 0; i < this.size; i++) {
      if (this.life[i] <= 0) {
        if (this.pos[i * 3] !== 9999) {
          this.pos[i * 3] = 9999;
          this.col[i * 3] = this.col[i * 3 + 1] = this.col[i * 3 + 2] = 0;
        }
        continue;
      }
      this.life[i] -= dt;
      this.vel[i * 3 + 1] -= this.gravity * dt;
      this.pos[i * 3] += this.vel[i * 3] * dt;
      this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt;
      this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      const k = Math.max(0, this.life[i] / this.maxLife[i]);
      this.col[i * 3] = this.base[i * 3] * k;
      this.col[i * 3 + 1] = this.base[i * 3 + 1] * k;
      this.col[i * 3 + 2] = this.base[i * 3 + 2] * k;
    }
    (this.geo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (this.geo.getAttribute('color') as THREE.BufferAttribute).needsUpdate = true;
  }
}
