import { COLORS } from '../core/GameConfig';

export type FireMode = 'burst' | 'semi' | 'auto' | 'charge';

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
  /** damage every bolt deals when EQUAL STATS is on */
  equalDamage: number;
  /** wall ricochets allowed per bolt */
  maxBounces: number;
  boltLength: number;
  boltRadius: number;
  recoil: number;
  /** metres a bolt flies before it fizzles */
  range: number;
  /** extra targets an arc jumps to after the first hit (VOLT-ARC) */
  chain: number;
  chainRadius: number;
  /** bolts eat shields twice as fast (VOLT-ARC) */
  shred: boolean;
  /** seconds to reach full charge (RAIL-9); 0 = not a charge weapon */
  chargeTime: number;
  /** ADS magnification (RAIL-9 2.2x) */
  zoom: number;
}

const base = {
  equalDamage: 30,
  maxBounces: 0,
  range: 25,
  chain: 0,
  chainRadius: 0,
  shred: false,
  chargeTime: 0,
  zoom: 1,
};

export const WEAPONS: readonly WeaponSpec[] = [
  {
    ...base,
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
    boltLength: 0.55,
    boltRadius: 0.02,
    recoil: 0.6,
  },
  {
    ...base,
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
  {
    ...base,
    id: 'VOLT-ARC',
    label: 'VOLT-ARC // CHAIN EMITTER',
    color: COLORS.lime,
    mode: 'auto',
    burst: 1,
    burstInterval: 0,
    cooldown: 0.09,
    heatPerShot: 2.4,
    speed: 34,
    damage: 11,
    equalDamage: 8,
    boltLength: 0.35,
    boltRadius: 0.018,
    recoil: 0.15,
    range: 9,
    chain: 2,
    chainRadius: 3,
    shred: true,
  },
  {
    ...base,
    id: 'RAIL-9',
    label: 'RAIL-9 // MAGNETIC LANCE',
    color: 0xb070ff,
    mode: 'charge',
    burst: 1,
    burstInterval: 0,
    cooldown: 0.6,
    heatPerShot: 32,
    speed: 140,
    damage: 150,
    boltLength: 1.4,
    boltRadius: 0.035,
    recoil: 2,
    chargeTime: 1.1,
    zoom: 2.2,
  },
] as const;

export const LOADOUT_DEFAULT: [number, number] = [0, 1];
