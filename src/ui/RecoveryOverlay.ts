export interface RecoveryButton {
  label: string;
  primary?: boolean;
  onClick: () => void;
}

/**
 * Phase 7 recovery UI: a blocking card for failures the player can act on (camera blocked, connection lost)
 * plus a small non-blocking warning strip (low light, tracking lost, low battery).
 */
export class RecoveryOverlay {
  private card: HTMLElement;
  private strip: HTMLElement;
  private warnKey = '';

  constructor(parent: HTMLElement) {
    this.card = document.createElement('div');
    this.card.id = 'recover';
    this.card.className = 'hidden';
    parent.appendChild(this.card);
    this.strip = document.createElement('div');
    this.strip.id = 'warnstrip';
    this.strip.className = 'hidden passive';
    parent.appendChild(this.strip);
  }

  get visible(): boolean {
    return !this.card.classList.contains('hidden');
  }

  show(opts: { title: string; text: string; buttons?: RecoveryButton[] }): void {
    this.card.innerHTML = '';
    const panel = document.createElement('div');
    panel.className = 'panel rcard';
    const h = document.createElement('h2');
    h.textContent = opts.title;
    const p = document.createElement('p');
    p.textContent = opts.text;
    panel.append(h, p);
    if (opts.buttons?.length) {
      const row = document.createElement('div');
      row.className = 'rbtns';
      for (const b of opts.buttons) {
        const btn = document.createElement('button');
        btn.className = 'btn' + (b.primary ? ' primary' : '');
        btn.textContent = b.label;
        btn.addEventListener('click', b.onClick);
        row.appendChild(btn);
      }
      panel.appendChild(row);
    }
    this.card.appendChild(panel);
    this.card.classList.remove('hidden');
  }

  hide(): void {
    this.card.classList.add('hidden');
  }

  /** Non-blocking warning strip. Pass null to clear. Cheap to call every frame (dirty-checked). */
  warn(text: string | null): void {
    const key = text ?? '';
    if (key === this.warnKey) return;
    this.warnKey = key;
    this.strip.textContent = key;
    this.strip.classList.toggle('hidden', !text);
  }
}
