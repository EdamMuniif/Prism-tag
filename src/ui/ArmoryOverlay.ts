import './armory.css';
import {
  colorwayHex,
  cosmeticsOfKind,
  type Cosmetic,
  type CosmeticKind,
  type MatchSummary,
  type Progression,
} from '../core/Progression';
import { crestSvgOrHtml } from './HoloBanner';

/**
 * ArmoryOverlay - cosmetics shop + post-match report.
 * Landscape-first glass panel (fits 812x375), reflows for portrait.
 * Buttons are >= 44px. Closing via the on-screen button / Escape calls `onClose`.
 */

const TABS: { kind: CosmeticKind; label: string }[] = [
  { kind: 'colorway', label: 'COLORWAYS' },
  { kind: 'crest', label: 'CREST' },
  { kind: 'dissolve', label: 'EFFECTS' },
];

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

export class ArmoryOverlay {
  /** Called after the user closes the overlay (Close/Continue button or Escape). */
  onClose: (() => void) | null = null;

  private readonly root: HTMLDivElement;
  private readonly panel: HTMLDivElement;
  private tab: CosmeticKind = 'colorway';
  private mode: 'armory' | 'summary' = 'armory';
  private summary: MatchSummary | null = null;
  private open = false;

  private readonly onKey = (e: KeyboardEvent): void => {
    if (e.key === 'Escape' && this.open) this.close();
  };

  constructor(
    parent: HTMLElement,
    private readonly progression: Progression,
  ) {
    this.root = el('div', 'arm-root');
    this.root.setAttribute('role', 'dialog');
    this.root.setAttribute('aria-modal', 'true');
    this.root.setAttribute('aria-label', 'Armory');
    this.panel = el('div', 'arm-panel');
    this.root.appendChild(this.panel);
    parent.appendChild(this.root);
  }

  get visible(): boolean {
    return this.open;
  }

  /** Open the armory (tabbed cosmetics shop). */
  show(): void {
    this.mode = 'armory';
    this.summary = null;
    this.reveal();
  }

  /** Open the post-match report. */
  showSummary(summary: MatchSummary): void {
    this.mode = 'summary';
    this.summary = summary;
    this.reveal();
  }

  /** Programmatic hide. Does not fire onClose. */
  hide(): void {
    this.open = false;
    this.root.classList.remove('on');
    document.removeEventListener('keydown', this.onKey);
  }

  destroy(): void {
    this.hide();
    this.root.remove();
  }

  // -------------------------------------------------------------------------

  private reveal(): void {
    this.render();
    this.open = true;
    this.root.classList.add('on');
    document.removeEventListener('keydown', this.onKey);
    document.addEventListener('keydown', this.onKey);
  }

  private close(): void {
    this.hide();
    this.onClose?.();
  }

  private render(): void {
    this.panel.textContent = '';
    this.panel.classList.toggle('is-summary', this.mode === 'summary');
    if (this.mode === 'summary' && this.summary) this.renderSummary(this.summary);
    else this.renderArmory();
  }

  private renderHeader(title: string, withClose: boolean): HTMLElement {
    const p = this.progression;
    const prof = p.profile;
    const rank = p.rank;
    const next = p.nextRank;

    const head = el('div', 'arm-head');

    const left = el('div', 'arm-rank');
    left.appendChild(el('div', 'arm-kicker', title));
    const row = el('div', 'arm-rank-row');
    row.appendChild(el('span', 'arm-rank-name', rank.name));
    row.appendChild(el('span', 'arm-wins', `${prof.wins} WIN${prof.wins === 1 ? '' : 'S'}`));
    left.appendChild(row);
    const sub = el(
      'div',
      'arm-next',
      next ? `${next.winsNeeded} MORE WIN${next.winsNeeded === 1 ? '' : 'S'} TO ${next.name}` : 'MAX RANK',
    );
    left.appendChild(sub);
    const bar = el('div', 'arm-progress');
    const fill = el('i');
    fill.style.width = `${next ? next.progressPct : 100}%`;
    bar.appendChild(fill);
    left.appendChild(bar);
    head.appendChild(left);

    const right = el('div', 'arm-head-right');
    const cred = el('div', 'arm-credits');
    cred.appendChild(el('div', 'arm-credits-num', String(prof.credits)));
    cred.appendChild(el('div', 'arm-credits-lbl', 'PRISM CREDITS'));
    right.appendChild(cred);
    if (withClose) {
      const x = el('button', 'arm-x', 'CLOSE');
      x.type = 'button';
      x.setAttribute('aria-label', 'Close armory');
      x.addEventListener('click', () => this.close());
      right.appendChild(x);
    }
    head.appendChild(right);
    return head;
  }

  // ---- armory ------------------------------------------------------------

  private renderArmory(): void {
    this.panel.appendChild(this.renderHeader('ARMORY', true));

    const tabs = el('div', 'arm-tabs');
    tabs.setAttribute('role', 'tablist');
    for (const t of TABS) {
      const b = el('button', 'arm-tab' + (t.kind === this.tab ? ' on' : ''), t.label);
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(t.kind === this.tab));
      b.addEventListener('click', () => {
        this.tab = t.kind;
        this.render();
      });
      tabs.appendChild(b);
    }
    this.panel.appendChild(tabs);

    const grid = el('div', 'arm-grid');
    for (const c of cosmeticsOfKind(this.tab)) grid.appendChild(this.renderCard(c));
    this.panel.appendChild(grid);
  }

  private renderCard(c: Cosmetic): HTMLElement {
    const p = this.progression;
    const unlocked = p.isUnlocked(c.id);
    const equipped = p.isEquipped(c.id);

    const card = el('div', `arm-card r-${c.rarity}` + (equipped ? ' equipped' : unlocked ? ' owned' : ' locked'));

    const art = el('div', 'arm-art');
    art.appendChild(this.renderArt(c));
    if (!unlocked) art.appendChild(el('span', 'arm-lock', 'LOCKED'));
    card.appendChild(art);

    card.appendChild(el('div', 'arm-name', c.label));
    const meta = el('div', 'arm-meta');
    meta.appendChild(el('span', 'arm-rarity', c.rarity));
    meta.appendChild(el('span', 'arm-cost', c.cost === 0 ? 'FREE' : `${c.cost} PC`));
    card.appendChild(meta);

    const btn = el('button', 'arm-btn');
    btn.type = 'button';
    if (equipped) {
      btn.textContent = 'EQUIPPED';
      btn.classList.add('is-equipped');
      btn.disabled = true;
    } else if (unlocked) {
      btn.textContent = 'EQUIP';
      btn.classList.add('is-equip');
      btn.addEventListener('click', () => {
        if (p.equip(c.id)) this.render();
      });
    } else if (p.canAfford(c.id)) {
      btn.textContent = `UNLOCK  ${c.cost}`;
      btn.classList.add('is-unlock');
      btn.addEventListener('click', () => {
        if (p.unlock(c.id)) this.render();
      });
    } else {
      btn.textContent = `NEED ${c.cost - p.profile.credits} MORE`;
      btn.classList.add('is-poor');
      btn.disabled = true;
    }
    card.appendChild(btn);
    return card;
  }

  private renderArt(c: Cosmetic): HTMLElement {
    if (c.kind === 'colorway') {
      const s = el('div', 'arm-swatch');
      s.style.setProperty('--c', c.hex ?? colorwayHex(c.id));
      return s;
    }
    if (c.kind === 'crest') {
      const w = el('div', 'arm-crest');
      w.innerHTML = crestSvgOrHtml(c.id, this.progression.profile.equipped.colorway);
      return w;
    }
    const d = el('div', `arm-dis dis-${c.id}`);
    d.style.setProperty('--c', colorwayHex(this.progression.profile.equipped.colorway));
    for (let i = 0; i < 6; i++) d.appendChild(el('i'));
    return d;
  }

  // ---- post-match summary -----------------------------------------------

  private renderSummary(s: MatchSummary): void {
    this.panel.appendChild(this.renderHeader('MATCH REPORT', false));

    const scroll = el('div', 'arm-sum');

    const verdict = el('div', 'arm-verdict ' + (s.won ? 'win' : 'loss'), s.won ? 'VICTORY' : 'MATCH COMPLETE');
    scroll.appendChild(verdict);

    const stats = el('div', 'arm-stats');
    const tile = (label: string, value: string, i: number): HTMLElement => {
      const t = el('div', 'arm-stat');
      t.style.animationDelay = `${i * 70}ms`;
      t.appendChild(el('div', 'arm-stat-num', value));
      t.appendChild(el('div', 'arm-stat-lbl', label));
      return t;
    };
    stats.appendChild(tile('TAGS', String(s.tags), 0));
    stats.appendChild(tile('BANK-SHOT TAGS', String(s.bankShotTags), 1));
    stats.appendChild(tile('ACCURACY %', `${s.accuracyPct}`, 2));
    stats.appendChild(tile('DRONE WAVE', String(s.wave), 3));
    scroll.appendChild(stats);

    const rewards = el('div', 'arm-rewards');
    const rw = (label: string, value: string, cls: string): HTMLElement => {
      const r = el('div', `arm-reward ${cls}`);
      r.appendChild(el('span', 'arm-reward-num', value));
      r.appendChild(el('span', 'arm-reward-lbl', label));
      return r;
    };
    rewards.appendChild(rw('XP', `+${s.xpEarned}`, 'xp'));
    rewards.appendChild(rw('PRISM CREDITS', `+${s.creditsEarned}`, 'pc'));
    scroll.appendChild(rewards);

    if (s.rankedUp) {
      const up = el('div', 'arm-rankup');
      up.appendChild(el('span', 'arm-rankup-k', 'RANK UP'));
      up.appendChild(el('span', 'arm-rankup-v', `${s.rankBefore}  →  ${s.rankAfter}`));
      scroll.appendChild(up);
    }

    const actions = el('div', 'arm-actions');
    const toArmory = el('button', 'arm-btn is-equip', 'ARMORY');
    toArmory.type = 'button';
    toArmory.addEventListener('click', () => this.show());
    const cont = el('button', 'arm-btn is-unlock', 'CONTINUE');
    cont.type = 'button';
    cont.addEventListener('click', () => this.close());
    actions.append(toArmory, cont);
    scroll.appendChild(actions);

    this.panel.appendChild(scroll);
  }
}
