import * as THREE from 'three';
import { DESKTOP_EYE_HEIGHT } from '../core/GameConfig';
import type { EventBus } from '../core/EventBus';

export type FallbackMode = 'desktop' | 'ios';

/**
 * Non-XR controller. Provides a camera feed (webcam / rear camera, or a simulated dark arena)
 * plus look + move input:
 *   desktop: mouse-look (pointer lock), WASD, LMB fire, RMB aim, V vent, Q swap
 *   ios:     DeviceOrientation gyro look; fire/aim via HUD buttons
 */
export class DesktopFallback {
  yaw = 0;
  /** Cryo Vent pad speed boost (desktop only: in AR you walk at your own speed) */
  speedMult = 1;
  pitch = 0;
  readonly position = new THREE.Vector3(0, DESKTOP_EYE_HEIGHT, 0);
  cameraOk = false;
  /** average camera luminance is very low (rear camera covered / dark room) */
  lowLight = false;
  private lightCanvas = document.createElement('canvas');
  private lightT = 0;
  private keys = new Set<string>();
  private video = document.getElementById('cam') as HTMLVideoElement;
  private simBg = document.getElementById('sim-bg') as HTMLElement;
  private stream: MediaStream | null = null;
  private active = false;
  private lockDenied = false;
  private gyro = { alpha: 0, beta: 0, gamma: 0, has: false };
  private gyroYawOffset = 0;
  private qTmp = new THREE.Quaternion();
  private eTmp = new THREE.Euler();
  private q1 = new THREE.Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5));
  private zee = new THREE.Vector3(0, 0, 1);

  /**
   * @param gate          pointer lock may be captured now (calibration, wall setup, play)
   * @param actOnFirstClick  the click that captures the mouse should also act (true only while playing)
   */
  constructor(
    private mode: FallbackMode,
    private bus: EventBus,
    private gate: () => boolean,
    private actOnFirstClick: () => boolean,
  ) {}

  async start(): Promise<void> {
    this.active = true;
    document.body.classList.add('fallback');
    // iOS: ask for motion permission first, while the tap's user activation is still valid
    if (this.mode === 'ios') await this.bindGyro();
    await this.startCamera();
    this.simBg.style.display = this.cameraOk ? 'none' : 'block';
    this.video.style.display = this.cameraOk ? 'block' : 'none';
    if (this.mode === 'desktop') {
      document.body.classList.add('desktop-mode');
      this.bindDesktop();
    }
  }

  /** Retry the camera after the user fixed the permission. Returns whether it is now live. */
  async retryCamera(): Promise<boolean> {
    await this.startCamera();
    this.simBg.style.display = this.cameraOk ? 'none' : 'block';
    this.video.style.display = this.cameraOk ? 'block' : 'none';
    return this.cameraOk;
  }

  private sampleLight(dt: number): void {
    this.lightT += dt;
    if (this.lightT < 2 || !this.cameraOk || this.video.readyState < 2) return;
    this.lightT = 0;
    const c = this.lightCanvas;
    c.width = 16;
    c.height = 9;
    const g = c.getContext('2d', { willReadFrequently: true });
    if (!g) return;
    try {
      g.drawImage(this.video, 0, 0, 16, 9);
      const d = g.getImageData(0, 0, 16, 9).data;
      let sum = 0;
      for (let i = 0; i < d.length; i += 4) sum += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
      this.lowLight = sum / (d.length / 4) < 35;
    } catch {
      /* tainted or unavailable: ignore */
    }
  }

  stop(): void {
    this.active = false;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.video.style.display = 'none';
  }

  private async startCamera(): Promise<void> {
    try {
      const constraints: MediaStreamConstraints = {
        video:
          this.mode === 'ios'
            ? { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }
            : { width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      };
      this.stream = await navigator.mediaDevices.getUserMedia(constraints);
      this.video.srcObject = this.stream;
      await this.video.play();
      this.cameraOk = true;
    } catch (e) {
      console.warn('[PRISM] camera unavailable, using simulated arena', e);
      this.cameraOk = false;
    }
  }

  // ---------- desktop ----------
  private bindDesktop(): void {
    const onUi = (t: EventTarget | null) => (t as HTMLElement | null)?.closest?.('.hud-ctl, .panel') != null;

    document.addEventListener('keydown', (e) => {
      if (!this.active) return;
      const k = e.key.toLowerCase();
      this.keys.add(k);
      if (e.repeat) return;
      if (k === 'v') this.bus.emit('input:vent', { flick: false });
      if (k === 'q') this.bus.emit('input:swap');
      if (k === 'z') this.bus.emit('arena:undo');
      if (k === 'enter') this.bus.emit('input:confirm');
      if (k === ' ') this.bus.emit('input:fire', { down: true });
    });
    document.addEventListener('keyup', (e) => {
      this.keys.delete(e.key.toLowerCase());
      if (e.key === ' ') this.bus.emit('input:fire', { down: false });
    });
    document.addEventListener('mousedown', (e) => {
      if (!this.active || onUi(e.target)) return;
      if (!document.pointerLockElement && this.gate()) {
        Promise.resolve(document.body.requestPointerLock?.()).catch(() => {
          this.lockDenied = true; // not granted (embedded pane / user denied): clicks must still act
        });
        if (!this.actOnFirstClick() && !this.lockDenied) return; // first click only captures the mouse during setup
      }
      if (e.button === 0) this.bus.emit('input:fire', { down: true });
      if (e.button === 2) this.bus.emit('input:aim', { down: true });
    });
    document.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.bus.emit('input:fire', { down: false });
      if (e.button === 2) this.bus.emit('input:aim', { down: false });
    });
    document.addEventListener('contextmenu', (e) => e.preventDefault());
    // never keep walking after Alt-Tab / leaving pointer lock with a key held
    window.addEventListener('blur', () => this.keys.clear());
    document.addEventListener('pointerlockchange', () => this.keys.clear());
    document.addEventListener('mousemove', (e) => {
      if (!this.active || !document.pointerLockElement) return;
      this.yaw -= e.movementX * 0.0022;
      this.pitch = THREE.MathUtils.clamp(this.pitch - e.movementY * 0.0022, -1.45, 1.45);
    });
  }

  // ---------- iOS / gyro ----------
  private async bindGyro(): Promise<void> {
    const DOE = window.DeviceOrientationEvent as unknown as {
      requestPermission?: () => Promise<'granted' | 'denied'>;
    };
    try {
      if (typeof DOE.requestPermission === 'function') await DOE.requestPermission();
    } catch (e) {
      console.warn('[PRISM] orientation permission denied', e);
    }
    window.addEventListener('deviceorientation', (e) => {
      if (e.alpha == null) return;
      this.gyro.alpha = e.alpha;
      this.gyro.beta = e.beta ?? 0;
      this.gyro.gamma = e.gamma ?? 0;
      this.gyro.has = true;
    });
  }

  /** Make the current heading the new "forward". */
  recenter(): void {
    if (this.mode === 'desktop') {
      this.yaw = 0;
      this.pitch = 0;
    } else {
      this.gyroYawOffset = this.currentGyroYaw();
    }
  }

  private gyroQuat(out: THREE.Quaternion): THREE.Quaternion {
    const d = THREE.MathUtils.degToRad;
    const orient = d((screen.orientation?.angle ?? (window.orientation as number)) || 0);
    this.eTmp.set(d(this.gyro.beta), d(this.gyro.alpha), -d(this.gyro.gamma), 'YXZ');
    out.setFromEuler(this.eTmp);
    out.multiply(this.q1);
    out.multiply(this.qTmp.setFromAxisAngle(this.zee, -orient));
    return out;
  }

  private currentGyroYaw(): number {
    const q = this.gyroQuat(new THREE.Quaternion());
    return new THREE.Euler().setFromQuaternion(q, 'YXZ').y;
  }

  get hasGyro(): boolean {
    return this.gyro.has;
  }

  /** Drive the three.js camera. Call every frame when not in XR. */
  update(dt: number, camera: THREE.Camera): void {
    this.sampleLight(dt);
    if (this.mode === 'desktop') {
      const sp = 2.2 * this.speedMult * dt;
      const fx = -Math.sin(this.yaw);
      const fz = -Math.cos(this.yaw);
      let mx = 0;
      let mz = 0;
      if (this.keys.has('w')) { mx += fx; mz += fz; }
      if (this.keys.has('s')) { mx -= fx; mz -= fz; }
      if (this.keys.has('a')) { mx += fz; mz -= fx; }
      if (this.keys.has('d')) { mx -= fz; mz += fx; }
      this.position.x += mx * sp;
      this.position.z += mz * sp;
      camera.position.copy(this.position);
      camera.rotation.order = 'YXZ';
      camera.rotation.set(this.pitch, this.yaw, 0);
    } else {
      camera.position.copy(this.position);
      if (this.gyro.has) {
        this.gyroQuat(camera.quaternion);
        // remove the heading captured at recenter time
        camera.quaternion.premultiply(this.qTmp.setFromAxisAngle(new THREE.Vector3(0, 1, 0), -this.gyroYawOffset));
      }
    }
  }
}
