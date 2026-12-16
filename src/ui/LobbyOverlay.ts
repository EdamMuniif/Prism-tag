import type { EventBus } from '../core/EventBus';
import type { MatchMode, PlayerInfo } from '../net/Transport';
import { WEAPONS } from '../weapons/WeaponCatalog';

export interface LobbyView {
  mode: MatchMode;
  role: 'host' | 'guest' | null;
  code: string;
  players: PlayerInfo[];
  myId: string;
  equal: boolean;
  joinUrl: string;
  status: string;
}

const MODES: { id: MatchMode; label: string; slots: number }[] = [
  { id: 'solo', label: 'SOLO WAVE', slots: 1 },
  { id: 'ffa', label: 'FREE FOR ALL', slots: 4 },
  { id: 'squad', label: 'SQUAD CLASH', slots: 6 },
];

/** Frosted-glass Play & Squad lobby: mode tabs, room code + QR, roster, SWITCH TEAM, EQUAL STATS. */
export class LobbyOverlay {
  private root: HTMLElement;
  private qrFor = '';

  constructor(parent: HTMLElement, private bus: EventBus) {
    this.root = document.createElement('div');
    this.root.id = 'lobby';
    this.root.className = 'hidden';
    this.root.innerHTML = `
      <div class="lcard panel">
        <div class="lhead"><div class="ltabs" id="lTabs"></div><button class="btn" id="lArmory">ARMORY</button></div>
        <div class="lbody">
          <div class="lleft">
            <div class="lcode hidden" id="lCodeBox"><span class="cap">ROOM</span><b id="lCode"></b></div>
            <div class="lslots" id="lSlots"></div>
            <div class="lload">
              <label>PRIMARY<select id="lPri"></select></label>
              <label>SECONDARY<select id="lSec"></select></label>
              <label>GADGET<select id="lGad"><option value="cryo">CRYO PULSE</option><option value="orb">FLASH-ORB</option></select></label>
            </div>
          </div>
          <div class="lright">
            <div id="lIdle" class="lgrid">
              <button class="btn primary block" id="lSolo">START SOLO</button>
              <button class="btn primary block" id="lHost">HOST ROOM</button>
              <div class="ljoin"><input id="lJoinIn" maxlength="4" placeholder="CODE" autocomplete="off" autocapitalize="characters" spellcheck="false"><button class="btn" id="lJoin">JOIN</button></div>
            </div>
            <div id="lRoom" class="lgrid hidden">
              <img id="lQr" class="lqr" alt="QR join code" />
              <div class="lurl" id="lUrl"></div>
              <button class="btn block" id="lTeam">SWITCH TEAM</button>
              <div class="toggle" id="lEqualRow"><span>EQUAL STATS</span><button class="btn on" id="lEqual">OFF</button></div>
              <button class="btn hot block" id="lStart">START MATCH</button>
              <button class="btn block" id="lLeave">LEAVE ROOM</button>
            </div>
            <div class="lstatus" id="lStatus"></div>
          </div>
        </div>
        <div class="lhint">Everyone must lock the arena origin on the <b>same floor spot</b>, facing the <b>same direction</b>.</div>
      </div>`;
    parent.appendChild(this.root);
    const q = <T extends HTMLElement>(id: string) => this.root.querySelector('#' + id) as T;
    q('lArmory').addEventListener('click', () => this.bus.emit('lobby:armory'));
    q('lSolo').addEventListener('click', () => this.bus.emit('lobby:start'));
    q('lHost').addEventListener('click', () => this.bus.emit('lobby:host'));
    q('lJoin').addEventListener('click', () => this.bus.emit('lobby:join', { code: q<HTMLInputElement>('lJoinIn').value }));
    q('lTeam').addEventListener('click', () => this.bus.emit('lobby:team'));
    q('lEqual').addEventListener('click', () => this.bus.emit('lobby:equal', { on: q('lEqual').textContent === 'OFF' }));
    q('lStart').addEventListener('click', () => this.bus.emit('lobby:start'));
    q('lLeave').addEventListener('click', () => this.bus.emit('lobby:leave'));
    for (const id of ['lPri', 'lSec']) {
      const sel = q<HTMLSelectElement>(id);
      WEAPONS.forEach((w, i) => sel.add(new Option(w.id, String(i))));
    }
    q<HTMLSelectElement>('lSec').value = '1';
    for (const id of ['lPri', 'lSec', 'lGad']) {
      q(id).addEventListener('change', () => this.emitLoadout());
    }
    q<HTMLInputElement>('lJoinIn').addEventListener('input', (e) => {
      const el = e.target as HTMLInputElement;
      el.value = el.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
    });
  }

  private emitLoadout(): void {
    const g = this.q<HTMLSelectElement>('lGad').value as 'cryo' | 'orb';
    this.bus.emit('lobby:loadout', {
      primary: Number(this.q<HTMLSelectElement>('lPri').value),
      secondary: Number(this.q<HTMLSelectElement>('lSec').value),
      gadget: g,
    });
  }

  setLoadout(primary: number, secondary: number, gadget: 'cryo' | 'orb'): void {
    this.q<HTMLSelectElement>('lPri').value = String(primary);
    this.q<HTMLSelectElement>('lSec').value = String(secondary);
    this.q<HTMLSelectElement>('lGad').value = gadget;
  }

  private q<T extends HTMLElement>(id: string): T {
    return this.root.querySelector('#' + id) as T;
  }

  show(): void {
    this.root.classList.remove('hidden');
  }
  hide(): void {
    this.root.classList.add('hidden');
  }
  get visible(): boolean {
    return !this.root.classList.contains('hidden');
  }

  setJoinCode(code: string): void {
    this.q<HTMLInputElement>('lJoinIn').value = code;
  }

  setStatus(text: string): void {
    this.q('lStatus').textContent = text;
  }

  render(v: LobbyView): void {
    const inRoom = v.role !== null;
    const tabs = this.q('lTabs');
    tabs.innerHTML = '';
    for (const m of MODES) {
      const b = document.createElement('button');
      b.className = 'ltab' + (m.id === v.mode ? ' on' : '');
      b.textContent = m.label;
      // guests follow the host; only idle players and the host can change mode
      if (v.role === 'guest') b.setAttribute('disabled', '');
      b.addEventListener('click', () => this.bus.emit('lobby:mode', { mode: m.id }));
      tabs.appendChild(b);
    }

    this.q('lIdle').classList.toggle('hidden', inRoom);
    this.q('lRoom').classList.toggle('hidden', !inRoom);
    this.q('lSolo').classList.toggle('hidden', v.mode !== 'solo');
    this.q('lHost').classList.toggle('hidden', v.mode === 'solo');
    this.q('lJoin').parentElement!.classList.toggle('hidden', v.mode === 'solo');
    this.q('lCodeBox').classList.toggle('hidden', !inRoom);
    this.q('lCode').textContent = v.code;

    const slotsN = MODES.find((m) => m.id === v.mode)!.slots;
    const slots = this.q('lSlots');
    slots.innerHTML = '';
    if (v.mode === 'solo') {
      slots.innerHTML = '<div class="lsolo">Hold off waves of hover drones. Place cover, dodge the pink sights, beat your best wave.</div>';
    } else {
      for (let i = 0; i < slotsN; i++) {
        const p = v.players[i];
        const d = document.createElement('div');
        d.className = 'lslot' + (p ? ' full' : '') + (p?.id === v.myId ? ' me' : '');
        if (v.mode === 'squad') d.classList.add(i < 3 ? 'a' : 'b');
        d.textContent = p ? p.name + (p.id === v.myId ? ' (YOU)' : '') + (v.mode === 'squad' ? (p.team === 0 ? ' · ALPHA' : ' · BRAVO') : '') : '+ OPEN';
        slots.appendChild(d);
      }
    }

    const host = v.role === 'host';
    this.q('lTeam').classList.toggle('hidden', v.mode !== 'squad');
    this.q('lEqualRow').classList.toggle('hidden', !inRoom);
    const eq = this.q('lEqual');
    eq.textContent = v.equal ? 'ON' : 'OFF';
    eq.classList.toggle('on', v.equal);
    eq.toggleAttribute('disabled', !host);
    const start = this.q('lStart');
    start.classList.toggle('hidden', !host);
    start.toggleAttribute('disabled', v.players.length < 2);
    start.textContent = v.players.length < 2 ? 'WAITING FOR PLAYERS' : 'START MATCH';

    this.q('lUrl').textContent = inRoom ? v.joinUrl : '';
    if (inRoom && this.qrFor !== v.joinUrl) {
      this.qrFor = v.joinUrl;
      void import('qrcode')
        .then((m) => m.toDataURL(v.joinUrl, { margin: 1, width: 150, color: { dark: '#0c1424', light: '#ffffff' } }))
        .then((url) => ((this.q('lQr') as HTMLImageElement).src = url))
        .catch(() => undefined);
    }
    if (!inRoom) this.qrFor = '';
    this.setStatus(v.status);
  }
}
