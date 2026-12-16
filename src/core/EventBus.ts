import type { MatchState } from './GameState';

/** Typed event map. Add new events here so every publisher/subscriber stays checked. */
export interface Events {
  'state': { from: MatchState; to: MatchState };
  'weapon': { id: string; index: number };
  'shot': { weaponId: string; shotIndex: number; charge: number };
  'overheat': undefined;
  'vent': { flick: boolean };
  'origin:locked': { x: number; y: number; z: number; yaw: number };
  'toast': { text: string };
  'input:fire': { down: boolean };
  'input:aim': { down: boolean };
  'input:vent': { flick: boolean };
  'input:swap': undefined;
  'input:gadget': undefined;
  'lobby:loadout': { primary: number; secondary: number; gadget: 'cryo' | 'orb' };
  'input:confirm': undefined;
  'ui:lock': undefined;
  'ui:recenter': undefined;
  'ui:reset': undefined;
  'ui:sound': { on: boolean };
  'ui:flick': { on: boolean };
  'ui:pause': { paused: boolean };
  'lobby:mode': { mode: 'solo' | 'ffa' | 'squad' };
  'lobby:host': undefined;
  'lobby:join': { code: string };
  'lobby:team': undefined;
  'lobby:equal': { on: boolean };
  'lobby:start': undefined;
  'lobby:leave': undefined;
  'lobby:armory': undefined;
  'ui:restart': undefined;
  'ui:rebuild': undefined;
  'arena:place': undefined;
  'arena:undo': undefined;
  'arena:start': undefined;
  'arena:count': { n: number; max: number };
  'wave': { n: number; drones: number };
  'damage': { amount: number };
  'gameover': { wave: number; best: number };
}

type Handler<T> = (payload: T) => void;

export class EventBus {
  private handlers = new Map<keyof Events, Set<Handler<never>>>();

  on<K extends keyof Events>(type: K, fn: Handler<Events[K]>): () => void {
    let set = this.handlers.get(type);
    if (!set) {
      set = new Set();
      this.handlers.set(type, set);
    }
    set.add(fn as Handler<never>);
    return () => set!.delete(fn as Handler<never>);
  }

  emit<K extends keyof Events>(
    type: K,
    ...args: Events[K] extends undefined ? [] : [Events[K]]
  ): void {
    const set = this.handlers.get(type);
    if (!set) return;
    for (const fn of [...set]) (fn as Handler<unknown>)(args[0]);
  }
}
