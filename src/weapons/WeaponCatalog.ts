import { COLORS } from '../core/GameConfig';

export type FireMode = 'burst' | 'semi' | 'auto';

export interface WeaponSpec {
  id: string;
  label: string;
  color: number;
  mode: FireMode;
  /** rounds per trigger pull (burst mode) */
  burst: number;
  /** seconds between rounds inside a burst */
  burstInterval: number;
  /** seconds before next trigger pull is accepted */
  cooldown: number;
  heatPerShot: number;
  speed: number; // m/s
  damage: number;
  /** wall ricochets allowed per bolt */
  maxBounces: number;
  boltLength: number;
  boltRadius: number;
  recoil: number;
}

export const WEAPONS: readonly WeaponSpec[] = [
  {
    id: 'PULSE-7',
    label: 'PULSE-7 // CYBER-CARBINE',
    color: COLORS.cyan,
    mode: 'burst',
    burst: 3,
    burstInterval: 0.065,
    cooldown: 0.3,
    heatPerShot: 5.5,
    speed: 42,
    damage: 28,
    maxBounces: 0,
    boltLength: 0.55,
    boltRadius: 0.02,
    recoil: 0.6,
  },
  {
    id: 'PRISM-X',
    label: 'PRISM-X // RICOCHET CASTER',
    color: COLORS.magenta,
    mode: 'semi',
    burst: 1,
    burstInterval: 0,
    cooldown: 0.55,
    heatPerShot: 15,
    speed: 58,
    damage: 70,
    maxBounces: 1,
    boltLength: 0.8,
    boltRadius: 0.03,
    recoil: 1.2,
  },
] as const;
