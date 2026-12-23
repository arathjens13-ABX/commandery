// Combat readout for the block step: what each attacker can do to a blocker (keywords, pumps, combat text, including
// abilities gained this turn), and a preview of who dies when given blockers are assigned. Client-side estimate only:
// the engine resolves the real combat; tricks, triggers and replacement effects can change the outcome.
import type { CardView, ObjectId } from '@commandery/shared';
import { readableKeyword } from './forgeText';
import { ptShift } from './readability';

/** How a trait reads at a glance: lethal (kills blockers), strike (hits first / harder), evasion (who may block),
 *  tough (hard to kill), drain (life / poison), other. */
export type TraitTone = 'lethal' | 'strike' | 'evasion' | 'tough' | 'drain' | 'other';

export interface CombatTrait {
  /** Stable key, e.g. "deathtouch", "pump". */
  key: string;
  /** What the pill says: "Deathtouch", "Bushido 2", "+2/+2". */
  label: string;
  tone: TraitTone;
  /** One plain sentence on what it means for a blocker. */
  why: string;
  /** Not on the printed card: granted by an aura, equipment, anthem or a spell this turn. */
  gained: boolean;
}

interface KwSpec {
  tone: TraitTone;
  why: (n: string) => string;
}

/** Combat-relevant keywords in display order (most dangerous for a blocker first). Keys are lowercase keyword names. */
const COMBAT_KW: [string, KwSpec][] = [
  ['deathtouch', { tone: 'lethal', why: () => 'Any damage it deals to a creature destroys it.' }],
  ['infect', { tone: 'lethal', why: () => 'Deals damage to creatures as -1/-1 counters and to players as poison.' }],
  ['wither', { tone: 'lethal', why: () => 'Deals damage to creatures as -1/-1 counters.' }],
  ['double strike', { tone: 'strike', why: () => 'Deals combat damage twice: before normal damage, and again with it.' }],
  ['first strike', { tone: 'strike', why: () => 'Deals its damage before creatures without first strike can hit back.' }],
  ['trample', { tone: 'strike', why: () => 'Damage beyond what is lethal to its blockers still hits you.' }],
  ['indestructible', { tone: 'tough', why: () => 'Damage and deathtouch do not destroy it.' }],
  ['protection', { tone: 'tough', why: () => 'Damage from sources it is protected from is prevented, and those creatures cannot block it.' }],
  ['menace', { tone: 'evasion', why: () => 'Can only be blocked by two or more creatures.' }],
  ['flying', { tone: 'evasion', why: () => 'Only creatures with flying or reach can block it.' }],
  ['fear', { tone: 'evasion', why: () => 'Only artifact and/or black creatures can block it.' }],
  ['intimidate', { tone: 'evasion', why: () => 'Only artifact creatures and creatures sharing a color with it can block it.' }],
  ['shadow', { tone: 'evasion', why: () => 'Only creatures with shadow can block it.' }],
  ['skulk', { tone: 'evasion', why: () => 'Cannot be blocked by creatures with greater power.' }],
  ['horsemanship', { tone: 'evasion', why: () => 'Only creatures with horsemanship can block it.' }],
  ['unblockable', { tone: 'evasion', why: () => 'Cannot be blocked.' }],
  ['lifelink', { tone: 'drain', why: () => 'Its controller gains life equal to the damage it deals.' }],
  ['toxic', { tone: 'drain', why: (n) => `Combat damage to a player also gives them ${n || 'some'} poison.` }],
  ['afflict', { tone: 'drain', why: (n) => `When it becomes blocked, the defending player loses ${n || 'some'} life.` }],
  ['annihilator', { tone: 'drain', why: (n) => `When it attacks, the defending player sacrifices ${n || 'some'} permanents.` }],
  ['bushido', { tone: 'strike', why: (n) => `Gets +${n}/+${n} when it blocks or becomes blocked.` }],
  ['flanking', { tone: 'strike', why: () => 'Blockers without flanking get -1/-1 until end of turn.' }],
  ['rampage', { tone: 'strike', why: (n) => `Gets +${n}/+${n} for each blocker beyond the first.` }],
  ['battle cry', { tone: 'other', why: () => 'Other attackers get +1/+0.' }],
  ['exalted', { tone: 'other', why: () => 'A creature attacking alone gets +1/+1 for each exalted instance.' }],
  ['provoke', { tone: 'other', why: () => 'When it attacks, it can force one of your creatures to block it.' }],
];

const LANDWALK = /^(plains|island|swamp|mountain|forest|snow land|land)walk$/i;

function kwName(k: string): string {
  if (/^protection\b/i.test(k)) return 'protection';
  const i = k.indexOf(':');
  return (i >= 0 ? k.slice(0, i) : k).trim().toLowerCase();
}
function kwArg(k: string): string {
  const m = /^\S[^:]*:\s*(\d+)/.exec(k) ?? /\s(\d+)$/.exec(k);
  return m?.[1] ?? '';
}

/** Lowercase keyword names printed on the card (raw K: lines when known). */
function printedNames(face: PrintedFace | undefined): Set<string> | null {
  if (!face) return null;
  return new Set((face.keywords ?? []).map(kwName));
}

/** The printed face as the client knows it: oracle text and P/T (raw keywords when the full card def is at hand). */
export interface PrintedFace {
  keywords?: string[];
  oracle?: string;
  power?: string;
  toughness?: string;
}

/** True when the keyword is not part of the printed card (or of a line in its own oracle text, like "has flying as long as"). */
function isGained(name: string, printed: Set<string> | null, oracle: string | undefined): boolean {
  if (!printed || (!printed.size && oracle == null)) return false;
  if (printed.has(name)) return false;
  if (oracle && new RegExp(`\\b${name.replace(/ /g, '\\s')}\\b`, 'i').test(oracle)) return false;
  return true;
}

/** The combat traits of a permanent, most dangerous first. */
export function combatTraits(o: Pick<CardView, 'keywords' | 'power' | 'toughness' | 'faceDown'>, face?: PrintedFace): CombatTrait[] {
  const printed = o.faceDown ? null : printedNames(face);
  const oracle = o.faceDown ? undefined : face?.oracle;
  const out: CombatTrait[] = [];
  const seen = new Set<string>();
  for (const [key, spec] of COMBAT_KW) {
    for (const k of o.keywords) {
      if (kwName(k) !== key || seen.has(key)) continue;
      seen.add(key);
      const n = kwArg(k);
      const label = key === 'protection' ? (readableKeyword(k) ?? 'Protection') : cap(key) + (n ? ` ${n}` : '');
      out.push({ key, label, tone: spec.tone, why: spec.why(n), gained: isGained(key, printed, oracle) });
    }
  }
  for (const k of o.keywords) {
    const name = kwName(k);
    if (LANDWALK.test(name) && !seen.has(name)) {
      seen.add(name);
      out.push({ key: name, label: cap(name), tone: 'evasion', why: `Cannot be blocked while you control a ${name.replace(/walk$/, '')}.`, gained: isGained(name, printed, oracle) });
    }
  }
  // a pump (aura, equipment, anthem, a spell this turn): show the printed size so the blocker knows it grew
  if (face && !o.faceDown && o.power != null && o.toughness != null) {
    const shift = ptShift(o, face);
    if (shift) {
      const dp = o.power - Number(face.power);
      const dt = o.toughness - Number(face.toughness);
      const sg = (x: number) => (x >= 0 ? `+${x}` : `${x}`);
      out.push({ key: 'pump', label: `${sg(dp)}/${sg(dt)}`, tone: shift === 'down' ? 'other' : 'strike', why: `Printed ${face.power}/${face.toughness}, now ${o.power}/${o.toughness}.`, gained: true });
    }
  }
  return out;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Sentences of the card's current text that matter in combat ("Whenever ~ becomes blocked ...", "can't be blocked except by ..."). */
export function combatLines(text: string | undefined, max = 3): string[] {
  if (!text) return [];
  const out: string[] = [];
  for (const raw of text.split(/\n+/)) {
    const line = raw.replace(/\([^)]*\)/g, '').replace(/\s+/g, ' ').trim();
    if (!line) continue;
    // keyword-only lines ("Flying, deathtouch") are already pills
    if (/^[A-Za-z ,{}0-9—-]+$/.test(line) && line.split(/,\s*/).every((w) => w.split(' ').length <= 3)) continue;
    if (!/\b(attack|attacks|attacking|block|blocks|blocked|blocking|combat damage|deals damage)\b/i.test(line)) continue;
    out.push(line.length > 140 ? line.slice(0, 137).replace(/\{[^}]*$/, '') + '…' : line);
    if (out.length >= max) break;
  }
  return out;
}

/** Why a picked blocker may not block this attacker, from the attacker's evasion (best guess; the engine has the final say). */
export function cantBlockReason(attacker: Pick<CardView, 'keywords'>, blocker: Pick<CardView, 'keywords'>): string {
  const a = new Set(attacker.keywords.map(kwName));
  const b = new Set(blocker.keywords.map(kwName));
  if (a.has('flying') && !b.has('flying') && !b.has('reach')) return 'it has flying';
  if (a.has('shadow') && !b.has('shadow')) return 'it has shadow';
  if (a.has('horsemanship') && !b.has('horsemanship')) return 'it has horsemanship';
  if (a.has('fear')) return 'it has fear';
  if (a.has('intimidate')) return 'it has intimidate';
  if (a.has('skulk')) return 'it has skulk';
  if (a.has('protection')) return 'it has protection';
  if (a.has('unblockable')) return 'it cannot be blocked';
  for (const n of a) if (LANDWALK.test(n)) return `it has ${n}`;
  return 'a card effect stops it';
}

// ------------------------------------------------------------------ outcome ----

export type Fate = 'dies' | 'lives';

export interface BlockOutcome {
  attacker: Fate;
  blockers: Record<ObjectId, Fate>;
  /** Damage that tramples over to the defending player. */
  trample: number;
  /** Life the attacker's controller gains from lifelink. */
  lifeGain: number;
  /** Life the defending player loses to afflict. */
  afflict: number;
  /** Something the preview cannot account for (combat triggers on either side). */
  caveat: boolean;
}

type CV = Pick<CardView, 'id' | 'keywords' | 'power' | 'toughness' | 'damage' | 'colors' | 'text'>;

interface Fighter {
  id: ObjectId;
  power: number;
  toughness: number;
  damage: number;
  minus: number;
  touchedByDeathtouch: boolean;
  kw: Set<string>;
  prot: string[];
  colors: string[];
}

const COLOR_WORD: Record<string, string> = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' };

function protections(keywords: string[]): string[] {
  const out: string[] = [];
  for (const k of keywords) {
    if (kwName(k) !== 'protection') continue;
    const r = (readableKeyword(k) ?? k).toLowerCase();
    for (const w of ['white', 'blue', 'black', 'red', 'green', 'everything', 'creatures', 'multicolored', 'monocolored']) if (r.includes(w)) out.push(w);
  }
  return out;
}

function fighter(o: CV): Fighter {
  return {
    id: o.id,
    power: Math.max(0, o.power ?? 0),
    toughness: o.toughness ?? 0,
    damage: o.damage ?? 0,
    minus: 0,
    touchedByDeathtouch: false,
    kw: new Set(o.keywords.map(kwName)),
    prot: protections(o.keywords),
    colors: o.colors ?? [],
  };
}

function protectedFrom(target: Fighter, source: Fighter): boolean {
  for (const p of target.prot) {
    if (p === 'everything' || p === 'creatures') return true;
    if (p === 'multicolored' && source.colors.length > 1) return true;
    if (p === 'monocolored' && source.colors.length === 1) return true;
    const c = COLOR_WORD[p];
    if (c && source.colors.includes(c as never)) return true;
  }
  return false;
}

const dead = (f: Fighter) => f.toughness - f.minus <= 0 || (!f.kw.has('indestructible') && ((f.toughness > 0 && f.damage >= f.toughness - f.minus) || f.touchedByDeathtouch));

/** Damage still needed to kill f (1 against deathtouch; Infinity when it won't die from damage). */
function lethalNeed(f: Fighter, src: Fighter): number {
  if (protectedFrom(f, src)) return Infinity;
  const left = Math.max(0, f.toughness - f.minus - f.damage);
  if (src.kw.has('deathtouch') && !f.kw.has('indestructible')) return 1;
  // -1/-1 counters kill through indestructible; marked damage doesn't count against them
  if (src.kw.has('infect') || src.kw.has('wither')) return Math.max(1, f.toughness - f.minus);
  if (f.kw.has('indestructible')) return Infinity;
  return Math.max(1, left);
}

function hit(target: Fighter, src: Fighter, n: number) {
  if (n <= 0 || protectedFrom(target, src)) return;
  if (src.kw.has('infect') || src.kw.has('wither')) target.minus += n;
  else target.damage += n;
  if (src.kw.has('deathtouch')) target.touchedByDeathtouch = true;
}

/**
 * Who dies if these blockers block this attacker and nothing else happens. Assumes the attacker splits its damage to kill
 * as many blockers as it can (the worst case for you), deathtouch needs 1, trample sends the rest through.
 */
export function previewBlock(attacker: CV, blockers: CV[], hasCombatText?: (o: CV) => boolean): BlockOutcome {
  const A = fighter(attacker);
  const B = blockers.map(fighter);
  const num = (k: string, o: CV) => Number(kwArg(o.keywords.find((x) => kwName(x) === k) ?? '')) || 0;
  // static combat keywords that change sizes when blocks are declared
  const bushA = num('bushido', attacker);
  if (bushA && B.length) { A.power += bushA; A.toughness += bushA; }
  B.forEach((b, i) => {
    const n = num('bushido', blockers[i]!);
    if (n) { b.power += n; b.toughness += n; }
    if (A.kw.has('flanking') && !b.kw.has('flanking')) { b.power = Math.max(0, b.power - 1); b.toughness -= 1; }
  });
  const ramp = num('rampage', attacker);
  if (ramp && B.length > 1) { A.power += ramp * (B.length - 1); A.toughness += ramp * (B.length - 1); }
  let trample = 0;
  let lifeGain = 0;
  const strikes = (f: Fighter, first: boolean) => (first ? f.kw.has('first strike') || f.kw.has('double strike') : !f.kw.has('first strike') || f.kw.has('double strike'));
  const anyFirst = [A, ...B].some((f) => f.kw.has('first strike') || f.kw.has('double strike'));
  for (const first of anyFirst ? [true, false] : [false]) {
    // simultaneous damage within the step: decide everything from the state at the start of it
    const aliveA = !dead(A);
    const aliveB = B.filter((b) => !dead(b));
    if (aliveA && strikes(A, first) && A.power > 0) {
      let left = A.power;
      const order = [...aliveB].sort((x, y) => lethalNeed(x, A) - lethalNeed(y, A));
      const plan: [Fighter, number][] = [];
      for (const b of order) {
        if (left <= 0) break;
        const need = lethalNeed(b, A);
        const give = Number.isFinite(need) ? Math.min(left, need) : 0;
        plan.push([b, give]);
        left -= give;
      }
      if (left > 0) {
        if (A.kw.has('trample') || !aliveB.length) {
          if (A.kw.has('trample')) trample += left;
        } else {
          // no trample: the rest has to go on a blocker; pile it on the first one
          const tgt = plan[0]?.[0] ?? aliveB[0]!;
          const p = plan.find(([b]) => b === tgt);
          if (p) p[1] += left;
          else plan.push([tgt, left]);
        }
      }
      for (const [b, n] of plan) {
        hit(b, A, n);
        if (A.kw.has('lifelink') && !protectedFrom(b, A)) lifeGain += n;
      }
    }
    for (const b of aliveB) if (strikes(b, first) && b.power > 0) hit(A, b, b.power);
  }
  if (A.kw.has('lifelink')) lifeGain += trample;
  const caveat = !!hasCombatText && [attacker, ...blockers].some(hasCombatText);
  return {
    attacker: dead(A) ? 'dies' : 'lives',
    blockers: Object.fromEntries(B.map((b) => [b.id, dead(b) ? 'dies' : 'lives'])),
    trample,
    lifeGain,
    afflict: B.length ? num('afflict', attacker) : 0,
    caveat,
  };
}

/** True when the card has combat text the preview cannot simulate (triggers on attack / block / combat damage). */
export function hasCombatTriggers(o: Pick<CardView, 'text'>): boolean {
  return combatLines(o.text, 1).length > 0;
}

/** "Bears dies, Ogre survives · 2 tramples over" */
export function outcomeText(out: BlockOutcome, nameOf: (id: ObjectId) => string, attackerId: ObjectId): string {
  const parts: string[] = [];
  const bl = Object.entries(out.blockers);
  const dies = bl.filter(([, f]) => f === 'dies').map(([id]) => nameOf(id));
  const lives = bl.filter(([, f]) => f === 'lives').map(([id]) => nameOf(id));
  if (dies.length) parts.push(`${dies.join(', ')} ${dies.length > 1 ? 'die' : 'dies'}`);
  if (lives.length) parts.push(`${lives.join(', ')} ${lives.length > 1 ? 'survive' : 'survives'}`);
  parts.push(`${nameOf(attackerId)} ${out.attacker === 'dies' ? 'dies' : 'survives'}`);
  const extra: string[] = [];
  if (out.trample) extra.push(`${out.trample} tramples over`);
  if (out.afflict) extra.push(`you lose ${out.afflict} (afflict)`);
  if (out.lifeGain) extra.push(`they gain ${out.lifeGain}`);
  return parts.join(', ') + (extra.length ? ' · ' + extra.join(' · ') : '');
}
