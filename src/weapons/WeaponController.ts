import {
  HEAT_COOL_DELAY,
  HEAT_COOL_RATE,
  HEAT_MAX,
  HEAT_RESUME,
  VENT_DURATION,
  VENT_MIN_HEAT,
} from '../core/GameConfig';
import type { EventBus } from '../core/EventBus';
import { LOADOUT_DEFAULT, WEAPONS, type WeaponSpec } from './WeaponCatalog';

const MIN_CHARGE = 0.2; // fraction below which a released RAIL-9 shot is cancelled

/**
 * Weapon simulation: loadout (primary + secondary), fire cadence, charge, heat, overheat lock-out, venting.
 * No Three.js / DOM, so it can later run identically on every peer.
 */
export class WeaponController {
  loadout: [number, number] = [...LOADOUT_DEFAULT];
  slot: 0 | 1 = 0;
  heat = 0;
  overheated = false;
  venting = false;
  /** 0..1 progress of the current vent, for animation */
  ventProgress = 0;
  /** 0..1 charge of a held RAIL-9 shot */
  charge = 0;
  /** seconds of Overdrive Core left: faster cadence, cooler shots */
  rapidT = 0;
  private ventStartHeat = 0;
  private ventT = 0;

  private burstLeft = 0;
  private timer = 0; // time until next round / pull is allowed
  private sinceShot = 99;
  private triggerHeld = false;
  private charging = false;
  private shotCounter = 0;

  constructor(private bus: EventBus) {}

  get index(): number {
    return this.loadout[this.slot];
  }

  get spec(): WeaponSpec {
    return WEAPONS[this.index];
  }

  setLoadout(primary: number, secondary: number): void {
    this.loadout = [primary, secondary === primary ? (primary + 1) % WEAPONS.length : secondary];
    this.slot = 0;
    this.cancelAction();
    this.bus.emit('weapon', { id: this.spec.id, index: this.index });
  }

  setTrigger(down: boolean): void {
    const wasUp = !this.triggerHeld;
    this.triggerHeld = down;
    const s = this.spec;
    if (s.mode === 'charge') {
      if (down && wasUp) this.beginCharge();
      else if (!down) this.releaseCharge();
      return;
    }
    if (down && wasUp) this.tryStart();
  }

  /** Trigger released because the game state changed (paused / tagged): drop any charge WITHOUT firing. */
  cancelTrigger(): void {
    this.triggerHeld = false;
    this.cancelAction();
  }

  /** Quick-swap between the two loadout slots. */
  swap(): void {
    this.slot = this.slot === 0 ? 1 : 0;
    this.cancelAction();
    this.timer = 0.2;
    this.bus.emit('weapon', { id: this.spec.id, index: this.index });
  }

  private cancelAction(): void {
    this.burstLeft = 0;
    this.charging = false;
    this.charge = 0;
  }

  vent(flick: boolean): boolean {
    if (this.venting || this.heat < VENT_MIN_HEAT) return false;
    this.venting = true;
    this.ventT = 0;
    this.ventProgress = 0;
    this.ventStartHeat = this.heat;
    this.cancelAction();
    this.bus.emit('vent', { flick });
    return true;
  }

  /** Cryo Vent pad / Cryo Pulse gadget: instant zero heat, no animation. */
  purge(): void {
    this.heat = 0;
    this.overheated = false;
    this.venting = false;
    this.ventProgress = 0;
  }

  overdrive(seconds: number): void {
    this.rapidT = seconds;
  }

  reset(): void {
    this.purge();
    this.cancelAction();
    this.timer = 0;
    this.rapidT = 0;
    this.triggerHeld = false;
  }

  private cadence(): number {
    return this.rapidT > 0 ? 0.5 : 1;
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

  private beginCharge(): void {
    if (this.venting || this.timer > 0) return;
    if (this.overheated) {
      this.bus.emit('overheat');
      return;
    }
    this.charging = true;
    this.charge = 0;
  }

  private releaseCharge(): void {
    if (!this.charging) return;
    const frac = this.charge;
    this.charging = false;
    this.charge = 0;
    if (frac < MIN_CHARGE || this.venting || this.overheated) return;
    this.fireRound(frac);
  }

  update(dt: number, active: boolean): void {
    this.sinceShot += dt;
    if (this.timer > 0) this.timer = Math.max(0, this.timer - dt);
    if (this.rapidT > 0) this.rapidT = Math.max(0, this.rapidT - dt);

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

    const s = this.spec;
    if (!active) {
      this.cancelAction();
    } else if (this.charging) {
      this.charge = Math.min(1, this.charge + dt / s.chargeTime);
    } else if (this.burstLeft > 0 && this.timer <= 0) {
      this.fireRound(1);
    } else if (s.mode === 'auto' && this.triggerHeld && this.burstLeft === 0 && this.timer <= 0) {
      this.tryStart();
    }

    if (this.sinceShot > HEAT_COOL_DELAY && this.heat > 0) {
      this.heat = Math.max(0, this.heat - HEAT_COOL_RATE * dt);
    }
    if (this.overheated && this.heat <= HEAT_RESUME) this.overheated = false;
  }

  private fireRound(charge: number): void {
    const s = this.spec;
    const k = this.cadence();
    if (s.mode !== 'charge') this.burstLeft--;
    this.sinceShot = 0;
    const heatK = s.mode === 'charge' ? 0.4 + 0.6 * charge : 1;
    this.heat = Math.min(HEAT_MAX, this.heat + s.heatPerShot * heatK * (this.rapidT > 0 ? 0.6 : 1));
    this.bus.emit('shot', { weaponId: s.id, shotIndex: this.shotCounter++, charge });
    this.timer = this.burstLeft > 0 ? s.burstInterval * k : s.cooldown * k;
    if (this.heat >= HEAT_MAX) {
      this.overheated = true;
      this.burstLeft = 0;
      this.timer = s.cooldown;
      this.bus.emit('overheat');
    }
  }
}
