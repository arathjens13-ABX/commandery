// What happened on the battlefield between two views, for the board's motion (BoardMotion.tsx):
// where each permanent that left went, which permanents tapped or untapped, and where tapped mana went.
// A card gets a new object id each time it changes zone, so a departed permanent is matched to its new
// home by card id among the cards that newly showed up in its owner's zones.
import type { CardView, GameView, ObjectId, PlayerId } from '@commandery/shared';

export type ExitDest = 'graveyard' | 'exile' | 'hand' | 'library' | 'command' | 'gone';

export interface Exit {
  id: ObjectId;
  owner: PlayerId;
  dest: ExitDest;
}

/** Permanents that left the battlefield, and where each one went. */
export function exitsBetween(prev: GameView | null, next: GameView): Exit[] {
  if (!prev || prev.gameId !== next.gameId) return [];
  const out: Exit[] = [];
  const used = new Set<ObjectId>();
  // objects that are new in a zone of `pid` (not there before), for matching by card id
  const fresh = (pid: PlayerId, zone: 'graveyard' | 'exile' | 'hand' | 'command') => {
    const before = new Set(prev.zones[pid]?.[zone] ?? []);
    return (next.zones[pid]?.[zone] ?? []).filter((id) => !before.has(id));
  };
  const handGrew = (pid: PlayerId, by: number) => (next.players.find((p) => p.id === pid)?.handCount ?? 0) - (prev.players.find((p) => p.id === pid)?.handCount ?? 0) >= by;
  const libGrew = (pid: PlayerId) => (next.zones[pid]?.libraryCount ?? 0) > (prev.zones[pid]?.libraryCount ?? 0);
  const handsTaken = new Map<PlayerId, number>();

  for (const o of Object.values(prev.objects)) {
    if (o.zone !== 'battlefield') continue;
    const now = next.objects[o.id];
    if (now?.zone === 'battlefield') continue;
    const owner = o.owner;
    if (now) {
      out.push({ id: o.id, owner, dest: zoneDest(now.zone) });
      continue;
    }
    if (o.isToken) {
      out.push({ id: o.id, owner, dest: 'gone' }); // tokens cease to exist wherever they go
      continue;
    }
    const match = (zone: 'graveyard' | 'exile' | 'hand' | 'command') => fresh(owner, zone).find((id) => !used.has(id) && sameCard(next.objects[id], o));
    let dest: ExitDest | null = null;
    for (const z of ['graveyard', 'exile', 'command', 'hand'] as const) {
      const m = match(z);
      if (m) {
        used.add(m);
        dest = z;
        break;
      }
    }
    if (!dest) {
      // hidden zones: an opponent's hand only shows as a count, the library as a count
      const taken = handsTaken.get(owner) ?? 0;
      if (handGrew(owner, taken + 1)) {
        handsTaken.set(owner, taken + 1);
        dest = 'hand';
      } else if (libGrew(owner)) dest = 'library';
      else dest = 'gone';
    }
    out.push({ id: o.id, owner, dest });
  }
  return out;
}

function sameCard(a: CardView | undefined, b: CardView): boolean {
  if (!a) return false;
  if (a.cardId && b.cardId) return a.cardId === b.cardId;
  return !!a.name && a.name === b.name;
}

function zoneDest(z: string): ExitDest {
  return z === 'graveyard' || z === 'exile' || z === 'hand' || z === 'library' || z === 'command' ? z : 'gone';
}

/** Permanents that stayed on the battlefield and changed tapped state. */
export function tapsBetween(prev: GameView | null, next: GameView): { tapped: ObjectId[]; untapped: ObjectId[] } {
  const tapped: ObjectId[] = [];
  const untapped: ObjectId[] = [];
  if (!prev || prev.gameId !== next.gameId) return { tapped, untapped };
  for (const o of Object.values(next.objects)) {
    if (o.zone !== 'battlefield') continue;
    const b = prev.objects[o.id];
    if (!b || b.zone !== 'battlefield') continue;
    if (o.tapped && !b.tapped) tapped.push(o.id);
    else if (!o.tapped && b.tapped) untapped.push(o.id);
  }
  return { tapped, untapped };
}

const BASIC: Record<string, string> = { plains: 'W', island: 'U', swamp: 'B', mountain: 'R', forest: 'G', wastes: 'C' };

/** The mana colour a land most likely made, from its basic land types (else colourless). */
export function landColor(o: CardView): string {
  for (const s of o.subtypes ?? []) {
    const c = BASIC[s.toLowerCase()];
    if (c) return c;
  }
  const n = (o.name ?? '').toLowerCase();
  for (const [k, c] of Object.entries(BASIC)) if (n === k || n.startsWith('snow-covered ' + k)) return c;
  return 'C';
}

export interface ManaFlow {
  player: PlayerId;
  /** Lands (and other mana sources) that tapped, with the colour each sends. */
  from: { id: ObjectId; color: string }[];
  /** Where the mana went: straight into a spell or ability that went on the stack, or into the pool. */
  to: { kind: 'stack'; id: ObjectId } | { kind: 'pool' };
}

const POOL_KEYS = ['W', 'U', 'B', 'R', 'G', 'C'] as const;

/** Mana tapped between two views: which sources and where it went. Nothing when no new spell or pool mana explains a tap. */
export function manaBetween(prev: GameView | null, next: GameView, tapped: ObjectId[]): ManaFlow[] {
  if (!prev || prev.gameId !== next.gameId || !tapped.length) return [];
  const out: ManaFlow[] = [];
  const prevStack = new Set(prev.stack.map((s) => s.id));
  for (const p of next.players) {
    const lands = tapped.filter((id) => {
      const o = next.objects[id];
      return o?.controller === p.id && o.types?.includes('land') && !o.types.includes('creature');
    });
    if (!lands.length) continue;
    const before = prev.players.find((x) => x.id === p.id);
    const gained: string[] = [];
    if (before) for (const k of POOL_KEYS) for (let i = 0; i < Math.max(0, (p.manaPool[k] ?? 0) - (before.manaPool[k] ?? 0)); i++) gained.push(k);
    const spell = [...next.stack].reverse().find((s) => !prevStack.has(s.id) && s.controller === p.id);
    const to: ManaFlow['to'] | null = spell ? { kind: 'stack', id: spell.id } : gained.length ? { kind: 'pool' } : null;
    if (!to) continue;
    out.push({ player: p.id, to, from: lands.map((id, i) => ({ id, color: to.kind === 'pool' && gained[i] ? gained[i]! : landColor(next.objects[id]!) })) });
  }
  return out;
}

/** Four or more cards dying or exiled in one go: a board wipe, played as one shock wave. */
export function isWipe(exits: Exit[]): boolean {
  return exits.filter((e) => e.dest === 'graveyard' || e.dest === 'exile' || e.dest === 'gone').length >= 4;
}

export interface Charge {
  id: ObjectId;
  target: NonNullable<CardView['attacking']>;
}

/** Creatures that started attacking between two views, with what each attacks. */
export function chargesBetween(prev: GameView | null, next: GameView): Charge[] {
  if (!prev || prev.gameId !== next.gameId) return [];
  const out: Charge[] = [];
  for (const o of Object.values(next.objects)) {
    if (o.zone !== 'battlefield' || !o.attacking) continue;
    const was = prev.objects[o.id];
    if (was?.zone === 'battlefield' && was.attacking) continue;
    out.push({ id: o.id, target: o.attacking });
  }
  return out;
}

/** Creatures that started blocking between two views: one entry per attacker they newly block. */
export function blocksBetween(prev: GameView | null, next: GameView): { id: ObjectId; attacker: ObjectId }[] {
  if (!prev || prev.gameId !== next.gameId) return [];
  const out: { id: ObjectId; attacker: ObjectId }[] = [];
  for (const o of Object.values(next.objects)) {
    if (o.zone !== 'battlefield' || !o.blocking?.length) continue;
    const had = new Set(prev.objects[o.id]?.blocking ?? []);
    for (const a of o.blocking) if (!had.has(a) && next.objects[a]?.zone === 'battlefield') out.push({ id: o.id, attacker: a });
  }
  return out;
}
