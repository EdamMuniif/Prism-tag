import * as THREE from 'three';
import { COLORS, HEAT_MAX } from '../core/GameConfig';
import { WEAPONS } from './WeaponCatalog';
import { ParticlePool } from './ParticlePool';

interface Fin {
  mesh: THREE.Mesh;
  side: 1 | -1;
  stagger: number;
}

interface Model {
  group: THREE.Group;
  fins: Fin[];
  core: THREE.MeshBasicMaterial;
  ventGlow: THREE.MeshBasicMaterial;
  muzzle: THREE.Object3D;
  rings?: THREE.Mesh[];
  /** heat gauge segments on the top rail, lit from the rear forward as heat rises */
  segs: THREE.MeshBasicMaterial[];
  streakMat: THREE.MeshBasicMaterial;
}

const VM_DEPTH = 0.5; // metres in front of the camera

/** Procedural hard-light blasters, parented to the camera. All geometry is tiny (<1k tris). */
export class BlasterViewmodel {
  readonly root = new THREE.Group();
  private models: Model[] = [];
  private current = 0;
  private ads = 0;
  private adsTarget = 0;
  private recoil = 0;
  private swapT = 1;
  private flashT = 0;
  private flash: THREE.Mesh;
  private flashMat: THREE.MeshBasicMaterial;
  private puff: ParticlePool;
  private time = 0;
  private tmpV = new THREE.Vector3();
  private streakCanvas = document.createElement('canvas');
  private streakCtx = this.streakCanvas.getContext('2d');
  private streakTex = new THREE.CanvasTexture(this.streakCanvas);
  private streakShown = -1;
  /** equipped Prism Colorway (null = each blaster's native colour) */
  colorway: number | null = null;
  private tmpCol = new THREE.Color();
  private hip = new THREE.Vector3();
  private adsPos = new THREE.Vector3();

  constructor(private camera: THREE.PerspectiveCamera) {
    this.streakCanvas.width = 128;
    this.streakCanvas.height = 64;
    this.setStreak(0);
    this.models.push(this.buildPulse7(), this.buildPrismX(), this.buildVoltArc(), this.buildRail9());
    for (const m of this.models) {
      m.group.visible = false;
      this.root.add(m.group);
    }
    this.models[0].group.visible = true;

    this.flashMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.flash = new THREE.Mesh(new THREE.IcosahedronGeometry(0.035, 0), this.flashMat);
    this.root.add(this.flash);

    this.puff = new ParticlePool(48, 0.018, -0.4);
    this.root.add(this.puff.points);

    camera.add(this.root);
  }

  // ---------- model construction ----------
  private ceramic(color = 0x1a2436): THREE.MeshStandardMaterial {
    return new THREE.MeshStandardMaterial({ color, metalness: 0.55, roughness: 0.35 });
  }

  private buildCommon(
    accent: number,
    bodyLen: number,
    finCount: number,
  ): Pick<Model, 'group' | 'fins' | 'core' | 'ventGlow' | 'segs' | 'streakMat'> {
    const group = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.08, bodyLen), this.ceramic());
    group.add(body);
    const trim = new THREE.Mesh(
      new THREE.BoxGeometry(0.064, 0.012, bodyLen * 0.9),
      new THREE.MeshStandardMaterial({ color: 0x2c3c58, metalness: 0.8, roughness: 0.25 }),
    );
    trim.position.y = -0.03;
    group.add(trim);

    // grip
    const grip = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.1, 0.05), this.ceramic(0x121a29));
    grip.position.set(0, -0.085, bodyLen * 0.28);
    grip.rotation.x = -0.25;
    group.add(grip);

    // emissive core visible through a side window (both sides)
    const core = new THREE.MeshBasicMaterial({ color: accent });
    for (const s of [-1, 1]) {
      const win = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.03, bodyLen * 0.45), core);
      win.position.set(s * 0.031, 0.005, -bodyLen * 0.05);
      group.add(win);
    }

    // heat-vent glow strip under the fins
    const ventGlow = new THREE.MeshBasicMaterial({
      color: COLORS.hot,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const strip = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.004, bodyLen * 0.7), ventGlow);
    strip.position.set(0, 0.042, 0);
    group.add(strip);

    // mechanical cooling fins: pivot at base so they flare open outwards
    const fins: Fin[] = [];
    const finGeo = new THREE.BoxGeometry(0.006, 0.05, 0.024);
    finGeo.translate(0, 0.025, 0);
    const finMat = new THREE.MeshStandardMaterial({ color: 0x3a4d70, metalness: 0.85, roughness: 0.25 });
    const span = bodyLen * 0.62;
    for (let i = 0; i < finCount; i++) {
      const z = -span / 2 + (span * i) / Math.max(1, finCount - 1);
      for (const side of [-1, 1] as const) {
        const m = new THREE.Mesh(finGeo, finMat);
        m.position.set(side * 0.018, 0.04, z);
        group.add(m);
        fins.push({ mesh: m, side, stagger: i / finCount });
      }
    }

    // ---- diegetic telemetry on the top rail: 10-segment heat gauge + tag-streak readout (no HUD clutter) ----
    const segs: THREE.MeshBasicMaterial[] = [];
    const segGeo = new THREE.BoxGeometry(0.01, 0.005, 0.014);
    const span2 = bodyLen * 0.7;
    for (let i = 0; i < 10; i++) {
      const m = new THREE.MeshBasicMaterial({ color: 0x223044 });
      const seg = new THREE.Mesh(segGeo, m);
      seg.position.set(0, 0.0435, bodyLen * 0.35 - (span2 * i) / 9);
      group.add(seg);
      segs.push(m);
    }
    const streakMat = new THREE.MeshBasicMaterial({ map: this.streakTex, transparent: true, depthWrite: false });
    const plate = new THREE.Mesh(new THREE.PlaneGeometry(0.05, 0.025), streakMat);
    plate.position.set(0, 0.056, bodyLen * 0.38);
    plate.rotation.x = -1.05;
    group.add(plate);
    return { group, fins, core, ventGlow, segs, streakMat };
  }

  private buildPulse7(): Model {
    const len = 0.34;
    const base = this.buildCommon(COLORS.cyan, len, 4);
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.017, 0.2, 8), this.ceramic(0x0e1522));
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0.005, -len / 2 - 0.09);
    base.group.add(barrel);
    for (let i = 0; i < 3; i++) {
      const pip = new THREE.Mesh(new THREE.BoxGeometry(0.01, 0.01, 0.02), base.core);
      pip.position.set(0, 0.04 + 0.0, -len / 2 + 0.04 + i * 0.04);
      base.group.add(pip);
    }
    const muzzle = new THREE.Object3D();
    muzzle.position.set(0, 0.005, -len / 2 - 0.2);
    base.group.add(muzzle);
    return { ...base, muzzle };
  }

  private buildPrismX(): Model {
    const len = 0.3;
    const base = this.buildCommon(COLORS.magenta, len, 3);
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.018, 0.18, 3), this.ceramic(0x0e1522));
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0.005, -len / 2 - 0.08);
    base.group.add(barrel);
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.036, 0.004, 6, 18),
      new THREE.MeshBasicMaterial({ color: COLORS.magenta }),
    );
    ring.position.set(0, 0.005, -len / 2 - 0.13);
    base.group.add(ring);
    const muzzle = new THREE.Object3D();
    muzzle.position.set(0, 0.005, -len / 2 - 0.18);
    base.group.add(muzzle);
    return { ...base, muzzle, rings: [ring] };
  }

  private buildVoltArc(): Model {
    const len = 0.26;
    const base = this.buildCommon(COLORS.lime, len, 3);
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.03, 0.12, 8), this.ceramic(0x0e1522));
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0.005, -len / 2 - 0.05);
    base.group.add(barrel);
    const rings: THREE.Mesh[] = [];
    for (let i = 0; i < 3; i++) {
      const r = new THREE.Mesh(new THREE.TorusGeometry(0.038, 0.006, 5, 14), new THREE.MeshBasicMaterial({ color: COLORS.lime }));
      r.position.set(0, 0.005, -len / 2 - 0.02 - i * 0.05);
      base.group.add(r);
      rings.push(r);
    }
    const muzzle = new THREE.Object3D();
    muzzle.position.set(0, 0.005, -len / 2 - 0.2);
    base.group.add(muzzle);
    return { ...base, muzzle, rings };
  }

  private buildRail9(): Model {
    const len = 0.36;
    const col = 0xb070ff;
    const base = this.buildCommon(col, len, 3);
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.014, 0.44, 8), this.ceramic(0x0e1522));
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0.012, -len / 2 - 0.2);
    base.group.add(barrel);
    // holographic zoom sight on top
    const scope = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.16, 10), this.ceramic(0x1c2740));
    scope.rotation.x = Math.PI / 2;
    scope.position.set(0, 0.075, -0.02);
    const lens = new THREE.Mesh(new THREE.CircleGeometry(0.019, 12), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.7, blending: THREE.AdditiveBlending }));
    lens.position.set(0, 0.075, -0.1);
    lens.rotation.y = Math.PI;
    base.group.add(scope, lens);
    const rings: THREE.Mesh[] = [];
    for (const z of [-0.2, -0.32]) {
      const r = new THREE.Mesh(new THREE.TorusGeometry(0.03, 0.005, 5, 14), new THREE.MeshBasicMaterial({ color: col }));
      r.position.set(0, 0.012, z - len / 2 + 0.1);
      base.group.add(r);
      rings.push(r);
    }
    const muzzle = new THREE.Object3D();
    muzzle.position.set(0, 0.012, -len / 2 - 0.42);
    base.group.add(muzzle);
    return { ...base, muzzle, rings };
  }

  // ---------- control ----------
  /** Tag streak readout drawn onto the rail plate. */
  setStreak(n: number): void {
    if (n === this.streakShown || !this.streakCtx) return;
    this.streakShown = n;
    const c = this.streakCtx;
    c.clearRect(0, 0, 128, 64);
    c.fillStyle = 'rgba(8,14,26,0.85)';
    c.fillRect(0, 0, 128, 64);
    c.strokeStyle = n > 0 ? '#B8FF00' : '#335066';
    c.lineWidth = 3;
    c.strokeRect(2, 2, 124, 60);
    c.fillStyle = n > 0 ? '#B8FF00' : '#6f8aa0';
    c.font = '700 40px sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(`x${n}`, 64, 34);
    this.streakTex.needsUpdate = true;
  }

  setAim(down: boolean): void {
    this.adsTarget = down ? 1 : 0;
  }

  get adsAmount(): number {
    return this.ads;
  }

  setWeapon(index: number): void {
    if (index === this.current) return;
    this.current = index;
    this.swapT = 0;
  }

  kick(strength: number): void {
    this.recoil = Math.min(1.6, this.recoil + strength);
    this.flashT = 1;
  }

  recenter(): void {
    this.recoil = 0;
    this.ads = this.adsTarget;
    this.root.rotation.set(0, 0, 0);
  }

  ventBurst(): void {
    const m = this.models[this.current];
    const out = this.tmpV;
    for (const f of m.fins) {
      out.copy(f.mesh.position);
      out.y += 0.05;
      m.group.localToWorld(out);
      this.root.worldToLocal(out);
      this.puff.emit(out, this.tmpV.set(f.side * 0.6, 1, 0), 2, this.tmpCol.set(COLORS.cyan), 0.5, 0.7, 0.5);
    }
  }

  muzzleWorld(out: THREE.Vector3): THREE.Vector3 {
    return this.models[this.current].muzzle.getWorldPosition(out);
  }

  // ---------- per-frame ----------
  update(dt: number, heat: number, venting: boolean, ventProgress: number, charge = 0): void {
    this.time += dt;
    const h = Math.min(1, heat / HEAT_MAX);
    const spec = WEAPONS[this.current];

    this.ads += (this.adsTarget - this.ads) * Math.min(1, dt * 14);
    this.recoil *= Math.exp(-dt * 13);
    if (this.swapT < 1) this.swapT = Math.min(1, this.swapT + dt / 0.22);

    for (let i = 0; i < this.models.length; i++) this.models[i].group.visible = i === this.current;
    const m = this.models[this.current];

    // fins flare with heat; fully open and shuddering during a vent
    const ventOpen = venting ? Math.sin(Math.min(1, ventProgress * 1.2) * Math.PI * 0.5) : 0;
    for (const f of m.fins) {
      const open = Math.max(h * 0.95, ventOpen * 1.2);
      const flutter = venting ? Math.sin(this.time * 55 + f.stagger * 9) * 0.05 : 0;
      f.mesh.rotation.z = -f.side * (0.1 + open + flutter);
    }

    // heat gauge: green -> amber -> red segments, lit as heat rises
    const lit = Math.round(h * m.segs.length);
    m.segs.forEach((mat, i) => {
      if (i < lit) mat.color.setHex(i < 5 ? COLORS.lime : i < 8 ? 0xffc83a : COLORS.magenta);
      else mat.color.setHex(0x223044);
    });
    // core color shifts weapon colour -> hot as heat rises
    m.core.color.setHex(this.colorway ?? spec.color).lerp(this.tmpCol.setHex(COLORS.hot), Math.min(1, h * 1.1));
    m.ventGlow.opacity = Math.min(0.9, h * 0.9 + ventOpen * 0.3);
    if (m.rings) {
      const spin = 2 + h * 8 + charge * 22;
      m.rings.forEach((r, i) => {
        r.rotation.z += dt * spin * (i % 2 ? -1 : 1);
        r.scale.setScalar(1 + this.recoil * 0.12 + charge * 0.25);
      });
    }

    // Frustum-relative placement so the blaster stays on screen on tall portrait phones too.
    const P = this.camera.projectionMatrix.elements;
    const halfW = P[0] > 0 ? VM_DEPTH / P[0] : 0.3;
    const halfH = P[5] > 0 ? VM_DEPTH / P[5] : 0.25;
    this.hip.set(halfW * 0.34, -halfH * 0.46, -VM_DEPTH);
    this.adsPos.set(0, -halfH * 0.3, -VM_DEPTH * 0.84);
    const scale = THREE.MathUtils.clamp(Math.min(halfW, halfH) / 0.33, 0.5, 1);
    this.root.scale.setScalar(scale);

    // pose: hip <-> ADS lerp, idle sway, recoil kick, swap dip
    const idleX = Math.sin(this.time * 1.3) * 0.0025 * (1 - this.ads * 0.7);
    const idleY = Math.sin(this.time * 2.1) * 0.002 * (1 - this.ads * 0.7);
    const dip = (1 - this.swapT) * 0.1;
    const k = this.recoil * spec.recoil;
    this.root.position.set(
      THREE.MathUtils.lerp(this.hip.x, this.adsPos.x, this.ads) + idleX,
      THREE.MathUtils.lerp(this.hip.y, this.adsPos.y, this.ads) + idleY - dip,
      THREE.MathUtils.lerp(this.hip.z, this.adsPos.z, this.ads) + k * 0.035,
    );
    this.root.rotation.set(k * 0.05 + dip * 1.2, THREE.MathUtils.lerp(0.06, 0, this.ads), 0);

    // muzzle flash
    this.flashT = Math.max(0, this.flashT - dt * 18);
    this.flashMat.opacity = this.flashT;
    this.flashMat.color.setHex(this.colorway ?? spec.color).lerp(this.tmpCol.set(0xffffff), 0.5);
    this.flash.scale.setScalar(0.6 + this.flashT * 1.2);
    this.root.worldToLocal(this.models[this.current].muzzle.getWorldPosition(this.flash.position));

    this.puff.update(dt);
  }
}
