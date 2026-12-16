import type { DataConnection, Peer } from 'peerjs';
import type { WallData } from '../xr/ArenaBuilder';

export type MatchMode = 'solo' | 'ffa' | 'squad';
export interface PlayerInfo {
  id: string; // 'host' for the host, the PeerJS id (or local id) for guests
  name: string;
  team: 0 | 1;
  slot: number;
  /** equipped cosmetics, shown to whoever this player tags */
  cos?: Cosmetics;
}
export interface Cosmetics {
  colorway: string;
  crest: string;
  dissolve: string;
}
type V3 = [number, number, number];

/** Everything that crosses the wire. `from` is stamped by the host when it relays. */
export type NetMsg =
  | { t: 'HELLO'; name: string; cos?: Cosmetics }
  | { t: 'COS'; cos: Cosmetics }
  | { t: 'ROSTER'; players: PlayerInfo[]; mode: MatchMode; equal: boolean }
  | { t: 'TEAM' }
  | { t: 'START' }
  | { t: 'BARRIERS'; walls: WallData[] }
  | { t: 'GO' }
  | { t: 'POSE'; p: V3; yaw: number; alive: boolean; from?: string }
  | { t: 'SHOT'; w: string; o: V3; d: V3; from?: string }
  | { t: 'HIT'; to: string; dmg: number; shred?: boolean; from?: string }
  | { t: 'PAD'; i: number; from?: string }
  | { t: 'FLASH'; p: V3; from?: string }
  | { t: 'TAGGED'; by: string }
  | { t: 'SCORE'; scores: Record<string, number>; teams: [number, number] }
  | { t: 'END'; winner: string; scores: Record<string, number>; teams: [number, number] }
  | { t: 'KICK'; reason: string };

export interface SendOpts {
  to?: string; // host only: one peer
  except?: string; // host only: everyone but this peer
  fast?: boolean; // unreliable channel when available (transforms)
}

export interface Transport {
  myId: string;
  isHost: boolean;
  onMessage: (from: string, msg: NetMsg) => void;
  onPeer: (id: string, up: boolean) => void;
  open(role: 'host' | 'guest', code: string): Promise<void>;
  send(msg: NetMsg, opts?: SendOpts): void;
  close(): void;
}

const ID_PREFIX = 'prismtag-';

// ---------------------------------------------------------------------------------------------
// Real network: PeerJS (WebRTC data channels). Star topology: guests only talk to the host.
// Host peer id is derived from the room code, so no registry server is needed.
// Each guest opens a reliable channel ('rel') and an unreliable one ('fast') for 25 Hz transforms.
// ---------------------------------------------------------------------------------------------
export class PeerTransport implements Transport {
  myId = '';
  isHost = false;
  onMessage: (from: string, msg: NetMsg) => void = () => {};
  onPeer: (id: string, up: boolean) => void = () => {};
  private peer: Peer | null = null;
  private conns = new Map<string, { rel?: DataConnection; fast?: DataConnection }>();
  private gRel?: DataConnection;
  private gFast?: DataConnection;

  async open(role: 'host' | 'guest', code: string): Promise<void> {
    const { Peer } = await import('peerjs');
    this.isHost = role === 'host';
    const peer = this.isHost ? new Peer(ID_PREFIX + code, { debug: 0 }) : new Peer({ debug: 0 });
    this.peer = peer;
    await new Promise<void>((res, rej) => {
      const t = setTimeout(() => rej(new Error('SIGNALING TIMEOUT')), 10000);
      peer.on('open', (id) => {
        clearTimeout(t);
        this.myId = this.isHost ? 'host' : id;
        res();
      });
      peer.on('error', (e) => {
        clearTimeout(t);
        rej(new Error(e.type === 'unavailable-id' ? 'CODE TAKEN' : 'NETWORK ERROR: ' + e.type));
      });
    });
    peer.on('error', (e) => console.warn('[PRISM net]', e.type));

    if (this.isHost) {
      peer.on('connection', (c) => this.accept(c));
      return;
    }
    const target = ID_PREFIX + code;
    const rel = peer.connect(target, { label: 'rel', reliable: true, serialization: 'json' });
    const fast = peer.connect(target, { label: 'fast', reliable: false, serialization: 'json' });
    await new Promise<void>((res, rej) => {
      const t = setTimeout(() => rej(new Error('ROOM NOT FOUND')), 9000);
      rel.on('open', () => {
        clearTimeout(t);
        res();
      });
      peer.on('error', (e) => {
        if (e.type === 'peer-unavailable') {
          clearTimeout(t);
          rej(new Error('ROOM NOT FOUND'));
        }
      });
    });
    this.gRel = rel;
    this.gFast = fast;
    rel.on('data', (d) => this.onMessage('host', d as NetMsg));
    fast.on('data', (d) => this.onMessage('host', d as NetMsg));
    rel.on('close', () => this.onPeer('host', false));
  }

  private accept(c: DataConnection): void {
    const entry = this.conns.get(c.peer) ?? {};
    const fastCh = c.label === 'fast';
    if (fastCh) entry.fast = c;
    else entry.rel = c;
    this.conns.set(c.peer, entry);
    c.on('open', () => {
      if (!fastCh) this.onPeer(c.peer, true);
    });
    c.on('data', (d) => this.onMessage(c.peer, d as NetMsg));
    c.on('close', () => {
      if (fastCh) return;
      this.conns.delete(c.peer);
      this.onPeer(c.peer, false);
    });
  }

  send(msg: NetMsg, opts: SendOpts = {}): void {
    const pick = (e?: { rel?: DataConnection; fast?: DataConnection }) =>
      opts.fast && e?.fast?.open ? e.fast : e?.rel?.open ? e.rel : undefined;
    if (!this.isHost) {
      const c = opts.fast && this.gFast?.open ? this.gFast : this.gRel;
      if (c?.open) c.send(msg);
      return;
    }
    if (opts.to) {
      pick(this.conns.get(opts.to))?.send(msg);
      return;
    }
    for (const [id, e] of this.conns) if (id !== opts.except) pick(e)?.send(msg);
  }

  close(): void {
    this.peer?.destroy();
    this.peer = null;
    this.conns.clear();
  }
}

// ---------------------------------------------------------------------------------------------
// Same-browser testing: BroadcastChannel between tabs. Force with ?net=local. No internet needed.
// ---------------------------------------------------------------------------------------------
interface Env {
  from: string;
  to?: string; // undefined / 'all' = everyone, otherwise one id
  kind?: 'hello' | 'ack' | 'bye';
  msg?: NetMsg;
}

export class LocalTransport implements Transport {
  myId = '';
  isHost = false;
  onMessage: (from: string, msg: NetMsg) => void = () => {};
  onPeer: (id: string, up: boolean) => void = () => {};
  private ch: BroadcastChannel | null = null;
  private seen = new Set<string>();
  private onUnload = () => this.close();

  async open(role: 'host' | 'guest', code: string): Promise<void> {
    this.isHost = role === 'host';
    this.myId = this.isHost ? 'host' : 'g' + Math.random().toString(36).slice(2, 8);
    const ch = new BroadcastChannel('prism-room-' + code);
    this.ch = ch;
    window.addEventListener('beforeunload', this.onUnload);

    if (this.isHost) {
      // refuse a code that already has a live host
      const taken = await new Promise<boolean>((res) => {
        const probe = new BroadcastChannel('prism-room-' + code);
        const t = setTimeout(() => {
          probe.close();
          res(false);
        }, 350);
        probe.onmessage = (e: MessageEvent<Env>) => {
          if (e.data.kind === 'ack') {
            clearTimeout(t);
            probe.close();
            res(true);
          }
        };
        probe.postMessage({ from: 'probe', kind: 'hello' } satisfies Env);
      });
      if (taken) throw new Error('CODE TAKEN');
    }

    ch.onmessage = (e: MessageEvent<Env>) => {
      const env = e.data;
      if (env.from === this.myId) return;
      if (this.isHost) {
        if (env.kind === 'hello') {
          ch.postMessage({ from: this.myId, to: env.from, kind: 'ack' } satisfies Env);
          if (env.from !== 'probe' && !this.seen.has(env.from)) {
            this.seen.add(env.from);
            this.onPeer(env.from, true);
          }
          return;
        }
        if (env.kind === 'bye') {
          this.seen.delete(env.from);
          this.onPeer(env.from, false);
          return;
        }
        if (env.msg && env.to === 'host') this.onMessage(env.from, env.msg);
      } else {
        if (env.kind === 'bye' && env.from === 'host') {
          this.onPeer('host', false);
          return;
        }
        if (env.msg && env.from === 'host' && (!env.to || env.to === 'all' || env.to === this.myId)) {
          this.onMessage('host', env.msg);
        }
      }
    };

    if (!this.isHost) {
      await new Promise<void>((res, rej) => {
        const t = setTimeout(() => rej(new Error('ROOM NOT FOUND')), 2500);
        const prev = ch.onmessage;
        ch.onmessage = (e: MessageEvent<Env>) => {
          if (e.data.kind === 'ack' && e.data.to === this.myId) {
            clearTimeout(t);
            ch.onmessage = prev;
            res();
          }
        };
        ch.postMessage({ from: this.myId, kind: 'hello' } satisfies Env);
      });
    }
  }

  send(msg: NetMsg, opts: SendOpts = {}): void {
    if (!this.ch) return;
    const env: Env = this.isHost
      ? { from: this.myId, to: opts.to ?? 'all', msg }
      : { from: this.myId, to: 'host', msg };
    if (this.isHost && opts.except) {
      // BroadcastChannel has no per-peer filter: deliver to everyone but `except` by addressing each peer
      for (const id of this.seen) if (id !== opts.except) this.ch.postMessage({ ...env, to: id });
      return;
    }
    this.ch.postMessage(env);
  }

  close(): void {
    window.removeEventListener('beforeunload', this.onUnload);
    this.ch?.postMessage({ from: this.myId, kind: 'bye' } satisfies Env);
    this.ch?.close();
    this.ch = null;
  }
}
