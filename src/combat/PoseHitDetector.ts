import type { PoseLandmarker, NormalizedLandmark } from '@mediapipe/tasks-vision';

const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task';
const WASM_BASE = '/mediapipe/wasm';
const MAX_POSES = 4;
const INFER_INTERVAL_MS = 40; // 25 Hz, decoupled from the render loop
const STALE_MS = 350;

interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
export interface Person {
  head: Box | null;
  torso: Box | null;
}

/**
 * MediaPipe PoseLandmarker on a <video> source (desktop webcam / iOS rear camera) plus screen-space
 * head/torso target brackets. The brackets turn magenta ("LOCK") when the crosshair is inside one.
 *
 * NOT available inside an immersive-ar session: WebXR does not hand the page the camera as a video.
 * That would need the `camera-access` feature + GPU readback and is not implemented yet.
 */
export class PoseHitDetector {
  status = 'idle';
  lockedOnPerson = false;
  private landmarker: PoseLandmarker | null = null;
  private video: HTMLVideoElement | null = null;
  private loading = false;
  private lastRun = 0;
  private lastSeen = 0;
  private lastVideoTime = -1;
  private tsMs = 0;
  private people: Person[] = [];
  private boxes: HTMLElement[] = [];
  private view = { w: window.innerWidth, h: window.innerHeight };

  constructor(container: HTMLElement) {
    for (let i = 0; i < MAX_POSES * 2; i++) {
      const el = document.createElement('div');
      el.className = 'brk hidden';
      container.appendChild(el);
      this.boxes.push(el);
    }
  }

  /** Lazy-loads the WASM + model. Resolves false (never throws) if unavailable. */
  async init(video: HTMLVideoElement): Promise<boolean> {
    if (this.landmarker) return true;
    if (this.loading) return false;
    this.loading = true;
    this.video = video;
    this.status = 'loading body lock...';
    try {
      const vision = await import('@mediapipe/tasks-vision');
      const fileset = await vision.FilesetResolver.forVisionTasks(WASM_BASE);
      const make = (delegate: 'GPU' | 'CPU') =>
        vision.PoseLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: MODEL_URL, delegate },
          runningMode: 'VIDEO',
          numPoses: MAX_POSES,
        });
      try {
        this.landmarker = await make('GPU');
      } catch {
        this.landmarker = await make('CPU');
      }
      this.status = 'ready';
      return true;
    } catch (e) {
      console.warn('[PRISM] pose detector unavailable', e);
      this.status = 'unavailable';
      return false;
    } finally {
      this.loading = false;
    }
  }

  get ready(): boolean {
    return !!this.landmarker;
  }

  /** Call every frame. Inference is throttled; drawing is cheap. */
  update(nowMs: number, active: boolean): void {
    this.view.w = window.innerWidth;
    this.view.h = window.innerHeight;
    if (!active || !this.landmarker || !this.video) {
      this.hideAll();
      return;
    }
    const v = this.video;
    if (v.readyState >= 2 && nowMs - this.lastRun >= INFER_INTERVAL_MS && v.currentTime !== this.lastVideoTime) {
      this.lastRun = nowMs;
      this.lastVideoTime = v.currentTime;
      this.tsMs = Math.max(this.tsMs + 1, Math.round(nowMs)); // strictly increasing
      try {
        const res = this.landmarker.detectForVideo(v, this.tsMs);
        this.people = res.landmarks.map((lm) => this.toPerson(lm));
        if (this.people.length) this.lastSeen = nowMs;
      } catch (e) {
        console.warn('[PRISM] pose inference failed', e);
      }
    }
    if (nowMs - this.lastSeen > STALE_MS) this.people = [];
    this.draw(this.people);
  }

  // ---------- mapping ----------
  /** Normalised video coords -> screen px, matching CSS object-fit: cover on #cam. */
  private mapper(): (nx: number, ny: number) => [number, number] {
    const { w, h } = this.view;
    const vw = this.video?.videoWidth || 16;
    const vh = this.video?.videoHeight || 9;
    const s = Math.max(w / vw, h / vh);
    const dw = vw * s;
    const dh = vh * s;
    const ox = (w - dw) / 2;
    const oy = (h - dh) / 2;
    return (nx, ny) => [ox + nx * dw, oy + ny * dh];
  }

  private toPerson(lm: NormalizedLandmark[]): Person {
    const map = this.mapper();
    const box = (idx: number[], pad: number): Box | null => {
      const pts = idx.map((i) => lm[i]).filter((p) => p && (p.visibility ?? 1) > 0.4);
      if (pts.length < Math.min(3, idx.length)) return null;
      let x0 = Infinity;
      let y0 = Infinity;
      let x1 = -Infinity;
      let y1 = -Infinity;
      for (const p of pts) {
        const [x, y] = map(p.x, p.y);
        x0 = Math.min(x0, x);
        y0 = Math.min(y0, y);
        x1 = Math.max(x1, x);
        y1 = Math.max(y1, y);
      }
      const px = (x1 - x0) * pad;
      const py = (y1 - y0) * pad;
      return { x0: x0 - px, y0: y0 - py, x1: x1 + px, y1: y1 + py };
    };
    return {
      head: box([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.45),
      torso: box([11, 12, 23, 24], 0.12),
    };
  }

  // ---------- drawing ----------
  private draw(people: Person[]): void {
    const cx = this.view.w / 2;
    const cy = this.view.h / 2;
    let locked = false;
    let n = 0;
    const put = (b: Box | null, kind: string) => {
      if (!b || n >= this.boxes.length) return;
      const el = this.boxes[n++];
      const inside = cx >= b.x0 && cx <= b.x1 && cy >= b.y0 && cy <= b.y1;
      if (inside) locked = true;
      el.className = `brk ${kind}${inside ? ' lock' : ''}`;
      el.style.transform = `translate(${b.x0}px, ${b.y0}px)`;
      el.style.width = `${b.x1 - b.x0}px`;
      el.style.height = `${b.y1 - b.y0}px`;
    };
    for (const p of people) {
      put(p.head, 'head');
      put(p.torso, 'torso');
    }
    for (let i = n; i < this.boxes.length; i++) this.boxes[i].className = 'brk hidden';
    this.lockedOnPerson = locked;
  }

  private hideAll(): void {
    this.lockedOnPerson = false;
    for (const el of this.boxes) if (!el.classList.contains('hidden')) el.className = 'brk hidden';
  }

  /** Test hook: draw boxes without a camera/model. Boxes are screen px. */
  debugDraw(people: Person[], holdMs = 60000): void {
    this.people = people;
    this.lastSeen = performance.now() + holdMs;
    this.draw(people);
  }
}
