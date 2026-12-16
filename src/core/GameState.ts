import { BASE_HP } from './GameConfig';
import type { EventBus } from './EventBus';

export type MatchState =
  | 'LOBBY'
  | 'CALIBRATING'
  | 'ARENA_SETUP'
  | 'PLAYING'
  | 'TAGGED'
  | 'GAMEOVER';

/** Pure simulation state: no Three.js, no DOM. */
export class GameState {
  state: MatchState = 'LOBBY';
  hp = BASE_HP;
  readonly maxHp = BASE_HP;
  paused = false;

  constructor(private bus: EventBus) {}

  set(next: MatchState): void {
    if (next === this.state) return;
    const from = this.state;
    this.state = next;
    this.bus.emit('state', { from, to: next });
  }

  damage(n: number): void {
    if (this.state !== 'PLAYING' || this.hp <= 0) return;
    this.hp = Math.max(0, this.hp - n);
    this.bus.emit('damage', { amount: n });
  }

  heal(n: number): void {
    this.hp = Math.min(this.maxHp, this.hp + n);
  }

  resetPlayer(): void {
    this.hp = this.maxHp;
  }

  get isCombatActive(): boolean {
    return this.state === 'PLAYING' && !this.paused;
  }
}
