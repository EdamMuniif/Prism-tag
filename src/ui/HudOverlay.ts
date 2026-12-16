import { FLICK_COOLDOWN_MS, FLICK_THRESHOLD, HEAT_MAX } from '../core/GameConfig';
import type { EventBus } from '../core/EventBus';
import type { MatchState } from '../core/GameState';
import type { WeaponSpec } from '../weapons/WeaponCatalog';

export type StartChoice = 'xr' | 'desktop' | 'ios';

export interface StartOptions {
  xrSupported: boolean;
  preferred: StartChoice;
  reason: string;
  onChoose: (c: StartChoice) => void;
}

const hex = (n: number) => '#' + n.toString(16).padStart(6, '0');

/** Wrist-snap detector: a short, strong linear-acceleration spike triggers a vent. */
export class FlickDetector {
  enabled = true;
  private last = 0;
  private bound = false;
  constructor(private bus: EventBus, private isActive: () => boolean) {}

  async enable(): Promise<void> {
    if (this.bound || typeof DeviceMotionEvent === 'undefined') return;
    const DME = DeviceMotionEvent as unknown as { requestPermission?: () => Promise<string> };
    try {
      if (typeof DME.requestPermission === 'function') {
        const r = await DME.requestPermission();
        if (r !== 'granted') return;
      }
    } catch {
      return;
    }
    this.bound = true;
    window.addEventListener('devicemotion', (e) => {
      if (!this.enabled || !this.isActive()) return;
      const a = e.acceleration;
      let mag = 0;
      if (a && a.x != null && a.y != null && a.z != null) {
        mag = Math.hypot(a.x, a.y, a.z);
      } else if (e.accelerationIncludingGravity) {
        const g = e.accelerationIncludingGravity;
        mag = Math.abs(Math.hypot(g.x ?? 0, g.y ?? 0, g.z ?? 0) - 9.81);
      }
      const now = performance.now();
      if (mag >= FLICK_THRESHOLD && now - this.last > FLICK_COOLDOWN_MS) {
        this.last = now;
        this.bus.emit('input:vent', { flick: true });
      }
    });
  }
}

export class HudOverlay {
  private el: Record<string, HTMLElement> = {};
  private toastTimer = 0;
  private lastHeat = -1;
  private lastHp = -1;
  private soundOn = true;
  private flickOn = true;

  constructor(root: HTMLElement, private bus: EventBus) {
    root.innerHTML = this.template();
    for (const id of [
      'start', 'startCard', 'calib', 'calibStatus', 'lockBtn', 'hud', 'reticle', 'hpfill', 'heatfill',
      'heatwrap', 'aimbtn', 'firebtn', 'wchip', 'pausebtn', 'statusline', 'toast', 'pause', 'resume',
      'recenter', 'reset', 'hpnum', 'soundBtn', 'flickBtn', 'startNote', 'startErr',
    ]) {
      this.el[id] = root.querySelector('#' + id) as HTMLElement;
    }
    // stop XR "select" from firing through our controls
    root.addEventListener('beforexrselect', (e) => e.preventDefault());
    this.bindControls();
    this.setState('LOBBY');
  }

  private template(): string {
    return `
    <div id="start"><div id="startCard" class="card panel">
      <h1>PRISM TAG</h1>
      <p class="sub">AR CYBER-SPORT ARENA</p>
      <div id="startNote" class="note"></div>
      <div id="startBtns" style="display:grid;gap:10px"></div>
      <div id="startErr" class="err"></div>
    </div></div>

    <div id="calib" class="hidden">
      <div class="info panel">
        <h2>CALIBRATE ARENA ORIGIN</h2>
        <p>Stand where the arena centre should be. Aim at the floor so the cyan hex sits under your feet-line, and face the direction you want as <b style="color:var(--lime)">arena forward</b>.</p>
        <small id="calibStatus"></small>
      </div>
      <button id="lockBtn" class="btn primary lock hud-ctl">LOCK ARENA ORIGIN</button>
    </div>

    <div id="hud" class="hidden">
      <div id="statusline" class="passive"></div>
      <div id="reticle" class="reticle"></div>
      <div id="hpwrap" class="passive"><div class="num" id="hpnum">350</div><div class="bar" id="hpbar"><i id="hpfill"></i></div><div class="cap">HP</div></div>
      <div id="heatwrap" class="hud-ctl" title="Tap to vent"><div class="bar" id="heatbar"><i id="heatfill"></i></div><div class="cap">VENT</div></div>
      <div id="aimbtn" class="round hud-ctl">AIM</div>
      <div id="firebtn" class="round hud-ctl">FIRE</div>
      <button id="wchip" class="hud-ctl"></button>
      <button id="pausebtn" class="btn hud-ctl" aria-label="Pause">II</button>
      <div id="toast" class="panel"></div>
    </div>

    <div id="pause" class="hidden"><div class="card panel">
      <h2>PAUSED</h2>
      <button id="resume" class="btn primary block">RESUME</button>
      <button id="recenter" class="btn block">REALIGN BLASTER</button>
      <button id="reset" class="btn block">REDO CALIBRATION</button>
      <div class="toggle"><span>SOUND</span><button id="soundBtn" class="btn on">ON</button></div>
      <div class="toggle"><span>FLICK TO VENT</span><button id="flickBtn" class="btn on">ON</button></div>
      <div class="help">Flick your wrist downward or tap the heat bar to vent. Desktop: LMB fire, RMB aim, V vent, Q swap, WASD move, Space fire.</div>
    </div></div>`;
  }

  // ---------- wiring ----------
  private hold(elm: HTMLElement, on: (down: boolean) => void): void {
    const down = (e: PointerEvent) => {
      e.preventDefault();
      elm.setPointerCapture?.(e.pointerId);
      elm.classList.add('on');
      on(true);
    };
    const up = (e: PointerEvent) => {
      elm.releasePointerCapture?.(e.pointerId);
      elm.classList.remove('on');
      on(false);
    };
    elm.addEventListener('pointerdown', down);
    elm.addEventListener('pointerup', up);
    elm.addEventListener('pointercancel', up);
    elm.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  private bindControls(): void {
    const b = this.bus;
    this.hold(this.el.firebtn, (d) => b.emit('input:fire', { down: d }));
    this.hold(this.el.aimbtn, (d) => b.emit('input:aim', { down: d }));
    this.el.heatwrap.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      b.emit('input:vent', { flick: false });
    });
    this.el.wchip.addEventListener('click', () => b.emit('input:swap'));
    this.el.lockBtn.addEventListener('click', () => b.emit('ui:lock'));
    this.el.pausebtn.addEventListener('click', () => this.setPaused(true));
    this.el.resume.addEventListener('click', () => this.setPaused(false));
    this.el.recenter.addEventListener('click', () => {
      b.emit('ui:recenter');
      this.toast('BLASTER REALIGNED');
    });
    this.el.reset.addEventListener('click', () => {
      this.setPaused(false);
      b.emit('ui:reset');
    });
    this.el.soundBtn.addEventListener('click', () => {
      this.soundOn = !this.soundOn;
      this.paintToggle(this.el.soundBtn, this.soundOn);
      b.emit('ui:sound', { on: this.soundOn });
    });
    this.el.flickBtn.addEventListener('click', () => {
      this.flickOn = !this.flickOn;
      this.paintToggle(this.el.flickBtn, this.flickOn);
      b.emit('ui:flick', { on: this.flickOn });
    });
  }

  private paintToggle(btn: HTMLElement, on: boolean): void {
    btn.textContent = on ? 'ON' : 'OFF';
    btn.classList.toggle('on', on);
  }

  setPaused(p: boolean): void {
    this.el.pause.classList.toggle('hidden', !p);
    this.bus.emit('ui:pause', { paused: p });
  }

  // ---------- start screen ----------
  showStart(o: StartOptions): void {
    const names: Record<StartChoice, string> = {
      xr: 'ENTER AR (ANDROID)',
      desktop: 'DESKTOP TEST MODE',
      ios: 'IPHONE CAMERA MODE',
    };
    const box = this.el.start.querySelector('#startBtns') as HTMLElement;
    box.innerHTML = '';
    const order: StartChoice[] = [o.preferred, ...(['xr', 'desktop', 'ios'] as StartChoice[]).filter((c) => c !== o.preferred)];
    for (const c of order) {
      const btn = document.createElement('button');
      btn.className = 'btn block' + (c === o.preferred ? ' primary' : '');
      btn.textContent = names[c];
      if (c === 'xr' && !o.xrSupported) btn.setAttribute('disabled', '');
      btn.addEventListener('click', () => o.onChoose(c));
      box.appendChild(btn);
    }
    this.el.startNote.innerHTML = o.reason;
    this.el.start.classList.remove('hidden');
  }

  setStartError(msg: string): void {
    this.el.startErr.textContent = msg;
  }

  hideStart(): void {
    this.el.start.classList.add('hidden');
  }

  // ---------- state ----------
  setState(s: MatchState): void {
    this.el.calib.classList.toggle('hidden', s !== 'CALIBRATING');
    this.el.hud.classList.toggle('hidden', !(s === 'PLAYING' || s === 'TAGGED' || s === 'ARENA_SETUP'));
    this.el.statusline.textContent = 'PRISM TAG // ' + s;
  }

  setCalibStatus(text: string): void {
    this.el.calibStatus.textContent = text;
  }

  setWeapon(spec: WeaponSpec): void {
    this.el.wchip.innerHTML = `<b>${spec.id}</b> &nbsp;·&nbsp; TAP TO SWAP`;
    this.el.wchip.style.setProperty('--wc', hex(spec.color));
    this.el.firebtn.style.borderColor = hex(spec.color);
  }

  update(hp: number, maxHp: number, heat: number, overheated: boolean, ads: number): void {
    const h = Math.round((heat / HEAT_MAX) * 100);
    if (h !== this.lastHeat) {
      this.lastHeat = h;
      this.el.heatfill.style.height = h + '%';
    }
    this.el.heatwrap.classList.toggle('over', overheated);
    const p = Math.round((hp / maxHp) * 100);
    if (p !== this.lastHp) {
      this.lastHp = p;
      this.el.hpfill.style.height = p + '%';
      this.el.hpnum.textContent = String(Math.round(hp));
    }
    this.el.reticle.classList.toggle('ads', ads > 0.5);
  }

  toast(text: string): void {
    if (!text) return;
    const t = this.el.toast;
    t.textContent = text;
    t.classList.add('show');
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => t.classList.remove('show'), 1300);
  }
}
