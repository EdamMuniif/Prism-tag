/**
 * Progression.ts - local-only profile, rank ladder and cosmetics catalog.
 * Pure logic: no DOM, no Three.js. Persists to localStorage key 'prism.profile'.
 * Every storage access is wrapped in try/catch; if storage throws (private mode,
 * quota, blocked cookies) the profile still works in memory for the session.
 */

export const PROFILE_KEY = 'prism.profile';

export type CosmeticKind = 'colorway' | 'crest' | 'dissolve';
export type Rarity = 'common' | 'rare' | 'epic' | 'legendary';

export interface Cosmetic {
  id: string;
  kind: CosmeticKind;
  label: string;
  /** Cost in Prism Credits. 0 = free default, always unlocked. */
  cost: number;
  rarity: Rarity;
  /** Colorways only: accent colour. */
  hex?: string;
  blurb: string;
}

export const COSMETICS: readonly Cosmetic[] = [
  { id: 'cyber-cyan', kind: 'colorway', label: 'Cyber Cyan', cost: 0, rarity: 'common', hex: '#00F0FF', blurb: 'Factory hard-light tint' },
  { id: 'solar-gold', kind: 'colorway', label: 'Solar Gold', cost: 150, rarity: 'rare', hex: '#FFC83A', blurb: 'Warm solar-flare plasma' },
  { id: 'hyper-magenta', kind: 'colorway', label: 'Hyper Magenta', cost: 200, rarity: 'rare', hex: '#FF2A85', blurb: 'Hot neon arena glow' },
  { id: 'volt-lime', kind: 'colorway', label: 'Volt Lime', cost: 250, rarity: 'epic', hex: '#B8FF00', blurb: 'Overcharged volt discharge' },

  { id: 'static-bolt', kind: 'crest', label: 'Static Bolt', cost: 0, rarity: 'common', blurb: 'Standard-issue holo-crest' },
  { id: 'neon-grid', kind: 'crest', label: 'Neon Grid', cost: 300, rarity: 'rare', blurb: 'Wireframe arena lattice' },
  { id: 'prism-horizon', kind: 'crest', label: 'Prism Horizon', cost: 500, rarity: 'legendary', blurb: 'Split-light horizon prism' },

  { id: 'pixel-shatter', kind: 'dissolve', label: 'Pixel Shatter', cost: 0, rarity: 'common', blurb: 'Victim visor breaks into shards' },
  { id: 'chromatic-glitch', kind: 'dissolve', label: 'Chromatic Glitch', cost: 250, rarity: 'rare', blurb: 'RGB-split signal tear' },
  { id: 'vaporize', kind: 'dissolve', label: 'Vaporize', cost: 400, rarity: 'epic', blurb: 'Dissolves into drifting plasma' },
];

export interface Equipped {
  colorway: string;
  crest: string;
  dissolve: string;
}

export const DEFAULT_EQUIPPED: Readonly<Equipped> = {
  colorway: 'cyber-cyan',
  crest: 'static-bolt',
  dissolve: 'pixel-shatter',
};

/** Normalise a label or id to an id-style slug ('Neon Grid' -> 'neon-grid'). */
function slug(s: string): string {
  return String(s).trim().toLowerCase().replace(/[\s_]+/g, '-');
}

export function getCosmetic(idOrLabel: string): Cosmetic | undefined {
  const s = slug(idOrLabel);
  return COSMETICS.find((c) => c.id === s);
}

export function cosmeticsOfKind(kind: CosmeticKind): Cosmetic[] {
  return COSMETICS.filter((c) => c.kind === kind);
}

const HEX_RE = /^#[0-9a-fA-F]{6}$/;

/** Accepts a colorway id/label OR a '#RRGGBB' string. Falls back to Cyber Cyan. */
export function colorwayHex(idOrHex: string): string {
  if (HEX_RE.test(idOrHex)) return idOrHex.toUpperCase();
  const c = getCosmetic(idOrHex);
  return c && c.kind === 'colorway' && c.hex ? c.hex : '#00F0FF';
}

// ---------------------------------------------------------------------------
// Rank ladder (by wins)
// ---------------------------------------------------------------------------

export const RANKS: readonly { name: string; minWins: number }[] = [
  { name: 'Initiate', minWins: 0 },
  { name: 'Striker', minWins: 5 },
  { name: 'Prism Ace', minWins: 15 },
];

export interface RankInfo {
  name: string;
  index: number;
  minWins: number;
}

export interface NextRankInfo extends RankInfo {
  winsNeeded: number;
  /** 0-100 progress from the current rank's threshold to the next. */
  progressPct: number;
}

export function rankForWins(wins: number): RankInfo {
  let idx = 0;
  for (let i = 0; i < RANKS.length; i++) {
    if (wins >= RANKS[i].minWins) idx = i;
  }
  return { name: RANKS[idx].name, index: idx, minWins: RANKS[idx].minWins };
}

// ---------------------------------------------------------------------------
// Profile
// ---------------------------------------------------------------------------

export interface Profile {
  wins: number;
  matches: number;
  tags: number;
  bankShotTags: number;
  shotsFired: number;
  shotsHit: number;
  bestWave: number;
  xp: number;
  credits: number;
  unlocked: string[];
  equipped: Equipped;
}

export interface MatchResult {
  won: boolean;
  tags: number;
  bankShotTags: number;
  shotsFired: number;
  shotsHit: number;
  wave: number;
}

export interface MatchSummary {
  won: boolean;
  tags: number;
  bankShotTags: number;
  accuracyPct: number;
  wave: number;
  xpEarned: number;
  creditsEarned: number;
  rankBefore: string;
  rankAfter: string;
  rankedUp: boolean;
}

export const XP_PER_TAG = 10;
export const XP_WIN_BONUS = 50;
export const XP_PER_CREDIT = 5;

/** Minimal storage surface so tests can inject a fake (or a throwing one). */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null; // accessing localStorage itself can throw (blocked storage)
  }
}

/** Coerce to a non-negative integer. */
function nn(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

function freshProfile(): Profile {
  return {
    wins: 0,
    matches: 0,
    tags: 0,
    bankShotTags: 0,
    shotsFired: 0,
    shotsHit: 0,
    bestWave: 0,
    xp: 0,
    credits: 0,
    unlocked: COSMETICS.filter((c) => c.cost === 0).map((c) => c.id),
    equipped: { ...DEFAULT_EQUIPPED },
  };
}

export class Progression {
  private p: Profile;
  private readonly storage: StorageLike | null;

  constructor(storage?: StorageLike | null) {
    this.storage = storage === undefined ? defaultStorage() : storage;
    this.p = this.load();
  }

  /** Snapshot copy; mutate only through the methods below. */
  get profile(): Profile {
    return {
      ...this.p,
      unlocked: [...this.p.unlocked],
      equipped: { ...this.p.equipped },
    };
  }

  get rank(): RankInfo {
    return rankForWins(this.p.wins);
  }

  /** Next rank on the ladder, or null at the top rank. */
  get nextRank(): NextRankInfo | null {
    const cur = this.rank;
    const next = RANKS[cur.index + 1];
    if (!next) return null;
    const span = next.minWins - cur.minWins;
    const done = this.p.wins - cur.minWins;
    return {
      name: next.name,
      index: cur.index + 1,
      minWins: next.minWins,
      winsNeeded: Math.max(0, next.minWins - this.p.wins),
      progressPct: span > 0 ? Math.max(0, Math.min(100, Math.round((done / span) * 100))) : 100,
    };
  }

  recordMatch(result: MatchResult): MatchSummary {
    const tags = nn(result.tags);
    const bank = nn(result.bankShotTags);
    const fired = nn(result.shotsFired);
    const hit = nn(result.shotsHit);
    const wave = nn(result.wave);
    const won = !!result.won;

    const rankBefore = this.rank.name;
    const xpEarned = tags * XP_PER_TAG + (won ? XP_WIN_BONUS : 0);
    const creditsEarned = Math.floor(xpEarned / XP_PER_CREDIT);

    const p = this.p;
    p.matches += 1;
    if (won) p.wins += 1;
    p.tags += tags;
    p.bankShotTags += bank;
    p.shotsFired += fired;
    p.shotsHit += hit;
    p.bestWave = Math.max(p.bestWave, wave);
    p.xp += xpEarned;
    p.credits += creditsEarned;
    this.save();

    const rankAfter = this.rank.name;
    const accuracyPct = fired > 0 ? Math.max(0, Math.min(100, Math.round((hit / fired) * 100))) : 0;
    return {
      won,
      tags,
      bankShotTags: bank,
      accuracyPct,
      wave,
      xpEarned,
      creditsEarned,
      rankBefore,
      rankAfter,
      rankedUp: rankAfter !== rankBefore,
    };
  }

  isUnlocked(id: string): boolean {
    const c = getCosmetic(id);
    if (!c) return false;
    return c.cost === 0 || this.p.unlocked.includes(c.id);
  }

  isEquipped(id: string): boolean {
    const c = getCosmetic(id);
    return !!c && this.p.equipped[c.kind] === c.id;
  }

  /** True when the item exists, is still locked and credits cover its cost. */
  canAfford(id: string): boolean {
    const c = getCosmetic(id);
    if (!c || this.isUnlocked(c.id)) return false;
    return this.p.credits >= c.cost;
  }

  /** Spend credits to unlock. Returns true only if newly unlocked. */
  unlock(id: string): boolean {
    const c = getCosmetic(id);
    if (!c || this.isUnlocked(c.id) || this.p.credits < c.cost) return false;
    this.p.credits -= c.cost;
    this.p.unlocked.push(c.id);
    this.save();
    return true;
  }

  /** Equip an unlocked item into its slot. Returns true on success. */
  equip(id: string): boolean {
    const c = getCosmetic(id);
    if (!c || !this.isUnlocked(c.id)) return false;
    this.p.equipped[c.kind] = c.id;
    this.save();
    return true;
  }

  // -- persistence ---------------------------------------------------------

  private load(): Profile {
    const base = freshProfile();
    if (!this.storage) return base;
    let raw: string | null = null;
    try {
      raw = this.storage.getItem(PROFILE_KEY);
    } catch {
      return base;
    }
    if (!raw) return base;
    try {
      const d: unknown = JSON.parse(raw);
      if (!d || typeof d !== 'object') return base;
      const o = d as Record<string, unknown>;
      const p = base;
      p.wins = nn(o.wins);
      p.matches = nn(o.matches);
      p.tags = nn(o.tags);
      p.bankShotTags = nn(o.bankShotTags);
      p.shotsFired = nn(o.shotsFired);
      p.shotsHit = nn(o.shotsHit);
      p.bestWave = nn(o.bestWave);
      p.xp = nn(o.xp);
      p.credits = nn(o.credits);
      if (Array.isArray(o.unlocked)) {
        for (const v of o.unlocked) {
          const c = typeof v === 'string' ? getCosmetic(v) : undefined;
          if (c && !p.unlocked.includes(c.id)) p.unlocked.push(c.id);
        }
      }
      const eq = o.equipped;
      if (eq && typeof eq === 'object') {
        const e = eq as Record<string, unknown>;
        for (const kind of ['colorway', 'crest', 'dissolve'] as const) {
          const c = typeof e[kind] === 'string' ? getCosmetic(e[kind] as string) : undefined;
          if (c && c.kind === kind && (c.cost === 0 || p.unlocked.includes(c.id))) {
            p.equipped[kind] = c.id;
          }
        }
      }
      return p;
    } catch {
      return base; // corrupt JSON: start clean (the bad value is overwritten on next save)
    }
  }

  private save(): void {
    if (!this.storage) return;
    try {
      this.storage.setItem(PROFILE_KEY, JSON.stringify(this.p));
    } catch {
      /* storage full / blocked: keep playing from memory */
    }
  }
}
