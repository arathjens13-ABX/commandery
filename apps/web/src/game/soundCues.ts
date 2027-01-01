import type { Color, GameView, ObjectId, PlayerId } from '@commandery/shared';
import { sfx } from '../sound/player';
import type { SoundName } from '../sound/names';
import { chargesBetween, blocksBetween, exitsBetween, isWipe, tapsBetween, type ExitDest } from './boardFlow';
import { rollsBetween } from './dice';
import { effectsBetween, type EffectBeat } from './effects';
import { hitsBetween, type Hit } from './hits';
import { momentsBetween } from './moments';

export interface Cue {
  name: SoundName;
  /** Milliseconds from now. */
  wait: number;
  gain?: number;
  id?: ObjectId;
  player?: PlayerId;
}

const CAST: Record<Color, SoundName> = { W: 'castW', U: 'castU', B: 'castB', R: 'castR', G: 'castG' };
export const castSound = (colors: readonly Color[] | undefined): SoundName => (colors?.length === 1 ? CAST[colors[0]!] : 'castM');
export const exitSound = (dest: ExitDest): SoundName => (dest === 'exile' ? 'exile' : dest === 'graveyard' || dest === 'gone' ? 'die' : 'bounce');
export const BIG_HIT = 5;
export const hitSound = (h: Pick<Hit, 'kind' | 'amount' | 'combat'>): SoundName =>
  h.kind === 'gain' ? 'heal' : h.kind === 'loss' ? 'lose' : h.combat ? (h.amount >= BIG_HIT ? 'hitBig' : 'hit') : 'burn';
export function effectSound(fx: EffectBeat): SoundName | null {
  if (fx.kind === 'pass') return 'crown';
  if (fx.kind === 'table') return 'flip';
  switch (fx.tone) {
    case 'poison': case 'rad': return 'poison';
    case 'plus': return 'plus';
    case 'minus': return 'minus';
    case 'blessing': return 'crown';
    case 'counter': case 'energy': case 'experience': return 'token';
    default: return null;
  }
}

const seqOf = (v: GameView) => v.log.reduce((m, e) => Math.max(m, e.seq), 0);
const MOST = 7;
const RUSHED: ReadonlySet<SoundName> = new Set(['out', 'wipe', 'commander']);

export interface How {
  moving: boolean;
  dice: boolean;
  /** Whole turns fly by */
  rush: boolean;
}

export function cuesBetween(prev: GameView | null, next: GameView, { moving, dice, rush }: How): Cue[] {
  if (!prev || prev.gameId !== next.gameId || next.turn < prev.turn || next.turn > prev.turn + 1) return [];
  const out: Cue[] = [];
  const you = next.you;
  const near = (pid: PlayerId | undefined) => (!you || pid === you ? 1 : 0.65);
  const add = (name: SoundName, wait = 0, more: Omit<Cue, 'name' | 'wait'> = {}) => { out.push({ name, wait, ...more }); };
  const since = seqOf(prev);

  const m = momentsBetween(prev, next);
  const exits = exitsBetween(prev, next);
  const wiped = isWipe(exits);

  for (const k of m.knockouts) add('out', 0, { player: k.player });
  m.countered.slice(0, 2).forEach((c, i) => add('counter', 260 + i * 250, { player: c.owner }));
  for (const id of m.commanders.slice(0, 2)) add('commander', moving ? 330 : 0, { id });

  const charges = chargesBetween(prev, next);
  if (charges.length) add('attack', 0, { id: charges[0]!.id });
  blocksBetween(prev, next).slice(0, 3).forEach((b, i) => add('block', (moving ? 330 : 120) + i * 180, { id: b.id }));

  if (!moving) {
    const hits = hitsBetween(prev, next, since);
    const kinds = new Map<SoundName, Hit>();
    for (const h of hits) if (h.amount) kinds.set(hitSound(h), h);
    if (kinds.has('hitBig')) kinds.delete('hit');
    [...kinds].forEach(([name, h], i) => add(name, 180 + i * 140, h.to.kind === 'player' ? { player: h.to.id } : { id: h.to.id }));
    if (wiped) add('wipe', 150);
    else [...new Map(exits.map((e) => [exitSound(e.dest), e]))].forEach(([name, e], i) => add(name, (hits.length ? 420 : 160) + i * 140, { player: e.owner }));
    for (const fx of effectsBetween(prev, next)) {
      const name = effectSound(fx);
      if (name && !out.some((c) => c.name === name)) add(name, 320);
    }
  }
  if (!dice) for (const r of rollsBetween(prev, next, since).slice(0, 1)) add(r.kind === 'coin' ? 'coin' : 'slam');

  const before = new Set(prev.stack.map((s) => s.id));
  const fresh = next.stack.filter((s) => !before.has(s.id));
  fresh.filter((s) => s.kind === 'spell').slice(0, 2).forEach((s, i) => {
    add(castSound(next.objects[s.sourceId ?? '']?.colors ?? prev.objects[s.sourceId ?? '']?.colors), i * 220, { gain: near(s.controller), player: s.controller });
  });
  fresh.filter((s) => s.kind !== 'spell').slice(0, 3).forEach((s, i) => add('trigger', 40 + i * 110, { gain: near(s.controller), player: s.controller }));

  const lands: Cue[] = [];
  const placed: Cue[] = [];
  for (const z of Object.values(next.zones)) for (const id of z.battlefield) {
    const o = next.objects[id];
    if (!o || o.isToken || o.isCommander || prev.objects[id]?.zone === 'battlefield') continue;
    (o.types?.includes('land') ? lands : placed).push({ name: o.types?.includes('land') ? 'land' : 'place', wait: 0, id, gain: near(o.controller) });
  }
  const arrive = moving ? 200 : 60;
  [...placed.slice(0, 3), ...lands.slice(0, 3)].forEach((c, i) => out.push({ ...c, wait: arrive + i * 110 }));
  const tiles = m.tokens.length;
  for (let i = 0; i < Math.min(4, tiles); i++) add('token', 80 + i * Math.max(80, Math.min(110, 1100 / tiles)), { id: m.tokens[i] });
  if (m.attached.length) add('equip', moving ? 300 : 60, { id: m.attached[0]!.to });
  if (m.flipped.length) add('flip', 0, { id: m.flipped[0] });

  const libs = next.log.filter((e) => e.seq > since && /\bshuffles\b/.test(e.text)).length;
  if (libs) add('shuffle', 0, { gain: 0.8 });
  for (const d of m.draws) for (let i = 0; i < Math.min(4, d.n); i++) add('draw', i * 90, { gain: near(d.player), player: d.player });
  for (const d of m.mills) for (let i = 0; i < Math.min(4, d.ids.length); i++) add('draw', 40 + i * 100, { gain: near(d.player), player: d.player });

  const { tapped, untapped } = tapsBetween(prev, next);
  if (untapped.length > 1) add('untap', 0, { gain: near(next.objects[untapped[0]!]?.controller) });
  const mana = tapped.filter((id) => !next.objects[id]?.attacking);
  for (let i = 0; i < Math.min(3, mana.length); i++) add('tap', i * 85, { id: mana[i], gain: near(next.objects[mana[i]!]?.controller) });

  const kept = rush ? out.filter((c) => RUSHED.has(c.name)) : out;
  const names = [...new Set(kept.map((c) => c.name))].slice(0, MOST);
  return kept.filter((c) => names.includes(c.name));
}

// ------------------------------------------------------------------ playing them ----
const esc = (s: string) => (typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(s) : s);
function middle(sel: string): number | undefined {
  for (const el of document.querySelectorAll(sel)) {
    const r = el.getBoundingClientRect();
    if (r.width) return r.left + r.width / 2;
  }
  return undefined;
}
export function playCue(c: Cue): void {
  const x = c.id ? middle(`.tile[data-id="${esc(c.id)}"], .tile[data-members~="${esc(c.id)}"]`) : c.player ? middle(`[data-player="${esc(c.player)}"]`) : undefined;
  sfx(c.name, { wait: c.wait, gain: c.gain, x });
}
