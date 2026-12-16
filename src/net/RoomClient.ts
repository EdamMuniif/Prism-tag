import { MAX_PLAYERS_PER_ROOM } from '../core/GameConfig';
import type { WallData } from '../xr/ArenaBuilder';
import {
  LocalTransport,
  PeerTransport,
  type Cosmetics,
  type MatchMode,
  type NetMsg,
  type PlayerInfo,
  type Transport,
} from './Transport';

export const TARGET_TAGS = 10;
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I
const MAX_BY_MODE: Record<MatchMode, number> = { solo: 1, ffa: 4, squad: MAX_PLAYERS_PER_ROOM };

export function makeCode(): string {
  let s = '';
  for (let i = 0; i < 4; i++) s += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
  return s;
}
export function normalizeCode(s: string): string {
  return s.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
}

export interface RoomEvents {
  onRoster?: () => void;
  onStart?: () => void;
  onBarriers?: (walls: WallData[]) => void;
  onGo?: () => void;
  onPose?: (id: string, m: Extract<NetMsg, { t: 'POSE' }>) => void;
  onShot?: (id: string, m: Extract<NetMsg, { t: 'SHOT' }>) => void;
  onHit?: (from: string, dmg: number, shred: boolean) => void;
  onPad?: (i: number) => void;
  onFlash?: (from: string, p: [number, number, number]) => void;
  onScore?: () => void;
  onEnd?: (winner: string) => void;
  onPeerLeft?: (id: string) => void;
  onHostLeft?: () => void;
  onKicked?: (reason: string) => void;
}

/**
 * Lobby + relay + scoring. Star topology: the host owns the roster, relays everything and
 * counts tags (so the scoreboard has one authority). Hits are decided on the SHOOTER's client.
 */
export class RoomClient {
  role: 'host' | 'guest' | null = null;
  code = '';
  mode: MatchMode = 'ffa';
  equal = false;
  players: PlayerInfo[] = [];
  myId = '';
  scores: Record<string, number> = {};
  teamScores: [number, number] = [0, 0];
  live = false; // match running
  private started = false; // host pressed START: the room is closed to newcomers
  private gen = 0; // bumps on leave() so an in-flight join() can tell it was cancelled
  private joinTimer = 0;
  ev: RoomEvents = {};
  private tr: Transport | null = null;
  private cancelJoin: (() => void) | null = null;
  myCos: Cosmetics | undefined;

  constructor(
    private getWalls: () => WallData[],
    private useLocal: boolean,
  ) {}

  get me(): PlayerInfo | undefined {
    return this.players.find((p) => p.id === this.myId);
  }
  get connected(): boolean {
    return this.tr !== null;
  }
  playerName(id: string): string {
    return this.players.find((p) => p.id === id)?.name ?? '???';
  }

  // ---------- lifecycle ----------
  private bind(tr: Transport): void {
    this.tr = tr;
    tr.onMessage = (from, msg) => this.handle(from, msg);
    tr.onPeer = (id, up) => this.peerChange(id, up);
  }

  async host(mode: MatchMode): Promise<string> {
    this.leave();
    this.mode = mode;
    let lastErr: unknown = null;
    for (let i = 0; i < 6; i++) {
      const tr = this.useLocal ? new LocalTransport() : new PeerTransport();
      const code = makeCode();
      try {
        await tr.open('host', code);
        this.bind(tr);
        this.role = 'host';
        this.code = code;
        this.myId = tr.myId;
        this.players = [{ id: 'host', name: 'HOST', team: 0, slot: 0, cos: this.myCos }];
        this.resetScores();
        this.ev.onRoster?.();
        return code;
      } catch (e) {
        lastErr = e;
        tr.close();
        if ((e as Error).message !== 'CODE TAKEN') break;
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error('COULD NOT HOST');
  }

  async join(code: string): Promise<void> {
    this.leave();
    const g = this.gen;
    const tr = this.useLocal ? new LocalTransport() : new PeerTransport();
    try {
      await tr.open('guest', code);
    } catch (e) {
      tr.close(); // do not leave a live Peer / channel behind
      throw e;
    }
    if (g !== this.gen) {
      tr.close();
      throw new Error('CANCELLED');
    }
    this.bind(tr);
    this.role = 'guest';
    this.code = code;
    this.myId = tr.myId;
    tr.send({ t: 'HELLO', name: 'PILOT', cos: this.myCos });
    // wait for the roster so "joined" really means joined
    const prev = this.ev.onRoster;
    try {
      await new Promise<void>((res, rej) => {
        this.joinTimer = window.setTimeout(() => rej(new Error('NO ANSWER FROM HOST')), 6000);
        this.ev.onRoster = () => {
          clearTimeout(this.joinTimer);
          res();
        };
        this.cancelJoin = () => rej(new Error('CANCELLED'));
      });
    } finally {
      clearTimeout(this.joinTimer);
      this.ev.onRoster = prev;
      this.cancelJoin = null;
    }
    prev?.();
  }

  leave(): void {
    this.gen++;
    clearTimeout(this.joinTimer);
    this.cancelJoin?.();
    // detach first: closing a transport can fire disconnect callbacks that must not look like "host left"
    const t = this.tr;
    this.tr = null;
    this.role = null;
    this.started = false;
    if (t) {
      t.onPeer = () => {};
      t.onMessage = () => {};
      t.close();
    }
    this.code = '';
    this.players = [];
    this.live = false;
    this.resetScores();
  }

  private resetScores(): void {
    this.scores = {};
    this.teamScores = [0, 0];
  }

  // ---------- host controls ----------
  setMode(mode: MatchMode): void {
    if (this.role !== 'host') return;
    this.mode = mode;
    if (mode === 'squad') this.balanceTeams();
    this.broadcastRoster();
  }

  /** Tell the room what I have equipped (call whenever it changes, and before joining). */
  setCosmetics(cos: Cosmetics): void {
    this.myCos = cos;
    if (!this.tr) return;
    if (this.role === 'host') {
      const me = this.players.find((p) => p.id === 'host');
      if (me) me.cos = cos;
      this.broadcastRoster();
    } else this.tr.send({ t: 'COS', cos });
  }

  setEqual(on: boolean): void {
    if (this.role !== 'host') return;
    this.equal = on;
    this.broadcastRoster();
  }

  switchTeam(): void {
    if (this.mode !== 'squad') return;
    if (this.role === 'host') this.toggleTeam('host');
    else this.tr?.send({ t: 'TEAM' });
  }

  start(): void {
    if (this.role !== 'host') return;
    this.live = false;
    this.started = true;
    this.resetScores();
    this.tr?.send({ t: 'START' });
  }

  go(): void {
    if (this.role !== 'host') return;
    this.live = true;
    this.tr?.send({ t: 'GO' });
  }

  sendBarriers(): void {
    if (this.role === 'host') this.tr?.send({ t: 'BARRIERS', walls: this.getWalls() });
  }

  // ---------- gameplay messages ----------
  // Messages the host originates must carry `from: 'host'`; for guests the host stamps it when relaying.
  private get stamp(): { from?: string } {
    return this.role === 'host' ? { from: 'host' } : {};
  }
  sendPose(p: [number, number, number], yaw: number, alive: boolean): void {
    this.tr?.send({ t: 'POSE', p, yaw, alive, ...this.stamp }, { fast: true });
  }
  sendShot(w: string, o: [number, number, number], d: [number, number, number]): void {
    this.tr?.send({ t: 'SHOT', w, o, d, ...this.stamp });
  }
  sendHit(to: string, dmg: number, shred = false): void {
    if (to === this.myId) return;
    // the host addresses the victim directly; a guest sends to the host, which forwards to `to`
    this.tr?.send({ t: 'HIT', to, dmg, shred, ...this.stamp }, this.role === 'host' ? { to } : undefined);
  }
  sendPad(i: number): void {
    this.tr?.send({ t: 'PAD', i, ...this.stamp });
  }
  sendFlash(p: [number, number, number]): void {
    this.tr?.send({ t: 'FLASH', p, ...this.stamp });
  }
  sendTagged(by: string): void {
    if (this.role === 'host') this.registerTag(by, 'host');
    else this.tr?.send({ t: 'TAGGED', by });
  }

  // ---------- internals ----------
  private peerChange(id: string, up: boolean): void {
    if (this.role === 'host') {
      if (!up) {
        this.players = this.players.filter((p) => p.id !== id);
        delete this.scores[id];
        this.ev.onPeerLeft?.(id);
        this.broadcastRoster();
      }
      // joins are handled when HELLO arrives
    } else if (!up && id === 'host') {
      this.ev.onHostLeft?.();
    }
  }

  private broadcastRoster(): void {
    this.tr?.send({ t: 'ROSTER', players: this.players, mode: this.mode, equal: this.equal });
    this.ev.onRoster?.();
  }

  private balanceTeams(): void {
    this.players.forEach((p, i) => (p.team = (i % 2) as 0 | 1));
  }

  private toggleTeam(id: string): void {
    const p = this.players.find((x) => x.id === id);
    if (!p) return;
    const to: 0 | 1 = p.team === 0 ? 1 : 0;
    if (this.players.filter((x) => x.team === to).length >= MAX_PLAYERS_PER_ROOM / 2) return;
    p.team = to;
    this.broadcastRoster();
  }

  private relay(from: string, msg: NetMsg, fast = false): void {
    this.tr?.send({ ...msg, from } as NetMsg, { except: from, fast });
  }

  private handle(from: string, msg: NetMsg): void {
    if (this.role === 'host') this.hostHandle(from, msg);
    else this.guestHandle(msg);
  }

  private hostHandle(from: string, msg: NetMsg): void {
    switch (msg.t) {
      case 'HELLO': {
        if (this.players.some((p) => p.id === from)) break;
        if (this.started || this.live) {
          this.tr?.send({ t: 'KICK', reason: 'MATCH IN PROGRESS' }, { to: from });
          break;
        }
        if (this.players.length >= MAX_BY_MODE[this.mode]) {
          this.tr?.send({ t: 'KICK', reason: 'ROOM FULL' }, { to: from });
          break;
        }
        const slot = [0, 1, 2, 3, 4, 5].find((s) => !this.players.some((p) => p.slot === s)) ?? this.players.length;
        const team = (this.mode === 'squad' ? slot % 2 : 0) as 0 | 1;
        this.players.push({ id: from, name: 'PILOT-' + slot, team, slot, cos: msg.cos });
        this.broadcastRoster();
        this.tr?.send({ t: 'BARRIERS', walls: this.getWalls() }, { to: from });
        break;
      }
      case 'TEAM':
        if (this.mode === 'squad') this.toggleTeam(from);
        break;
      case 'COS': {
        const p = this.players.find((x) => x.id === from);
        if (p) {
          p.cos = msg.cos;
          this.broadcastRoster();
        }
        break;
      }
      case 'POSE':
        this.ev.onPose?.(from, { ...msg, from });
        this.relay(from, msg, true);
        break;
      case 'SHOT':
        this.ev.onShot?.(from, { ...msg, from });
        this.relay(from, msg);
        break;
      case 'HIT':
        if (msg.to === 'host') this.ev.onHit?.(from, msg.dmg, !!msg.shred);
        else this.tr?.send({ ...msg, from }, { to: msg.to });
        break;
      case 'PAD':
        this.ev.onPad?.(msg.i);
        this.relay(from, msg);
        break;
      case 'FLASH':
        this.ev.onFlash?.(from, msg.p);
        this.relay(from, msg);
        break;
      case 'TAGGED':
        this.registerTag(msg.by, from);
        break;
      default:
        break;
    }
  }

  private guestHandle(msg: NetMsg): void {
    switch (msg.t) {
      case 'ROSTER':
        this.players = msg.players;
        this.mode = msg.mode;
        this.equal = msg.equal;
        this.ev.onRoster?.();
        break;
      case 'START':
        this.live = false;
        this.resetScores();
        this.ev.onStart?.();
        break;
      case 'BARRIERS':
        this.ev.onBarriers?.(msg.walls);
        break;
      case 'GO':
        this.live = true;
        this.ev.onGo?.();
        break;
      case 'POSE':
        if (msg.from) this.ev.onPose?.(msg.from, msg);
        break;
      case 'SHOT':
        if (msg.from) this.ev.onShot?.(msg.from, msg);
        break;
      case 'HIT':
        if (msg.to === this.myId) this.ev.onHit?.(msg.from ?? '', msg.dmg, !!msg.shred);
        break;
      case 'PAD':
        this.ev.onPad?.(msg.i);
        break;
      case 'FLASH':
        if (msg.from) this.ev.onFlash?.(msg.from, msg.p);
        break;
      case 'SCORE':
        this.scores = msg.scores;
        this.teamScores = msg.teams;
        this.ev.onScore?.();
        break;
      case 'END':
        this.scores = msg.scores;
        this.teamScores = msg.teams;
        this.live = false;
        this.ev.onScore?.();
        this.ev.onEnd?.(msg.winner);
        break;
      case 'KICK':
        this.ev.onKicked?.(msg.reason);
        break;
      default:
        break;
    }
  }

  /** Host only: a victim reported `killer`; score it and decide whether the match is over. */
  private registerTag(killer: string, victim: string): void {
    if (!this.live || killer === victim) return;
    const k = this.players.find((p) => p.id === killer);
    if (!k) return;
    this.scores[killer] = (this.scores[killer] ?? 0) + 1;
    if (this.mode === 'squad') this.teamScores[k.team]++;
    const payload = { scores: this.scores, teams: this.teamScores };
    this.tr?.send({ t: 'SCORE', ...payload });
    this.ev.onScore?.();
    const top = this.mode === 'squad' ? Math.max(...this.teamScores) : Math.max(...Object.values(this.scores));
    if (top >= TARGET_TAGS) {
      const winner =
        this.mode === 'squad'
          ? this.teamScores[0] >= TARGET_TAGS
            ? 'ALPHA'
            : 'BRAVO'
          : this.playerName(killer);
      this.live = false;
      this.tr?.send({ t: 'END', winner, ...payload });
      this.ev.onEnd?.(winner);
    }
  }
}
