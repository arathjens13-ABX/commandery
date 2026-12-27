// Pure helpers for the stack and the feed: fold repeated stack items, shorten trigger text, condense the game log,
// and say in one sentence what is going on.
import type { GameView, LogEntry, PlayerId, StackItemView, TargetRef } from '@commandery/shared';
import { blocksAreIn } from './combatBeat';
import { friendlyLog } from './logview';
import { plainLog } from './log';

export interface StackGroup {
  key: string;
  /** One round of the group in resolution order (one item for "x5 the same trigger", two for alternating pairs). */
  pattern: StackItemView[];
  /** Every item, next to resolve first. */
  items: StackItemView[];
  count: number;
}

const itemKey = (s: StackItemView) => [s.kind, s.name, s.controller, s.text, s.x ?? '', (s.modes ?? []).join(','), s.alt ?? '', s.manual ? 'm' : '', s.targets.map((t) => t.kind + t.id).join(',')].join('|');

/** Fold runs of interchangeable items. Order is never changed: only neighbours (or a neighbouring repeating pattern) fold. */
export function groupStack(stack: StackItemView[], maxPattern = 3): StackGroup[] {
  const items = [...stack].reverse();
  const keys = items.map(itemKey);
  const out: StackGroup[] = [];
  for (let i = 0; i < items.length; ) {
    let best = { p: 1, n: 1 };
    for (let p = 1; p <= maxPattern; p++) {
      let n = 1;
      while (i + (n + 1) * p <= items.length && keys.slice(i, i + p).every((k, j) => keys[i + n * p + j] === k)) n++;
      if (n > 1 && n * p > best.n * best.p) best = { p, n };
    }
    const len = best.p * best.n;
    // keyed from the bottom item so a group keeps its identity while it counts down
    out.push({ key: items[i + len - 1]!.id, pattern: items.slice(i, i + best.p), items: items.slice(i, i + len), count: best.n });
    i += len;
  }
  return out;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** "Whenever a creature dies, put a counter on it." -> "Put a counter on it." Anything else is returned as is. */
export function effectOf(text: string, name = ''): string {
  // a comma inside the card's own name ("Veronica, Dissident Scribe attacks, ...") is not the end of the condition
  const safe = name.includes(',') ? friendlyLog(text).split(name).join(name.replace(/,/g, '\u0001')) : friendlyLog(text);
  const t = safe.replace(/^[A-Z][\w' ]{2,24} — /, '').trim();
  const m = /^(?:When|Whenever|At)\b[^,]*,\s*(.+)$/s.exec(t);
  return cap((m ? m[1]! : t).replace(/\s*\((?:It's|This|Each)[^)]*\)/g, '').trim()).replace(/\u0001/g, ',');
}

export const nameList = (names: string[]): string => (names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);

export function targetNames(v: GameView, ts: TargetRef[]): string[] {
  return ts.map((t) => (t.kind === 'player' ? (t.id === v.you ? 'you' : (v.players.find((p) => p.id === t.id)?.name ?? t.id)) : (v.objects[t.id]?.name ?? v.stack.find((s) => s.id === t.id)?.name ?? 'a target')));
}

export const whose = (v: GameView, id: PlayerId): string => (id === v.you ? 'Your' : `${v.players.find((p) => p.id === id)?.name ?? id}'s`);
export const who = (v: GameView, id: PlayerId): string => (id === v.you ? 'You' : (v.players.find((p) => p.id === id)?.name ?? id));

const STEP_SAY: Record<string, string> = { untap: 'untap', upkeep: 'upkeep', draw: 'draw step', main1: 'first main phase', beginCombat: 'start of combat', declareAttackers: 'attacks', declareBlockers: 'blocks', firstStrikeDamage: 'first strike damage', combatDamage: 'combat damage', endCombat: 'end of combat', main2: 'second main phase', end: 'end step', cleanup: 'cleanup' };

export interface NowLine {
  player: PlayerId;
  /** The sentence, with the subject split off so it can be drawn in the player's colour. */
  subject: string;
  rest: string;
  after?: string;
}

/** In a sentence a token goes by its plain name. */
export const bare = (name: string): string => name.replace(/ Token$/, '');

/** "Balefire Dragon", "Rat ×2 and Bear"; more than two kinds of creature become "4 creatures". */
function creatures(v: GameView, ids: string[]): string {
  const by = new Map<string, number>();
  for (const id of ids) { const n = bare(v.objects[id]?.name ?? 'a creature'); by.set(n, (by.get(n) ?? 0) + 1); }
  return by.size > 2 ? `${ids.length} creatures` : nameList([...by].map(([n, c]) => (c > 1 ? `${n} ×${c}` : n)));
}

/** The fight in one sentence: who attacks whom, then who blocks what, and how many got past. */
function combatLine(v: GameView): NowLine | null {
  const atk = v.combat?.attackers ?? [];
  if (!atk.length) return null;
  const defender = (a: (typeof atk)[number]) => (a.target.kind === 'player' ? a.target.id : (v.objects[a.target.id]?.controller ?? ''));
  const group = (as: typeof atk) => {
    const by = new Map<string, typeof atk>();
    for (const a of as) by.set(defender(a), [...(by.get(defender(a)) ?? []), a]);
    return [...by];
  };
  const blocked = atk.filter((a) => a.blockedBy.length);
  const free = atk.length - blocked.length;
  if (blocked.length) {
    const does = (pid: string) => (pid === v.you ? 'block' : 'blocks');
    const said = group(blocked).map(([pid, as]): [string, string] => {
      if (as.length > 1) return [pid, `${does(pid)} ${as.length} attackers`];
      const by = as[0]!.blockedBy.filter((id) => v.objects[id]?.zone === 'battlefield');
      return [pid, `${does(pid)} ${creatures(v, [as[0]!.id])}${by.length ? ` with ${creatures(v, by)}` : ''}`];
    });
    const [[first, rest], ...others] = said as [[string, string], ...[string, string][]];
    return { player: first, subject: who(v, first), rest: nameList([rest, ...others.map(([pid, t]) => `${pid === v.you ? 'you' : who(v, pid)} ${t}`)]), after: free ? `${free} unblocked` : atk.length > 1 ? 'All blocked' : undefined };
  }
  const to = group(atk);
  const parts = to.map(([pid, as]) => `${pid === v.you ? 'you' : (v.players.find((p) => p.id === pid)?.name ?? 'a permanent')} with ${to.length > 1 ? as.length : creatures(v, as.map((a) => a.id))}`);
  return { player: v.activePlayer, subject: who(v, v.activePlayer), rest: `${v.activePlayer === v.you ? 'attack' : 'attacks'} ${nameList(parts)}`, after: blocksAreIn(v) ? (atk.length > 1 ? 'None blocked' : 'Not blocked') : undefined };
}

/** What is happening right now, as one sentence. */
export function nowLine(v: GameView): NowLine {
  if (v.status === 'mulligan') return { player: v.activePlayer, subject: 'Everyone', rest: 'picks an opening hand' };
  const top = v.stack.at(-1);
  if (top) {
    const more = v.stack.length - 1;
    const tg = targetNames(v, top.targets);
    const at = tg.length ? `, aimed at ${nameList(tg)}` : '';
    const name = top.name.replace(/^The /, ''); // "Your Ur-Dragon trigger"
    const rest = top.kind === 'spell' ? `${name} is about to resolve${at}` : `${name} ${top.kind === 'activated' ? 'ability' : 'trigger'} is next${at}`;
    return { player: top.controller, subject: whose(v, top.controller), rest, after: more ? `${more} more after it` : undefined };
  }
  const fight = combatLine(v);
  if (fight) return fight;
  return { player: v.activePlayer, subject: whose(v, v.activePlayer), rest: STEP_SAY[v.step] ?? 'turn' };
}

// ------------------------------------------------------------------ feed ----
export interface FeedEvent {
  seq: number;
  turn: number;
  kind: 'turn' | 'cast' | 'trigger' | 'damage' | 'death' | 'life' | 'combat' | 'other';
  /** Log text, refs intact, ready for linkify. */
  text: string;
  /** What a trigger does and why it went off, said under the line. */
  detail?: string;
  entry: LogEntry;
  count: number;
  /** Set when `text` already says how many times and why, so the feed leaves out the "×2". */
  counted?: boolean;
  player?: PlayerId;
}

/** The card that set a trigger off. `say` is how to write its name, when that differs (the feed uses a link). */
type Cause = { id: string; name: string; say?: string };

/** Why one ability triggered several times: "2 times because of Panharmonicon", "2 times, for Llanowar Elves and Grizzly Bears".
 *  Undefined when there is nothing sure to say. */
export function timesWhy(ts: { by?: Cause; extraFrom?: string }[]): string | undefined {
  const few = (names: string[]) => (names.length > 3 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more` : nameList(names));
  const extra = few([...new Set(ts.flatMap((t) => (t.extraFrom ? [t.extraFrom] : [])))]);
  const own = ts.filter((t) => !t.extraFrom);
  const by = new Map<string, { say: string; n: number }>();
  for (const { by: c } of own) if (c) by.set(c.name, { say: by.get(c.name)?.say ?? c.say ?? c.name, n: (by.get(c.name)?.n ?? 0) + 1 });
  // only when each of them had a card of its own behind it
  const sure = own.length > 1 && own.every((t) => t.by) && new Set(own.map((t) => t.by!.id)).size === own.length;
  const each = sure ? few([...by.values()].map((x) => (x.n > 1 ? `${x.say} ×${x.n}` : x.say))) : '';
  if (extra) return ts.length === 1 ? `again because of ${extra}` : each ? `${ts.length} times: for ${each}, and again because of ${extra}` : own.length > 1 ? `${ts.length} times: ${own.length}, and ${ts.length - own.length} more because of ${extra}` : `${ts.length} times because of ${extra}`;
  return each ? `${ts.length} times, for ${each}` : undefined;
}

const NOISE = /^Auto: |\bshuffles?\b|\bpasses? priority\b|\bkeeps? (?:their|a) hand\b|^Life: /i;
const LOSS = /^(.+?) (loses|gains) (\d+) life\.?$/;

/** "Ann and Bob each lose 1 life, Cy loses 2 life": players with the same total share one clause. */
function lifeText(tally: Map<string, number>, verb: string): string {
  const by = new Map<number, string[]>();
  for (const [n, x] of tally) by.set(x, [...(by.get(x) ?? []), n]);
  return [...by].map(([x, names]) => `${nameList(names)} ${names.length > 1 ? `each ${verb === 'loses' ? 'lose' : 'gain'}` : verb} ${x} life`).join(', ');
}

/** The log as short lines: a trigger's rules text goes under its line, identical neighbours merge (two different abilities of one card don't), "A / B / C loses 1 life" becomes one line. */
export function condenseLog(log: LogEntry[], nameOf: (id: PlayerId) => string): FeedEvent[] {
  const out: (FeedEvent & { plain: string; why: string; causes?: { by?: Cause; extraFrom?: string }[]; tally?: Map<string, number>; verb?: string })[] = [];
  for (const e of log) {
    if (e.kind === 'chat') continue;
    const raw = friendlyLog(e.text);
    const plain = plainLog(raw, e.refs, nameOf).trim();
    if (!plain || NOISE.test(plain)) continue;
    const base = { seq: e.seq, turn: e.turn, entry: e, count: 1, player: e.player };
    const last = out.at(-1);
    if (/^Turn \d+:/.test(plain)) { out.push({ ...base, kind: 'turn', text: raw, plain, why: '' }); continue; }
    const trig = raw.search(/ triggers: /);
    let text = trig > 0 ? raw.slice(0, trig) + ' triggers' : raw;
    const detail = trig > 0 ? raw.slice(trig + ' triggers: '.length).trim() : '';
    // the same ability aimed at something else is still the same ability
    const why = detail.replace(/\s*\(targeting .*\)$/s, '');
    text = text.replace(/ resolves, but nothing happens \(.*\)\.?$/s, ' does nothing').replace(/puts (\d+) ([A-Z][A-Z ]+) counters? on/, (_, n: string, c: string) => `puts ${n === '1' ? 'a' : n} ${c.toLowerCase()} counter${n === '1' ? '' : 's'} on`).replace(/: (?:\{[^}]+\})*[^.]{0,400} until end of turn\.?$/s, (m) => (m.length > 60 ? '' : m));
    if (text.length > 170 && / activates /.test(text)) text = text.replace(/: .*$/s, '');
    const p2 = plainLog(text, e.refs, nameOf).trim();
    const loss = LOSS.exec(p2);
    if (loss && last?.tally && last.verb === loss[2]) {
      last.tally.set(loss[1]!, (last.tally.get(loss[1]!) ?? 0) + Number(loss[3]));
      last.text = lifeText(last.tally, loss[2]!);
      last.seq = e.seq;
      last.plain = '';
      continue;
    }
    const cause = { by: e.by ? { id: e.by, name: plainLog(e.by, e.refs, nameOf), say: e.by } : undefined, extraFrom: e.extraFrom };
    const again = last && last.plain === p2 && last.why === why;
    const causes = again ? [...(last.causes ?? []), cause] : [cause];
    const times = trig > 0 ? timesWhy(causes) : undefined;
    const said = times ? { text: `${text} ${times}`, counted: true } : { text: text.replace(/\.$/, ''), counted: false };
    if (again) {
      if (last.detail !== detail) last.detail = why;
      // the names in the line come from all the entries it stands for
      Object.assign(last, said, { causes, count: last.count + 1, seq: e.seq, entry: { ...last.entry, refs: { ...last.entry.refs, ...e.refs } } });
      continue;
    }
    const kind: FeedEvent['kind'] = trig > 0 ? 'trigger' : / casts | activates | plays | puts a copy /.test(p2) ? 'cast' : /\bdies\b|\bdestroyed\b|\bsacrifices\b|\bgraveyard\b/.test(p2) ? 'death' : loss ? 'life' : /\bdeals?\b.*\bdamage\b|^Combat damage|^First-strike|Commander damage/.test(p2) ? 'damage' : /\battacks?\b|\bblock/.test(p2) ? 'combat' : 'other';
    out.push({ ...base, kind, ...said, plain: p2, why, causes, ...(detail ? { detail } : {}), ...(loss ? { tally: new Map([[loss[1]!, Number(loss[3])]]), verb: loss[2] } : {}) });
  }
  return out;
}
