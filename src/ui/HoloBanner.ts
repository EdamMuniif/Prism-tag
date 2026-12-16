import './holo.css';
import { colorwayHex, getCosmetic } from '../core/Progression';

/**
 * HoloBanner - victim-side elimination visual.
 * Frosted-glass "TAGGED BY <name>" plate + attacker's holo-crest + dissolve effect
 * (all pure CSS/inline SVG, no canvas, no external images) and a respawn countdown.
 * The root is pointer-events:none and covers well under 15% of the screen.
 */

export interface HoloShowOptions {
  /** Attacker display name. */
  by: string;
  /** Crest id or label: 'static-bolt' | 'neon-grid' | 'prism-horizon'. */
  crest: string;
  /** Dissolve id or label: 'pixel-shatter' | 'chromatic-glitch' | 'vaporize'. */
  dissolve: string;
  /** Attacker colorway id/label OR '#RRGGBB'. */
  colorway: string;
  /** Respawn countdown length in seconds. */
  seconds: number;
}

let svgUid = 0;

/**
 * Inline-SVG markup for a holo-crest tinted with the given colour.
 * crestId may be an id or label; unknown ids fall back to Static Bolt.
 * Safe to inject with innerHTML: only validated ids/hex are interpolated.
 */
export function crestSvgOrHtml(crestId: string, colorwayHexOrId: string): string {
  const hex = colorwayHex(colorwayHexOrId);
  const c = getCosmetic(crestId);
  const id = c && c.kind === 'crest' ? c.id : 'static-bolt';
  const u = `hc${++svgUid}`;
  const frame =
    `<polygon class="hc-frame" points="50,3 92,26 92,74 50,97 8,74 8,26" fill="${hex}" fill-opacity="0.10" stroke="${hex}" stroke-width="3" stroke-linejoin="round"/>`;
  let art = '';
  if (id === 'neon-grid') {
    art =
      `<clipPath id="${u}"><polygon points="50,9 86,29 86,71 50,91 14,71 14,29"/></clipPath>` +
      `<g clip-path="url(#${u})" stroke="${hex}" stroke-width="1.8" fill="none" class="hc-grid">` +
      `<line x1="0" y1="44" x2="100" y2="44"/><line x1="0" y1="54" x2="100" y2="54"/>` +
      `<line x1="0" y1="67" x2="100" y2="67"/><line x1="0" y1="84" x2="100" y2="84"/>` +
      `<line x1="50" y1="32" x2="50" y2="100"/><line x1="50" y1="32" x2="30" y2="100"/>` +
      `<line x1="50" y1="32" x2="10" y2="100"/><line x1="50" y1="32" x2="-15" y2="100"/>` +
      `<line x1="50" y1="32" x2="70" y2="100"/><line x1="50" y1="32" x2="90" y2="100"/>` +
      `<line x1="50" y1="32" x2="115" y2="100"/>` +
      `<circle cx="50" cy="31" r="7" fill="${hex}" stroke="none" class="hc-sun"/></g>`;
  } else if (id === 'prism-horizon') {
    art =
      `<line x1="12" y1="62" x2="88" y2="62" stroke="${hex}" stroke-width="2" stroke-opacity="0.7"/>` +
      `<polygon points="50,20 74,66 26,66" fill="${hex}" fill-opacity="0.18" stroke="${hex}" stroke-width="3" stroke-linejoin="round"/>` +
      `<line x1="12" y1="52" x2="38" y2="48" stroke="#E8F6FF" stroke-width="2.4" stroke-linecap="round"/>` +
      `<g class="hc-rays" stroke-width="2.6" stroke-linecap="round">` +
      `<line x1="60" y1="46" x2="90" y2="36" stroke="#FF2A85"/>` +
      `<line x1="61" y1="50" x2="90" y2="48" stroke="#B8FF00"/>` +
      `<line x1="62" y1="54" x2="90" y2="60" stroke="#00F0FF"/></g>`;
  } else {
    art =
      `<polygon class="hc-bolt" points="57,14 28,55 45,55 38,86 72,42 54,42" fill="${hex}" stroke="${hex}" stroke-width="2" stroke-linejoin="round"/>`;
  }
  return `<svg class="holo-crest-svg crest-${id}" viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${frame}${art}</svg>`;
}

function rnd(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

export class HoloBanner {
  private readonly root: HTMLDivElement;
  private timer: number | null = null;

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'holo-root';
    this.root.setAttribute('role', 'status');
    this.root.setAttribute('aria-live', 'polite');
    this.root.setAttribute('aria-hidden', 'true');
    parent.appendChild(this.root);
  }

  get visible(): boolean {
    return this.root.classList.contains('on');
  }

  show(opts: HoloShowOptions): void {
    this.clearTimer();
    const dis = getCosmetic(opts.dissolve);
    const dissolve = dis && dis.kind === 'dissolve' ? dis.id : 'pixel-shatter';
    const seconds = Math.max(1, Math.round(Number.isFinite(opts.seconds) ? opts.seconds : 3));
    const accent = colorwayHex(opts.colorway);
    const name = (opts.by || 'UNKNOWN').trim().slice(0, 18) || 'UNKNOWN';

    const r = this.root;
    // Restart all CSS animations from scratch on every show().
    r.classList.remove('on');
    r.textContent = '';
    r.dataset.dissolve = dissolve;
    r.style.setProperty('--holo-accent', accent);
    r.style.setProperty('--holo-secs', `${seconds}s`);

    const flash = document.createElement('div');
    flash.className = 'holo-flash';

    const plate = document.createElement('div');
    plate.className = 'holo-plate';

    const fx = document.createElement('div');
    fx.className = 'holo-fx';
    this.buildFx(fx, dissolve);

    const body = document.createElement('div');
    body.className = 'holo-body';

    const crest = document.createElement('div');
    crest.className = 'holo-crest';
    crest.innerHTML = crestSvgOrHtml(opts.crest, accent);

    const text = document.createElement('div');
    text.className = 'holo-text';
    const kicker = document.createElement('div');
    kicker.className = 'holo-kicker';
    kicker.textContent = 'TAGGED BY';
    const who = document.createElement('div');
    who.className = 'holo-name';
    who.textContent = name;
    who.setAttribute('data-text', name);
    text.append(kicker, who);

    const count = document.createElement('div');
    count.className = 'holo-count';
    const num = document.createElement('div');
    num.className = 'holo-count-num';
    num.textContent = String(seconds);
    const lbl = document.createElement('div');
    lbl.className = 'holo-count-lbl';
    lbl.textContent = 'RESPAWN';
    count.append(num, lbl);

    body.append(crest, text, count);

    const bar = document.createElement('div');
    bar.className = 'holo-bar';
    bar.appendChild(document.createElement('i'));

    plate.append(fx, body, bar);
    r.append(flash, plate);

    // Force reflow so the animations restart, then reveal.
    void r.offsetWidth;
    r.classList.add('on');
    r.setAttribute('aria-hidden', 'false');

    const endAt = performance.now() + seconds * 1000;
    this.timer = window.setInterval(() => {
      const left = Math.max(0, endAt - performance.now());
      const n = Math.ceil(left / 1000);
      if (left <= 0) {
        num.textContent = '0';
        lbl.textContent = 'REDEPLOY';
        this.clearTimer();
      } else if (num.textContent !== String(n)) {
        num.textContent = String(n);
      }
    }, 100);
  }

  hide(): void {
    this.clearTimer();
    this.root.classList.remove('on');
    this.root.setAttribute('aria-hidden', 'true');
    this.root.textContent = '';
  }

  destroy(): void {
    this.hide();
    this.root.remove();
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
  }

  private buildFx(fx: HTMLElement, dissolve: string): void {
    if (dissolve === 'pixel-shatter') {
      for (let i = 0; i < 26; i++) {
        const s = document.createElement('i');
        const ang = rnd(0, Math.PI * 2);
        const dist = rnd(60, 200);
        s.style.setProperty('--x', `${(Math.cos(ang) * dist).toFixed(0)}px`);
        s.style.setProperty('--y', `${(Math.sin(ang) * dist * 0.6).toFixed(0)}px`);
        s.style.setProperty('--r', `${rnd(-200, 200).toFixed(0)}deg`);
        s.style.setProperty('--s', `${rnd(6, 14).toFixed(0)}px`);
        s.style.setProperty('--d', `${rnd(0, 0.18).toFixed(2)}s`);
        s.style.left = `${rnd(20, 80).toFixed(0)}%`;
        s.style.top = `${rnd(25, 75).toFixed(0)}%`;
        fx.appendChild(s);
      }
    } else if (dissolve === 'chromatic-glitch') {
      for (let i = 0; i < 3; i++) {
        const b = document.createElement('i');
        b.style.setProperty('--y', `${15 + i * 30}%`);
        b.style.setProperty('--d', `${(i * 0.17).toFixed(2)}s`);
        fx.appendChild(b);
      }
    } else {
      for (let i = 0; i < 9; i++) {
        const p = document.createElement('i');
        p.style.left = `${(8 + i * 10.5).toFixed(0)}%`;
        p.style.setProperty('--x', `${rnd(-26, 26).toFixed(0)}px`);
        p.style.setProperty('--s', `${rnd(34, 64).toFixed(0)}px`);
        p.style.setProperty('--d', `${rnd(0, 1.6).toFixed(2)}s`);
        fx.appendChild(p);
      }
    }
  }
}
