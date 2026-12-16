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
  /** temporary overshield (Prism Overshield pad / Cryo Pulse); the regenerating visor shield arrives in Phase 5 */
  shield = 0;
  readonly maxShield = 150;
  private shieldT = 0;
  readonly maxHp = BASE_HP;
  paused = false;

  constructor(private bus: EventBus) {}

  set(next: MatchState): void {
    if (next === this.state) return;
    const from = this.state;
    this.state = next;
    this.bus.emit('state', { from, to: next });
  }

  /** `shred`: the shot eats shield at double rate (VOLT-ARC). Shield absorbs first, overflow hits HP. */
  damage(n: number, shred = false): void {
    if (this.state !== 'PLAYING' || this.hp <= 0) return;
    let rem = n;
    if (this.shield > 0) {
      const mult = shred ? 2 : 1;
      const cost = rem * mult;
      if (this.shield >= cost) {
        this.shield -= cost;
        rem = 0;
      } else {
        rem -= this.shield / mult;
        this.shield = 0;
      }
    }
    this.hp = Math.max(0, this.hp - rem);
    this.bus.emit('damage', { amount: n });
  }

  addShield(n: number, seconds = 20): void {
    this.shield = Math.min(this.maxShield, this.shield + n);
    this.shieldT = Math.max(this.shieldT, seconds);
  }

  /** overshield fades after its timer */
  tick(dt: number): void {
    if (this.shield > 0 && this.shieldT > 0) {
      this.shieldT -= dt;
      if (this.shieldT <= 0) this.shield = 0;
    }
  }

  heal(n: number): void {
    this.hp = Math.min(this.maxHp, this.hp + n);
  }

  resetPlayer(): void {
    this.hp = this.maxHp;
    this.shield = 0;
    this.shieldT = 0;
  }

  get isCombatActive(): boolean {
    return this.state === 'PLAYING' && !this.paused;
  }
}
