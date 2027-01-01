import type { Decision, DecisionResponse, PlayerId } from '@commandery/shared';
import type { G } from './core.js';
import type { GameObject, StackItem } from './state.js';
import { chars, hasKeyword } from './characteristics.js';

/** Loops that go on by themselves, CR 104.4b */
const START = 12;
const SAME_CYCLES = 8;
const GROWING_CYCLES = 30;
const KNOWN_CYCLES = 2;
const MAX_PERIOD = 80;
const MAX_TICKS = 20_000;
const MAX_NEW_PERMANENTS = 1000;
const KEEP = MAX_PERIOD * GROWING_CYCLES + 1;

export const LOOP_NOTE = 'This keeps repeating. If nobody stops it, the game is a draw.';
export const LOOP_REASON = 'an endless loop that nobody stopped';

export type Snap = Map<string, number>;
interface Tick { key: string; snap: Snap; rng: string }
type Verdict = { kind: 'endless'; period: number } | { kind: 'skip'; cycles: number; step: Snap } | null;

/** Changes that never end a loop */
const isStat = (k: string) => k.startsWith('stat|');
/** Going up ends it */
const endsUp = (k: string) => /^(poison|worst|shrink)\|/.test(k);

export function objName(g: G, o: GameObject): string {
  if (o.copyFace) return o.copyFace.name;
  return o.token ? `t:${o.token.script}:${o.token.face.name}` : `${o.cardId}/${o.faceIndex}`;
}

export function snapshot(g: G): Snap {
  const s = g.s;
  const m: Snap = new Map();
  const add = (k: string, n = 1) => { if (n) m.set(k, (m.get(k) ?? 0) + n); };
  for (const p of s.players) {
    if (p.status !== 'playing') continue;
    m.set(`life|${p.id}`, p.life);
    m.set(`poison|${p.id}`, p.poison);
    m.set(`stat|gained|${p.id}`, p.lifeGained);
    m.set(`stat|lost|${p.id}`, p.lifeLost);
    for (const [c, n] of Object.entries(p.counters)) add(`pc|${p.id}|${c}`, n);
    for (const [c, n] of Object.entries(p.mana)) add(`mana|${p.id}|${c}`, n);
    const z = s.lists[p.id];
    add(`library|${p.id}`, z.library.length);
    for (const zone of ['hand', 'graveyard', 'exile', 'command'] as const) for (const id of z[zone]) { const o = s.objects[id]; if (o) add(`${zone}|${p.id}|${objName(g, o)}`); }
  }
  for (const id of s.battlefield) {
    const o = s.objects[id];
    if (!o) continue;
    const name = objName(g, o);
    const host = o.attachedTo ? s.objects[o.attachedTo] : undefined;
    add(`bf|${o.controller}|${name}|${o.tapped ? 't' : ''}${o.phasedOut ? 'p' : ''}${o.faceDown ? 'd' : ''}|${host ? objName(g, host) : o.attachedTo ?? ''}`);
    // Stuffy Doll and Pariah
    if (o.damage && !hasKeyword(chars(g, o), 'Indestructible')) { const k = `worst|${o.controller}|${name}`; m.set(k, Math.max(m.get(k) ?? 0, o.damage)); }
    for (const [c, n] of Object.entries(o.counters)) add(`${c === 'M1M1' ? 'shrink' : 'counter'}|${o.controller}|${name}|${c}`, n);
  }
  for (const e of s.effects) if ((e.mods.addToughness ?? 0) < 0) add('shrink|effects');
  for (const it of s.stack) add(`stack|${keyOf(it)}`);
  const top = s.stack[s.stack.length - 1];
  if (top) { add('x', top.x); add('amount', top.event?.amount ?? 0); }
  add('combat', s.combat?.attackers.length ?? 0);
  add('extraTurns', s.extraTurns.length);
  return m;
}

export const keyOf = (it: StackItem) => `${it.kind}|${it.controller}|${it.sourceName}|${it.trigger?.raw ?? ''}|${it.ability.raw}`;

export function diff(a: Snap, b: Snap): Snap {
  const d: Snap = new Map();
  for (const [k, n] of b) { const x = n - (a.get(k) ?? 0); if (x) d.set(k, x); }
  for (const [k, n] of a) if (!b.has(k)) d.set(k, -n);
  return d;
}
export const same = (a: Snap, b: Snap) => a.size === b.size && [...a].every(([k, n]) => b.get(k) === n);

export class LoopWatch {
  /** A loop was found and the players were told */
  known = false;
  private ticks: Tick[] = [];
  private count = 0;
  private permanents = 0;
  private drawAt = 0;
  private open = false;

  /** Someone did something else */
  reset(): void {
    this.ticks = [];
    this.count = 0;
    this.drawAt = 0;
    this.open = false;
  }
  clear(): void { this.reset(); this.known = false; }
  get warned(): boolean { return this.drawAt > 0; }

  answered(g: G, d: Decision, r: DecisionResponse): string {
    const kind = choiceKind(d, r);
    if (kind === 'free') this.reset();
    else if (kind === 'required' && !isBot(g, d.player)) this.open = true;
    return kind;
  }

  tick(g: G, canAct: () => boolean): 'draw' | 'warn' | null {
    if (!this.count++) this.permanents = g.s.battlefield.length;
    if (this.drawAt) return this.count > this.drawAt ? 'draw' : null;
    if (!this.known && this.count <= START) return null;
    const v = this.look(g);
    if (v?.kind === 'skip') { skipAhead(g, v.cycles, v.step); this.ticks = []; return null; }
    if (!v) return null;
    if (!this.open && !canAct()) return 'draw';
    this.known = true;
    this.drawAt = this.count + v.period;
    return 'warn';
  }

  private look(g: G): Verdict {
    const top = g.s.stack[g.s.stack.length - 1]!;
    this.ticks.push({ key: keyOf(top), snap: snapshot(g), rng: g.s.rng.join() });
    if (this.ticks.length > KEEP * 2) this.ticks = this.ticks.slice(-KEEP);
    if (this.count > MAX_TICKS || g.s.battlefield.length - this.permanents > MAX_NEW_PERMANENTS) return { kind: 'endless', period: 1 };
    const t = this.ticks, last = t.length - 1;
    const repeats = (p: number, cycles: number) => {
      if (last < p * cycles) return false;
      for (let i = last; i > last - p * (cycles - 1); i--) if (t[i]!.key !== t[i - p]!.key) return false;
      return true;
    };
    const least = this.known ? KNOWN_CYCLES : SAME_CYCLES;
    for (let p = 1; p <= MAX_PERIOD && p * least <= last; p++) {
      if (!repeats(p, least)) continue;
      const at = (j: number) => t[last - j * p]!;
      if (at(0).rng !== at(1).rng) continue;
      const step = diff(at(1).snap, at(0).snap);
      const steady = (cycles: number) => { for (let j = 1; j < cycles; j++) if (!same(diff(at(j + 1).snap, at(j).snap), step)) return false; return true; };
      const moving = [...step].filter(([k]) => !isStat(k));
      if (!moving.length) { if (steady(least)) return { kind: 'endless', period: p }; continue; }
      if (!repeats(p, GROWING_CYCLES) || !steady(GROWING_CYCLES)) continue;
      const now = at(0).snap;
      const ending = moving.filter(([k, n]) => {
        const v = now.get(k) ?? 0;
        // Platinum Angel
        if (k.startsWith('life|')) return n < 0 && v > 0;
        if (k.startsWith('poison|')) return n > 0 && v < 10;
        return endsUp(k) ? n > 0 : n < 0;
      });
      if (!ending.length) return { kind: 'endless', period: p };
      if (moving.every(([k]) => k.startsWith('life|'))) {
        const left = Math.min(...ending.map(([k, n]) => Math.floor(now.get(k)! / -n))) - 5;
        if (left > 100) return { kind: 'skip', cycles: left, step };
      }
    }
    return null;
  }
}

/** Sanguine Bond and Exquisite Blood against a huge life total */
function skipAhead(g: G, cycles: number, step: Snap): void {
  for (const p of g.alivePlayers()) {
    p.life += cycles * (step.get(`life|${p.id}`) ?? 0);
    p.lifeGained += cycles * (step.get(`stat|gained|${p.id}`) ?? 0);
    p.lifeLost += cycles * (step.get(`stat|lost|${p.id}`) ?? 0);
  }
  g.touch();
  g.log(`This repeats ${cycles.toLocaleString('en-US')} more times.`);
}

export const isBot = (g: G, pid: PlayerId): boolean => !!g.cfg.seats.find((x) => x.id === pid)?.bot;

/** 'free': something the player didn't have to do */
export function choiceKind(d: Decision, r: DecisionResponse): 'none' | 'required' | 'free' {
  if (r.kind === 'cancel') return d.kind === 'chooseTargets' && d.decline ? 'free' : 'none';
  switch (d.kind) {
    case 'priority': return r.kind === 'action' && d.actions.find((a) => a.id === r.actionId)?.type === 'pass' ? 'none' : 'free';
    case 'chooseTargets':
      if (d.decline || d.specs.some((x) => x.min === 0 && x.legal.length)) return 'free';
      return d.specs.some((x) => x.legal.length > x.min) ? 'required' : 'none';
    case 'chooseCards': return d.from.length <= d.min || !d.from.length ? 'none' : d.min === 0 ? 'free' : 'required';
    case 'chooseOption': {
      const on = d.options.filter((o) => !o.disabled);
      if (on.length <= d.min) return 'none';
      if (d.purpose === 'commanderZone') return 'required';
      return d.min === 0 || on.some((o) => o.id === 'no') ? 'free' : 'required';
    }
    case 'chooseNumber': return d.min === d.max ? 'none' : 'free';
    case 'arrange': return d.cards.length > 1 ? 'required' : 'none';
    case 'chooseMana': case 'distribute': case 'manualResolve': return 'required';
    default: return 'free';
  }
}
