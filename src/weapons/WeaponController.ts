import {
  HEAT_COOL_DELAY,
  HEAT_COOL_RATE,
  HEAT_MAX,
  HEAT_RESUME,
  VENT_DURATION,
  VENT_MIN_HEAT,
} from '../core/GameConfig';
import type { EventBus } from '../core/EventBus';
import { WEAPONS, type WeaponSpec } from './WeaponCatalog';

/**
 * Weapon simulation: fire cadence, heat, overheat lock-out, venting.
 * No Three.js / DOM, so it can later run identically on every peer.
 */
export class WeaponController {
  index = 0;
  heat = 0;
  overheated = false;
  venting = false;
  /** 0..1 progress of the current vent, for animation */
  ventProgress = 0;
  private ventStartHeat = 0;
  private ventT = 0;

  private burstLeft = 0;
  private timer = 0; // time until next round / pull is allowed
  private sinceShot = 99;
  private triggerHeld = false;
  private shotCounter = 0;

  constructor(private bus: EventBus) {}

  get spec(): WeaponSpec {
    return WEAPONS[this.index];
  }

  setTrigger(down: boolean): void {
    const wasUp = !this.triggerHeld;
    this.triggerHeld = down;
    if (down && wasUp) this.tryStart();
  }

  swap(): void {
    this.index = (this.index + 1) % WEAPONS.length;
    this.burstLeft = 0;
    this.timer = 0.2;
    this.bus.emit('weapon', { id: this.spec.id, index: this.index });
  }

  vent(flick: boolean): boolean {
    if (this.venting || this.heat < VENT_MIN_HEAT) return false;
    this.venting = true;
    this.ventT = 0;
    this.ventProgress = 0;
    this.ventStartHeat = this.heat;
    this.burstLeft = 0;
    this.bus.emit('vent', { flick });
    return true;
  }

  reset(): void {
    this.heat = 0;
    this.overheated = false;
    this.venting = false;
    this.burstLeft = 0;
    this.timer = 0;
    this.triggerHeld = false;
  }

  private tryStart(): void {
    if (this.venting || this.timer > 0 || this.burstLeft > 0) return;
    if (this.overheated) {
      this.bus.emit('overheat');
      return;
    }
    this.burstLeft = this.spec.burst;
    this.timer = 0;
  }

  update(dt: number, active: boolean): void {
    this.sinceShot += dt;
    if (this.timer > 0) this.timer = Math.max(0, this.timer - dt);

    if (this.venting) {
      this.ventT += dt;
      this.ventProgress = Math.min(1, this.ventT / VENT_DURATION);
      this.heat = this.ventStartHeat * (1 - this.ventProgress);
      if (this.ventProgress >= 1) {
        this.venting = false;
        this.heat = 0;
        this.overheated = false;
        this.ventProgress = 0;
      }
      return;
    }

    if (!active) {
      this.burstLeft = 0;
    } else if (this.burstLeft > 0 && this.timer <= 0) {
      this.fireRound();
    } else if (this.spec.mode === 'auto' && this.triggerHeld && this.burstLeft === 0 && this.timer <= 0) {
      this.tryStart();
    }

    if (this.sinceShot > HEAT_COOL_DELAY && this.heat > 0) {
      this.heat = Math.max(0, this.heat - HEAT_COOL_RATE * dt);
    }
    if (this.overheated && this.heat <= HEAT_RESUME) this.overheated = false;
  }

  private fireRound(): void {
    const s = this.spec;
    this.burstLeft--;
    this.sinceShot = 0;
    this.heat = Math.min(HEAT_MAX, this.heat + s.heatPerShot);
    this.bus.emit('shot', { weaponId: s.id, shotIndex: this.shotCounter++ });
    this.timer = this.burstLeft > 0 ? s.burstInterval : s.cooldown;
    if (this.heat >= HEAT_MAX) {
      this.overheated = true;
      this.burstLeft = 0;
      this.timer = s.cooldown;
      this.bus.emit('overheat');
    }
  }
}
