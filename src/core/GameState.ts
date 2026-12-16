import { BASE_HP, SHIELD_REGEN_DELAY } from './GameConfig';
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
  /** visor shield: absorbs damage first, regenerates after SHIELD_REGEN_DELAY s without damage up to `visorMax`;
   *  pads / Cryo Pulse can push it up to `maxShield` temporarily (overshield, decays back to visorMax) */
  readonly visorMax = 75;
  shield = 75;
  readonly maxShield = 150;
  regenerating = false;
  private shieldT = 0;
  private sinceDamage = 99;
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
    this.sinceDamage = 0;
    this.bus.emit('damage', { amount: n });
  }

  addShield(n: number, seconds = 20): void {
    this.shield = Math.min(this.maxShield, this.shield + n);
    this.shieldT = Math.max(this.shieldT, seconds);
  }

  /** overshield decays back to the visor level; the visor shield regenerates when out of combat */
  tick(dt: number): void {
    this.sinceDamage += dt;
    if (this.shieldT > 0) {
      this.shieldT -= dt;
      if (this.shieldT <= 0) this.shield = Math.min(this.shield, this.visorMax);
    }
    const can = this.state === 'PLAYING' && !this.paused && this.hp > 0;
    this.regenerating = can && this.sinceDamage >= SHIELD_REGEN_DELAY && this.shield < this.visorMax;
    if (this.regenerating) this.shield = Math.min(this.visorMax, this.shield + 28 * dt);
  }

  heal(n: number): void {
    this.hp = Math.min(this.maxHp, this.hp + n);
  }

  resetPlayer(): void {
    this.hp = this.maxHp;
    this.shield = this.visorMax;
    this.shieldT = 0;
    this.sinceDamage = 99;
  }

  get isCombatActive(): boolean {
    return this.state === 'PLAYING' && !this.paused;
  }
}
