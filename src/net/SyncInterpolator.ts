import * as THREE from 'three';
import { COLORS } from '../core/GameConfig';
import type { HitTarget, TracerSystem } from '../weapons/TracerSystem';
import type { MatchMode, PlayerInfo } from './Transport';

const INTERP_DELAY_MS = 100; // render remote players slightly in the past so 25 Hz updates look smooth
const STALE_MS = 2500;

interface Sample {
  t: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  alive: boolean;
}

/** Buffers 25 Hz pose updates per remote player and samples them at (now - delay). */
export class SyncInterpolator {
  private buf = new Map<string, Sample[]>();

  push(id: string, p: [number, number, number], yaw: number, alive: boolean, now: number): void {
    let b = this.buf.get(id);
    if (!b) this.buf.set(id, (b = []));
    b.push({ t: now, x: p[0], y: p[1], z: p[2], yaw, alive });
    if (b.length > 8) b.shift();
  }

  remove(id: string): void {
    this.buf.delete(id);
  }

  clear(): void {
    this.buf.clear();
  }

  sample(id: string, now: number): Sample | null {
    const b = this.buf.get(id);
    if (!b || !b.length) return null;
    if (now - b[b.length - 1].t > STALE_MS) return null;
    const t = now - INTERP_DELAY_MS;
    if (t <= b[0].t) return b[0];
    for (let i = b.length - 1; i > 0; i--) {
      if (b[i - 1].t <= t) {
        const a = b[i - 1];
        const c = b[i];
        const k = Math.min(1, Math.max(0, (t - a.t) / Math.max(1, c.t - a.t)));
        let dy = c.yaw - a.yaw;
        dy = Math.atan2(Math.sin(dy), Math.cos(dy));
        return {
          t,
          x: a.x + (c.x - a.x) * k,
          y: a.y + (c.y - a.y) * k,
          z: a.z + (c.z - a.z) * k,
          yaw: a.yaw + dy * k,
          alive: c.alive,
        };
      }
    }
    return b[b.length - 1];
  }
}

interface Avatar {
  id: string;
  group: THREE.Group;
  body: THREE.Vector3; // live HitTarget centres (Arena Local)
  head: THREE.Vector3;
  enemy: boolean;
  visible: boolean;
  targets: HitTarget[];
}

const SLOT_COLORS = [COLORS.cyan, COLORS.magenta, COLORS.lime, 0xffa030, 0xb070ff, 0xffffff];

/** Low-poly stand-ins for the other phones, driven by SyncInterpolator. Everything is Arena Local. */
export class RemoteAvatars {
  readonly interp = new SyncInterpolator();
  private avatars = new Map<string, Avatar>();
  private bodyGeo = new THREE.CylinderGeometry(0.16, 0.2, 0.7, 8);
  private headGeo = new THREE.IcosahedronGeometry(0.14, 0);
  private ringGeo = new THREE.TorusGeometry(0.34, 0.015, 4, 14);
  private nose = new THREE.ConeGeometry(0.05, 0.16, 4);

  constructor(
    private arenaRoot: THREE.Object3D,
    private tracer: TracerSystem,
    private onHitRemote: (id: string, dmg: number, shred: boolean) => void,
  ) {
    this.ringGeo.rotateX(Math.PI / 2);
    this.nose.rotateX(-Math.PI / 2);
  }

  /** Rebuild avatars from the roster. `myId` / my team decide who is an enemy (no friendly fire in squads). */
  setPlayers(players: PlayerInfo[], myId: string, mode: MatchMode): void {
    const mine = players.find((p) => p.id === myId);
    const keep = new Set<string>();
    for (const p of players) {
      if (p.id === myId) continue;
      keep.add(p.id);
      const enemy = mode !== 'squad' || !mine || p.team !== mine.team;
      const color = mode === 'squad' ? (p.team === 0 ? COLORS.cyan : COLORS.magenta) : SLOT_COLORS[p.slot % SLOT_COLORS.length];
      const a = this.avatars.get(p.id) ?? this.create(p.id);
      a.enemy = enemy;
      a.group.traverse((o) => {
        const m = (o as THREE.Mesh).material as THREE.MeshBasicMaterial | undefined;
        if (m && 'color' in m && o.userData.tint) m.color.setHex(color);
      });
    }
    for (const id of [...this.avatars.keys()]) if (!keep.has(id)) this.remove(id);
  }

  private create(id: string): Avatar {
    const group = new THREE.Group();
    const mk = (geo: THREE.BufferGeometry, op: number) => {
      const m = new THREE.Mesh(
        geo,
        new THREE.MeshBasicMaterial({ color: COLORS.cyan, transparent: true, opacity: op, blending: THREE.AdditiveBlending, depthWrite: false }),
      );
      m.userData.tint = true;
      return m;
    };
    const body = mk(this.bodyGeo, 0.55);
    body.position.y = -0.5;
    const head = mk(this.headGeo, 0.85);
    const ring = mk(this.ringGeo, 0.9);
    ring.position.y = -0.85;
    const nose = mk(this.nose, 0.95);
    nose.position.set(0, 0, -0.18);
    group.add(body, head, ring, nose);
    group.visible = false;
    this.arenaRoot.add(group);

    const av: Avatar = {
      id,
      group,
      body: new THREE.Vector3(),
      head: new THREE.Vector3(),
      enemy: true,
      visible: false,
      targets: [],
    };
    const alive = () => av.visible && av.enemy;
    av.targets = [
      { center: av.body, radius: 0.4, owner: id, alive, onHit: (d, _p, shred) => this.onHitRemote(id, d, shred) },
      { center: av.head, radius: 0.22, owner: id, alive, onHit: (d, _p, shred) => this.onHitRemote(id, Math.round(d * 1.5), shred) }, // headshot bonus
    ];
    this.tracer.targets.push(...av.targets);
    this.avatars.set(id, av);
    return av;
  }

  remove(id: string): void {
    const a = this.avatars.get(id);
    if (!a) return;
    this.arenaRoot.remove(a.group);
    for (const t of a.targets) {
      const i = this.tracer.targets.indexOf(t);
      if (i >= 0) this.tracer.targets.splice(i, 1);
    }
    this.avatars.delete(id);
    this.interp.remove(id);
  }

  clear(): void {
    for (const id of [...this.avatars.keys()]) this.remove(id);
    this.interp.clear();
  }

  update(nowMs: number): void {
    for (const a of this.avatars.values()) {
      const s = this.interp.sample(a.id, nowMs);
      a.visible = !!s && s.alive;
      a.group.visible = a.visible;
      if (!s) continue;
      a.group.position.set(s.x, s.y, s.z);
      a.group.rotation.y = s.yaw;
      a.head.set(s.x, s.y - 0.05, s.z);
      a.body.set(s.x, s.y - 0.5, s.z);
    }
  }

  forEachEnemy(fn: (pos: THREE.Vector3) => void): void {
    for (const a of this.avatars.values()) if (a.visible && a.enemy) fn(a.group.position);
  }

  /** Positions of visible enemies (Arena Local) for the arc compass. */
  enemyPositions(): THREE.Vector3[] {
    const out: THREE.Vector3[] = [];
    for (const a of this.avatars.values()) if (a.visible && a.enemy) out.push(a.group.position);
    return out;
  }
}
