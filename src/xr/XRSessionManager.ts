import * as THREE from 'three';
import { MAX_PIXEL_RATIO } from '../core/GameConfig';

export type FrameCallback = (dt: number, frame: XRFrame | undefined) => void;

/**
 * Owns renderer/scene/camera. Enforces a transparent canvas (rule 1: never cover the camera feed)
 * and runs the immersive-ar session when requested.
 */
export class XRSessionManager {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  session: XRSession | null = null;
  private hitSource: XRHitTestSource | null = null;
  private lastHit = new THREE.Vector3();
  private hasHit = false;
  private onFrame: FrameCallback = () => {};
  private last = 0;
  hitTestAvailable = false;
  /** seconds the viewer pose has been missing / emulated (tracking lost, usually low light or a blank wall) */
  trackingLostSec = 0;

  constructor() {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, MAX_PIXEL_RATIO));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.setClearAlpha(0);
    this.renderer.xr.enabled = true;
    this.renderer.xr.setReferenceSpaceType('local-floor');
    const cv = this.renderer.domElement;
    cv.id = 'gl';
    document.body.insertBefore(cv, document.getElementById('overlay'));

    this.scene.background = null; // NEVER set a background: it would hide the camera feed

    this.camera = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.02, 100);
    this.scene.add(this.camera);

    this.scene.add(new THREE.HemisphereLight(0xcfe8ff, 0x182030, 1.6));
    const key = new THREE.DirectionalLight(0xffffff, 1.4);
    key.position.set(1, 2, 1.5);
    this.scene.add(key);

    window.addEventListener('resize', () => this.resize());
  }

  private resize(): void {
    if (this.renderer.xr.isPresenting) return;
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
  }

  async isXRSupported(): Promise<boolean> {
    try {
      if (!navigator.xr) return false;
      return await navigator.xr.isSessionSupported('immersive-ar');
    } catch {
      return false;
    }
  }

  get isPresenting(): boolean {
    return this.renderer.xr.isPresenting;
  }

  /** Throws on failure so the caller can offer a fallback. */
  async startAR(overlayRoot: HTMLElement): Promise<void> {
    if (!navigator.xr) throw new Error('WebXR not available');
    const init: XRSessionInit = {
      requiredFeatures: ['local-floor', 'dom-overlay'],
      optionalFeatures: ['hit-test'],
      domOverlay: { root: overlayRoot },
    };
    const session = await navigator.xr.requestSession('immersive-ar', init);
    this.session = session;
    await this.renderer.xr.setSession(session);
    this.scene.background = null;
    this.renderer.setClearAlpha(0);

    try {
      const viewer = await session.requestReferenceSpace('viewer');
      this.hitSource = (await session.requestHitTestSource?.({ space: viewer })) ?? null;
      this.hitTestAvailable = !!this.hitSource;
    } catch {
      this.hitSource = null;
      this.hitTestAvailable = false;
    }

    session.addEventListener('end', () => {
      this.session = null;
      this.hitSource?.cancel();
      this.hitSource = null;
      this.hitTestAvailable = false;
      this.onSessionEnd?.();
    });
  }

  onSessionEnd?: () => void;

  endAR(): void {
    void this.session?.end();
  }

  /** Floor position under the viewer's crosshair from WebXR hit-test, or null. */
  getHit(): THREE.Vector3 | null {
    return this.hasHit ? this.lastHit : null;
  }

  private pollHit(frame: XRFrame | undefined, dt: number): void {
    this.hasHit = false;
    if (frame) {
      const ref0 = this.renderer.xr.getReferenceSpace();
      const pose = ref0 ? frame.getViewerPose(ref0) : null;
      this.trackingLostSec = !pose || pose.emulatedPosition ? this.trackingLostSec + dt : 0;
    } else this.trackingLostSec = 0;
    if (!frame || !this.hitSource) return;
    const ref = this.renderer.xr.getReferenceSpace();
    if (!ref) return;
    const results = frame.getHitTestResults(this.hitSource);
    if (!results.length) return;
    const pose = results[0].getPose(ref);
    if (!pose) return;
    const p = pose.transform.position;
    this.lastHit.set(p.x, p.y, p.z);
    this.hasHit = true;
  }

  run(cb: FrameCallback): void {
    this.onFrame = cb;
    this.last = performance.now();
    this.renderer.setAnimationLoop((now: number, frame?: XRFrame) => {
      const dt = Math.min(0.05, (now - this.last) / 1000);
      this.last = now;
      this.pollHit(frame, dt);
      this.onFrame(dt, frame);
      this.renderer.render(this.scene, this.camera);
    });
  }
}
