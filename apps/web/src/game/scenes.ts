// What happened between two views, as scenes an action style can play (see ActionFx.tsx): creatures meeting in combat, what
// came of it, a spell taking something off the table, and a chain of triggers. No drawing here, so it can be tested.
import type { CardView, GameView, ObjectId, PlayerId, StackItemView, TargetRef } from '@commandery/shared';
import { blocksBetween, exitsBetween, type Exit } from './boardFlow';
import { hitsBetween, type Hit } from './hits';
import { bare, who } from './stackGroups';

/** An attacker and the creatures in front of it. */
export interface Fight {
  attacker: CardView;
  target: TargetRef;
  blockers: CardView[];
}
export interface FightResult extends Fight {
  /** Damage each creature of the fight took. */
  took: Record<ObjectId, number>;
  dead: ObjectId[];
}
/** Creatures nobody blocked, hitting one player: most damage first. */
export interface Strike {
  player: PlayerId;
  hits: { attacker: CardView; amount: number }[];
  total: number;
  /** The player's life afterwards. */
  life: number;
}
export type Scene =
  | { kind: 'block'; fights: Fight[] }
  | { kind: 'damage'; fights: FightResult[] }
  | { kind: 'strike'; strikes: Strike[] }
  | { kind: 'removal'; spell: StackItemView; card?: CardView; exits: Exit[]; victims: CardView[]; verb: string };

/** Every blocked attacker and its blockers. */
export function fightsIn(v: GameView): Fight[] {
  const here = (id: ObjectId) => (v.objects[id]?.zone === 'battlefield' ? v.objects[id] : undefined);
  return (v.combat?.attackers ?? []).flatMap((a) => {
    const attacker = here(a.id);
    const blockers = a.blockedBy.map(here).filter((o): o is CardView => !!o);
    return attacker && blockers.length ? [{ attacker, target: a.target, blockers }] : [];
  });
}

/** Worth the full show: a commander, a big creature, two or more blockers, or a death blow of 7 or more. */
export const isBigFight = (f: Fight | FightResult): boolean =>
  f.blockers.length > 1 || [f.attacker, ...f.blockers].some((o) => o.isCommander || (o.power ?? 0) >= 6) || ('took' in f && Object.values(f.took).some((n) => n >= 7));

const lastSeq = (v: GameView) => v.log.reduce((m, e) => Math.max(m, e.seq), 0);

/** Why a permanent left the battlefield, as far as the public log and the stack tell. */
export interface Why {
  /** "Exiled", "Destroyed" ... */
  verb: string;
  by: string;
  /** The spell or ability that did it, when it was one. */
  item?: StackItemView;
}

const VERB: Record<Exit['dest'], string> = { graveyard: 'Destroyed', exile: 'Exiled', hand: 'Returned', library: 'Shuffled away', command: 'Removed', gone: 'Destroyed' };
const TAKES = /destroy|exile|return|sacrifice|damage|shuffle|fight|[-−]\d|put .* (?:library|hand)/i;

/** The cause of each exit that has one clear cause. Nothing is guessed: with two suspects there is no answer. */
export function whyLeft(prev: GameView, next: GameView, exits = exitsBetween(prev, next), hits = hitsBetween(prev, next, lastSeq(prev))): Map<ObjectId, Why> {
  const out = new Map<ObjectId, Why>();
  if (!exits.length) return out;
  const resolved = prev.stack.filter((s) => !next.stack.some((t) => t.id === s.id));
  const nameOf = (h: Hit) => bare(h.src ? (h.src.kind === 'name' ? h.src.name : (prev.objects[h.src.id]?.name ?? next.objects[h.src.id]?.name ?? '')) : '');
  for (const e of exits) {
    const dies = e.dest === 'graveyard' || e.dest === 'gone';
    if (dies) {
      const by = [...new Set(hits.filter((h) => h.kind === 'damage' && h.to.kind === 'object' && h.to.id === e.id).map(nameOf).filter(Boolean))];
      if (by.length === 1) { out.set(e.id, { verb: 'Killed', by: by[0]!, item: resolved.find((s) => bare(s.name) === by[0]) }); continue; }
      if (by.length > 1) continue;
    }
    const others = resolved.filter((s) => s.sourceId !== e.id && TAKES.test(s.text));
    const aimed = others.filter((s) => s.targets.some((t) => t.id === e.id));
    const item = aimed.length === 1 ? aimed[0] : !aimed.length && others.length === 1 && !others[0]!.targets.some((t) => t.kind === 'object') ? others[0] : undefined;
    if (!item) continue;
    const verb = !dies ? VERB[e.dest] : /sacrifice/i.test(item.text) ? 'Sacrificed' : /destroy/i.test(item.text) ? 'Destroyed' : 'Killed';
    out.set(e.id, { verb, by: bare(item.name), item });
  }
  return out;
}
export const whyText = (w: Why): string => `${w.verb} ${w.verb === 'Sacrificed' ? 'to' : 'by'} ${w.by}`;

/** More than this at once is a board wipe, which the board shows in its own way. */
const MOST_VICTIMS = 3;

export function scenesBetween(prev: GameView | null, next: GameView): Scene[] {
  if (!prev || prev.gameId !== next.gameId || next.turn < prev.turn) return [];
  const out: Scene[] = [];
  const exits = exitsBetween(prev, next);
  const hits = hitsBetween(prev, next, lastSeq(prev));

  const before = fightsIn(prev);
  const blows = hits.filter((h) => h.combat && h.to.kind === 'object');
  const fighting = new Set<ObjectId>();
  if (before.length && blows.length) {
    const gone = new Set(exits.map((e) => e.id));
    const fights = before.flatMap((f): FightResult[] => {
      const all = [f.attacker, ...f.blockers].map((o) => o.id);
      const took: Record<ObjectId, number> = {};
      for (const h of blows) if (h.to.kind === 'object' && all.includes(h.to.id)) took[h.to.id] = (took[h.to.id] ?? 0) + h.amount;
      if (!Object.keys(took).length) return [];
      for (const id of all) fighting.add(id);
      return [{ ...f, took, dead: all.filter((id) => gone.has(id)) }];
    });
    if (fights.length) out.push({ kind: 'damage', fights });
  }

  // combat damage that got through to a player
  const strikes: Strike[] = [];
  for (const h of hits) {
    if (!h.combat || h.to.kind !== 'player' || !h.amount || h.src?.kind !== 'object' || fighting.has(h.src.id)) continue;
    const attacker = prev.objects[h.src.id] ?? next.objects[h.src.id];
    if (attacker?.zone !== 'battlefield') continue;
    const to = h.to.id;
    let s = strikes.find((x) => x.player === to);
    if (!s) strikes.push((s = { player: to, hits: [], total: 0, life: next.players.find((p) => p.id === to)?.life ?? 0 }));
    s.hits.push({ attacker, amount: h.amount });
    s.total += h.amount;
  }
  for (const s of strikes) s.hits.sort((a, b) => b.amount - a.amount);
  if (strikes.length) out.push({ kind: 'strike', strikes });

  // one spell or ability took one to three permanents, and did it without damage (damage has its own streak)
  const why = whyLeft(prev, next, exits, hits);
  const by = new Map<StackItemView, Exit[]>();
  for (const e of exits) {
    const w = why.get(e.id);
    if (w?.item && !fighting.has(e.id) && !hits.some((h) => h.to.kind === 'object' && h.to.id === e.id)) by.set(w.item, [...(by.get(w.item) ?? []), e]);
  }
  for (const [spell, es] of by) {
    if (es.length > MOST_VICTIMS) continue;
    out.push({ kind: 'removal', spell, card: prev.objects[spell.sourceId ?? ''] ?? next.objects[spell.sourceId ?? ''], exits: es, victims: es.map((e) => prev.objects[e.id]!), verb: why.get(es[0]!.id)!.verb });
  }

  const newly = new Set(blocksBetween(prev, next).map((b) => b.attacker));
  if (newly.size) out.push({ kind: 'block', fights: fightsIn(next).filter((f) => newly.has(f.attacker.id)) });
  return out;
}

// ------------------------------------------------------------------ chains ----
export interface Step {
  key: string;
  name: string;
  card?: CardView;
  controller: PlayerId;
  /** How many of this trigger there are, and how many have resolved. */
  n: number;
  done: number;
  /** What it is aimed at, or once it has resolved, what it did. */
  says: string;
  dealt: Record<string, number>;
}
export interface Chain {
  /** The card that set it off, when it was one card. */
  from?: { id: ObjectId; name: string };
  steps: Step[];
  /** Stack ids still waiting, and the step each belongs to. */
  waiting: Record<string, string>;
  /** The step that resolves next. */
  now?: string;
}
export const chainLength = (c: Chain): number => c.steps.reduce((n, s) => n + s.n, 0);
export const chainOver = (c: Chain): boolean => !Object.keys(c.waiting).length;

const aim = (v: GameView, s: StackItemView) => {
  const names = [...new Set(s.targets.map((t) => (t.kind === 'player' ? (t.id === v.you ? 'you' : who(v, t.id)) : bare(v.objects[t.id]?.name ?? ''))).filter(Boolean))];
  return names.length ? `at ${names.length > 2 ? `${names.length} targets` : names.join(' and ')}` : '';
};

/** The chain after `next`: new triggers join it, resolved ones say what they did. Null when no trigger is or was waiting. */
export function chainNext(chain: Chain | null, prev: GameView | null, next: GameView): Chain | null {
  const same = !!prev && prev.gameId === next.gameId;
  const trig = next.stack.filter((s) => s.kind === 'triggered');
  // a finished chain ends where the next one begins
  const c: Chain | null = same && chain && !(chainOver(chain) && !trig.length) ? { ...chain, steps: chain.steps.map((s) => ({ ...s, dealt: { ...s.dealt } })), waiting: { ...chain.waiting } } : null;
  if (!c && !trig.length) return null;
  const out: Chain = c && !(chain && chainOver(chain)) ? c : { steps: [], waiting: {} };
  const step = (key: string) => out.steps.find((s) => s.key === key);

  const onStack = new Set(next.stack.map((s) => s.id));
  const hits = same ? hitsBetween(prev, next, lastSeq(prev!)) : [];
  // with a single thing resolving, the damage is its doing, whichever card the text calls the source ("it deals X damage")
  const alone = same && prev!.stack.filter((s) => !onStack.has(s.id)).length === 1;
  for (const [id, key] of Object.entries(out.waiting)) {
    if (onStack.has(id)) continue;
    delete out.waiting[id];
    const s = step(key)!;
    s.done++;
    const src = prev?.stack.find((x) => x.id === id)?.sourceId;
    for (const h of hits) {
      if (h.combat || h.kind === 'loss' || !h.src || !(alone || (h.src.kind === 'object' ? h.src.id === src : bare(h.src.name) === s.name))) continue;
      const to = h.to.kind === 'player' ? (h.to.id === next.you ? 'you' : who(next, h.to.id)) : bare(prev!.objects[h.to.id]?.name ?? 'a creature');
      if (h.kind === 'damage') s.dealt[to] = (s.dealt[to] ?? 0) + h.amount;
    }
    const got = Object.entries(s.dealt);
    if (got.length) s.says = got.length > 1 ? `${got.reduce((n, [, x]) => n + x, 0)} damage to ${got.length} targets` : `${got[0]![1]} to ${got[0]![0]}`;
  }
  for (const s of trig) {
    const key = `${s.sourceId ?? s.name}:${s.text.slice(0, 60)}`;
    if (!out.waiting[s.id]) {
      const old = step(key);
      if (old) old.n++;
      else out.steps.push({ key, name: bare(s.name), card: next.objects[s.sourceId ?? ''] ?? prev?.objects[s.sourceId ?? ''], controller: s.controller, n: 1, done: 0, says: '', dealt: {} });
      out.waiting[s.id] = key;
      const by = s.by && { id: s.by.id, name: bare(s.by.name) };
      if (!out.from) out.from = by;
      else if (by && by.id !== out.from.id) out.from = { id: '', name: '' };
    }
    const st = step(key)!;
    if (!Object.keys(st.dealt).length) st.says = aim(next, s) || st.says;
  }
  const top = next.stack.at(-1);
  out.now = top ? out.waiting[top.id] : undefined;
  return out;
}
/** The card that set the chain off, unless several did. */
export const chainFrom = (c: Chain): string | undefined => c.from?.name || undefined;
