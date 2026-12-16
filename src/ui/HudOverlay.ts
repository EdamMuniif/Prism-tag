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
  private lastShield = -1;
  private lastHp = -1;
  private soundOn = true;
  private flickOn = true;

  constructor(private root: HTMLElement, private bus: EventBus) {
    root.innerHTML = this.template();
    for (const id of [
      'start', 'startCard', 'calib', 'calibStatus', 'lockBtn', 'hud', 'reticle', 'hpfill', 'heatfill',
      'heatwrap', 'aimbtn', 'firebtn', 'wchip', 'pausebtn', 'statusline', 'toast', 'pause', 'resume',
      'recenter', 'reset', 'hpnum', 'brackets', 'dmg', 'setup', 'undoBtn', 'placeBtn', 'startBtn', 'gameover', 'goWave', 'goBest', 'againBtn', 'rebuildBtn', 'compass', 'waveinfo', 'banner', 'goTitle', 'scoreline', 'shfill', 'gadgetbtn', 'scope', 'scopeTxt', 'blind', 'shimmer', 'soundBtn', 'flickBtn', 'startNote', 'startErr',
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
        <p>Stand where the arena centre should be. Aim at the floor, then turn until the <b style="color:var(--lime)">green dotted ray</b> runs along a real wall or door edge. Every phone should use the <b>same edge and the same floor spot</b>.</p>
        <small id="calibStatus"></small>
      </div>
      <button id="lockBtn" class="btn primary lock hud-ctl">LOCK ARENA ORIGIN</button>
    </div>

    <div id="brackets" class="passive"></div>
    <div id="dmg" class="passive"></div>
    <div id="blind" class="passive"></div>
    <div id="shimmer" class="passive"></div>

    <div id="setup" class="hidden">
      <div class="info panel">
        <h2>BUILD YOUR ARENA</h2>
        <p>Aim at the floor, tap <b>PLACE WALL</b> to drop hard-light cover (max 3). Walls face you when placed. Drones hide behind them too.</p>
        <small class="deskhint">Desktop: click to look, LMB place, Z undo, Enter start. Esc frees the mouse.</small>
      </div>
      <div class="row">
        <button id="undoBtn" class="btn hud-ctl">UNDO</button>
        <button id="placeBtn" class="btn primary hud-ctl">PLACE WALL 0/3</button>
        <button id="startBtn" class="btn hot hud-ctl">START WAVES</button>
      </div>
    </div>

    <div id="gameover" class="hidden"><div class="card panel">
      <h2 id="goTitle">VISOR DOWN</h2>
      <div class="big" id="goWave">WAVE 1</div>
      <div class="sub" id="goBest">BEST WAVE 1</div>
      <div class="btns">
        <button id="againBtn" class="btn primary">PLAY AGAIN</button>
        <button id="rebuildBtn" class="btn">REBUILD ARENA</button>
      </div>
    </div></div>

    <div id="hud" class="hidden">
      <div id="compass" class="passive"><svg viewBox="0 0 300 34" preserveAspectRatio="none"><path d="M6 30 Q150 -14 294 30" fill="none" stroke="rgba(0,240,255,.28)" stroke-width="1.5"/></svg></div>
      <div id="waveinfo" class="passive"></div>
      <div id="scoreline" class="passive"></div>
      <div id="banner" class="passive"></div>
      <div id="statusline" class="passive"></div>
      <div id="reticle" class="reticle"></div>
      <div id="hpwrap" class="passive"><div class="num" id="hpnum">350</div><div class="barpair"><div class="bar" id="hpbar"><i id="hpfill"></i></div><div class="bar thin" id="shbar"><i id="shfill"></i></div></div><div class="cap">HP</div></div>
      <div id="heatwrap" class="hud-ctl combat" title="Tap to vent"><div class="bar" id="heatbar"><i id="heatfill"></i></div><div class="cap">VENT</div></div>
      <div id="aimbtn" class="round hud-ctl combat">AIM</div>
      <div id="firebtn" class="round hud-ctl combat">FIRE</div>
      <div id="gadgetbtn" class="round hud-ctl combat">GADGET</div>
      <div id="scope" class="passive hidden"><div class="ring"></div><div class="tick h"></div><div class="tick v"></div><b id="scopeTxt">2.2×</b></div>
      <button id="wchip" class="hud-ctl combat"></button>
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
      <div class="help">Flick your wrist downward or tap the heat bar to vent. Desktop: click to capture the mouse (Esc frees it). Setup: LMB lock/place, Z undo, Enter confirm. Play: LMB/Space fire, RMB aim, V vent, Q swap, WASD move.</div>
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
    this.el.gadgetbtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      b.emit('input:gadget');
    });
    // two-finger tap anywhere that is not a control = quick-swap
    let lastSwap = 0;
    this.root.addEventListener(
      'touchstart',
      (e: TouchEvent) => {
        if (e.touches.length !== 2) return;
        const onCtl = [...e.touches].some((t) => (t.target as HTMLElement | null)?.closest?.('.hud-ctl, .panel'));
        if (onCtl || performance.now() - lastSwap < 400) return;
        lastSwap = performance.now();
        b.emit('input:swap');
      },
      { passive: true },
    );
    this.el.lockBtn.addEventListener('click', () => b.emit('ui:lock'));
    this.el.pausebtn.addEventListener('click', () => this.setPaused(true));
    this.el.placeBtn.addEventListener('click', () => b.emit('arena:place'));
    this.el.undoBtn.addEventListener('click', () => b.emit('arena:undo'));
    this.el.startBtn.addEventListener('click', () => b.emit('arena:start'));
    this.el.againBtn.addEventListener('click', () => b.emit('ui:restart'));
    this.el.rebuildBtn.addEventListener('click', () => b.emit('ui:rebuild'));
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
    this.el.setup.classList.toggle('hidden', s !== 'ARENA_SETUP');
    this.el.gameover.classList.toggle('hidden', s !== 'GAMEOVER');
    this.el.hud.classList.toggle('hidden', !(s === 'PLAYING' || s === 'TAGGED' || s === 'ARENA_SETUP' || s === 'GAMEOVER'));
    document.body.classList.toggle('st-setup', s === 'ARENA_SETUP');
    document.body.classList.toggle('st-over', s === 'GAMEOVER');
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

  update(hp: number, maxHp: number, heat: number, overheated: boolean, ads: number, shield = 0, maxShield = 150, charge = 0): void {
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
    const sh = Math.round((shield / maxShield) * 100);
    if (sh !== this.lastShield) {
      this.lastShield = sh;
      this.el.shfill.style.height = sh + '%';
    }
    this.el.firebtn.classList.toggle('charging', charge > 0.01);
    if (charge > 0.01) this.el.firebtn.style.setProperty('--charge', Math.round(charge * 360) + 'deg');
  }

  toast(text: string): void {
    if (!text) return;
    const t = this.el.toast;
    t.textContent = text;
    t.classList.add('show');
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => t.classList.remove('show'), 1300);
  }

  // ---------- Phase 2 ----------
  get bracketsEl(): HTMLElement {
    return this.el.brackets;
  }

  setWallCount(n: number, max: number): void {
    this.el.placeBtn.textContent = n >= max ? `WALLS ${n}/${max}` : `PLACE WALL ${n}/${max}`;
    this.el.placeBtn.toggleAttribute('disabled', n >= max);
    this.el.undoBtn.toggleAttribute('disabled', n === 0);
  }

  showGameOver(wave: number, best: number): void {
    this.el.goTitle.textContent = 'VISOR DOWN';
    this.el.goWave.textContent = `WAVE ${wave}`;
    this.el.goBest.textContent = `BEST WAVE ${best}`;
    this.el.againBtn.classList.remove('hidden');
    this.el.rebuildBtn.textContent = 'REBUILD ARENA';
  }

  /** Multiplayer result: one button back to the lobby (a new match starts from there). */
  showMatchOver(winner: string, detail: string): void {
    this.el.goTitle.textContent = 'MATCH OVER';
    this.el.goWave.textContent = `${winner} WINS`;
    this.el.goBest.textContent = detail;
    this.el.againBtn.classList.add('hidden');
    this.el.rebuildBtn.textContent = 'BACK TO LOBBY';
  }

  /** ARENA_SETUP for non-hosts: wait for the host to build the arena and start. */
  setSetupRole(role: 'owner' | 'guest', label = 'START WAVES'): void {
    document.body.classList.toggle('setup-guest', role === 'guest');
    const info = this.el.setup.querySelector('.info') as HTMLElement;
    info.querySelector('h2')!.textContent = role === 'guest' ? 'WAITING FOR HOST' : 'BUILD YOUR ARENA';
    (info.querySelector('p') as HTMLElement).innerHTML =
      role === 'guest'
        ? 'The host is placing cover walls. Stay on your marker. The match starts when the host presses START.'
        : 'Aim at the floor, tap <b>PLACE WALL</b> to drop hard-light cover (max 3). Walls face you when placed.';
    this.el.startBtn.textContent = label;
  }

  private lastScore = '';
  setScoreLine(text: string): void {
    if (text === this.lastScore) return;
    this.lastScore = text;
    this.el.scoreline.textContent = text;
  }

  flashDamage(): void {
    const d = this.el.dmg;
    d.classList.remove('hit');
    void d.offsetWidth; // restart the CSS animation
    d.classList.add('hit');
  }

  banner(text: string): void {
    const b = this.el.banner;
    b.textContent = text;
    b.classList.remove('show');
    void b.offsetWidth;
    b.classList.add('show');
  }

  private lastWaveInfo = '';
  setWaveInfo(text: string): void {
    if (text === this.lastWaveInfo) return;
    this.lastWaveInfo = text;
    this.el.waveinfo.textContent = text;
  }

  private chevrons: HTMLElement[] = [];
  /**
   * Holographic visor arc: one chevron per off-screen threat.
   * `rel` = signed bearing in radians, 0 = straight ahead, positive = to the right. `urgency` 0..1.
   */
  updateCompass(items: { rel: number; urgency: number }[], n = items.length): void {
    while (this.chevrons.length < n) {
      const c = document.createElement('div');
      c.className = 'chev';
      c.innerHTML = '<svg viewBox="0 0 16 20"><path d="M3 2 L12 10 L3 18" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
      this.el.compass.appendChild(c);
      this.chevrons.push(c);
    }
    for (let i = 0; i < this.chevrons.length; i++) {
      const c = this.chevrons[i];
      const it = i < n ? items[i] : undefined;
      if (!it) {
        if (c.style.display !== 'none') c.style.display = 'none';
        continue;
      }
      const t = Math.max(-1, Math.min(1, it.rel / Math.PI)); // -1 = directly behind-left, 1 = behind-right
      c.style.display = 'block';
      c.style.left = `${50 + t * 46}%`;
      c.style.top = `${2 + 20 * t * t}px`;
      c.style.setProperty('--rot', `${(t < 0 ? 180 : 0) + t * 28}deg`);
      c.style.setProperty('--pd', `${(1.25 - it.urgency * 0.95).toFixed(2)}s`);
      c.classList.toggle('hot', it.urgency > 0.7);
      c.classList.toggle('behind', Math.abs(it.rel) > 2.4);
    }
  }

  /** glass-edge shimmer while the visor shield recharges */
  setRegen(on: boolean): void {
    this.el.shimmer.classList.toggle('on', on);
  }

  // ---------- Phase 4 ----------
  setGadget(label: string, ready: boolean): void {
    this.el.gadgetbtn.textContent = ready ? label : 'USED';
    this.el.gadgetbtn.classList.toggle('spent', !ready);
  }

  setScope(on: boolean, text: string): void {
    this.el.scope.classList.toggle('hidden', !on);
    if (on) this.el.scopeTxt.textContent = text;
  }

  /** Prism Flash-Orb hit: white-out that fades over `seconds`. */
  flashBlind(seconds: number): void {
    const b = this.el.blind;
    b.style.setProperty('--blind', seconds + 's');
    b.classList.remove('on');
    void b.offsetWidth;
    b.classList.add('on');
  }
}
