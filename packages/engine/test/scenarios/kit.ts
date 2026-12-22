// Scenario kit: play multi-card interactions through the public decision API and keep a readable transcript of every
// prompt a player would see, so both the rules outcome and the wording can be checked.
import type { Decision, DecisionResponse, ObjectId, PlayerId, Step, TargetRef } from '@commandery/shared';
import { createGame } from '../../src/game.js';
import type { GameImpl } from '../../src/game.js';
import { botRespond } from '../../src/bot.js';
import { chars } from '../../src/characteristics.js';
import type { Chars } from '../../src/characteristics.js';
import { createCardObject } from '../../src/ops.js';
import type { GameObject } from '../../src/state.js';
import { c } from '../boardSetup.js';
import { addMana, drive, keepAll } from '../helpers.js';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DATA_DIR, loadDbSync } from '../../src/tools/shared.js';

const db = loadDbSync();
const SUP = ((j) => j.cards ?? j)(JSON.parse(readFileSync(join(DATA_DIR, 'support.json'), 'utf8'))) as Record<string, { level: string; unsupported: string[] }>;
export interface Side { bf?: string[]; hand?: string[]; gy?: string[]; exile?: string[]; /** first = top */ lib?: string[]; cmd?: string; life?: number }
type D<K extends Decision['kind']> = Extract<Decision, { kind: K }>;
/** A scripted answer: `on` matches "kind prompt"; used once unless `keep`. */
export interface Ans { on: RegExp; do: (d: Decision, s: Scenario, p: PlayerId) => DecisionResponse | undefined; keep?: boolean; who?: PlayerId }

export class Scenario {
  game: GameImpl;
  p: PlayerId[] = [];
  out: string[] = [];
  auto: string[] = [];
  private seen = 0;
  turnOf = '';
  private names = new Map<string, string>();
  queue: Ans[] = [];
  constructor(sides: Side[], o: { seats?: number; format?: 'commander' } = {}) {
    const n = Math.max(o.seats ?? 2, sides.length);
    this.game = createGame({
      gameId: 'scn', format: 'commander', seed: '12'.repeat(16), rated: false, cards: db,
      seats: Array.from({ length: n }, (_, i) => ({ id: `p${i + 1}`, name: `P${i + 1}`, commanders: [c('Kenrith, the Returned King')], library: Array.from({ length: 40 }, (_, k) => c(k % 2 ? 'Forest' : 'Swamp')) })),
    }) as GameImpl;
    keepAll(this.game);
    // seat order from the active player: me = p[0], the next players in turn order after it
    const ids = this.game.g.s.players.map((x) => x.id);
    const at = ids.indexOf(this.game.g.s.activePlayer);
    this.p = ids.map((_, i) => ids[(at + i) % ids.length]);
    sides.forEach((sd, i) => {
      const pid = this.p[i];
      if (sd.life) this.g.player(pid).life = sd.life;
      if (sd.cmd) this.setCommander(pid, sd.cmd);
      for (const x of sd.bf ?? []) this.put(pid, x);
      for (const x of sd.hand ?? []) this.put(pid, x, 'hand');
      for (const x of sd.gy ?? []) this.put(pid, x, 'graveyard');
      for (const x of sd.exile ?? []) this.put(pid, x, 'exile');
      for (const x of [...(sd.lib ?? [])].reverse()) this.put(pid, x, 'library');
    });
    this.until((s) => s.g.s.step === 'main1' && s.top()?.player === s.me);
    this.out = []; this.seen = this.g.s.log.length;
  }
  get g() { return this.game.g; }
  get me() { return this.p[0]; }
  get opp() { return this.p[1]; }
  top() { return this.game.pending(); }
  put(pid: PlayerId, name: string, zone: 'battlefield' | 'hand' | 'graveyard' | 'library' | 'exile' = 'battlefield'): ObjectId {
    const o = createCardObject(this.g, c(name).id, pid, zone);
    if (zone === 'battlefield') {
      o.ctrlTs = 0;
      const f = c(name).faces[0] as { loyalty?: string | number };
      if (f.loyalty !== undefined && Number(f.loyalty) > 0) o.counters.LOYALTY = Number(f.loyalty);
    }
    this.sync();
    return o.id;
  }
  /** Turn the seat's commander card in the command zone into another card. */
  setCommander(pid: PlayerId, name: string) {
    const id = this.g.s.lists[pid].command[0];
    const o = this.g.s.objects[id];
    const pl = this.g.player(pid);
    const key = `${pid}:${c(name).id}`;
    pl.commanderKeys = [key]; pl.cmdrCasts = { [key]: 0 };
    o.cardId = c(name).id; o.commanderKey = key;
    this.sync();
  }
  sync() { this.g.touch(); this.game.refreshPending(); }
  obj(id: ObjectId): GameObject { return this.g.s.objects[id]; }
  ch(id: ObjectId): Chars { return chars(this.g, this.obj(id)); }
  name(id: string): string { const o = this.g.s.objects[id]; return o ? chars(this.g, o).name || '(face-down)' : this.g.s.players.find((x) => x.id === id)?.name ?? id; }
  all(name: string, pid?: PlayerId): ObjectId[] { return this.g.s.battlefield.filter((id) => this.name(id) === name && (!pid || this.obj(id).controller === pid) && !this.obj(id).phasedOut); }
  one(name: string, pid?: PlayerId): ObjectId { const r = this.all(name, pid)[0]; if (!r) throw new Error(`no ${name} on the battlefield; have ${this.bf().join(', ')}`); return r; }
  bf(pid?: PlayerId): string[] { return this.g.s.battlefield.filter((id) => !pid || this.obj(id).controller === pid).map((id) => this.name(id)); }
  zone(z: 'hand' | 'graveyard' | 'library' | 'exile' | 'command', pid = this.me): string[] { return this.g.s.lists[pid][z].map((id) => this.name(id)); }
  pt(id: ObjectId): string { const x = this.ch(id); return `${x.power}/${x.toughness}`; }
  life(pid = this.me): number { return this.g.player(pid).life; }
  count(name: string, pid?: PlayerId) { return this.all(name, pid).length; }
  ctr(id: ObjectId, k = 'P1P1') { return this.obj(id)?.counters?.[k] ?? 0; }
  mana(pid = this.me, n = 12) { addMana(this.game, pid, { W: n, U: n, B: n, R: n, G: n, C: n }); this.game.refreshPending(); }
  private flushLog() { const L = this.g.s.log; for (; this.seen < L.length; this.seen++) this.out.push('      · ' + L[this.seen].text.replace(/\[\[(\w+)\]\]/g, (_, i) => { const n = this.name(i); return n !== i ? (this.names.set(i, n), n) : this.names.get(i) ?? i; })); for (const o of Object.values(this.g.s.objects)) if (o.zone !== 'library') this.names.set(o.id, this.name(o.id)); }
  private show(d: Decision): string {
    const n = (r: string) => this.name(r);
    switch (d.kind) {
      case 'chooseTargets': return d.specs.map((s) => `${s.prompt} [${s.min}-${s.max}] {${s.legal.map((t) => n(t.id)).join(', ')}}`).join(' ;; ');
      case 'chooseCards': return `[${d.min}-${d.max}] {${d.from.map(n).join(', ')}}`;
      case 'chooseOption': return `(${d.purpose}) [${d.min}-${d.max}] {${d.options.map((o) => o.label).join(' | ')}}`;
      case 'chooseNumber': return `[${d.min}-${d.max}]`;
      case 'arrange': return `{${d.cards.map(n).join(', ')}} -> ${d.piles.map((x) => `${x.label}[${x.min}-${x.max}]`).join(' / ')}`;
      case 'distribute': return `${d.total} among {${d.targets.map((t) => `${n(t.ref.id)}[${t.min}-${t.max ?? '∞'}]`).join(', ')}}`;
      case 'payMana': return d.cost;
      case 'declareAttackers': return `{${d.attackers.map((a) => `${n(a.id)}${a.mustAttack ? '!' : ''}→${a.canAttack.map((t) => n(t.id)).join('/')}`).join(', ')}}`;
      case 'declareBlockers': return `{${d.blockers.map((b) => `${n(b.id)}:${b.canBlock.map(n).join('/')}`).join(', ')}}`;
      case 'chooseMana': return `${d.amount} of ${d.colors.join('')}`;
      case 'manualResolve': return d.text;
      default: return '';
    }
  }
  private showR(r: DecisionResponse, d: Decision): string {
    const n = (x: string) => this.name(x);
    switch (r.kind) {
      case 'targets': return Object.values(r.targets).map((t) => t.map((x) => n(x.id)).join('+') || '(none)').join(' ;; ');
      case 'cards': return r.cards.map(n).join('+') || '(none)';
      case 'options': return r.ids.map((i) => (d as D<'chooseOption'>).options.find((o) => o.id === i)?.label ?? i).join('+') || '(none)';
      case 'number': return String(r.value);
      case 'distribute': return r.amounts.map((a) => `${n(a.ref.id)}=${a.amount}`).join(', ');
      case 'attackers': return r.attacks.map((a) => `${n(a.attacker)}→${n(a.target.id)}`).join(', ') || '(none)';
      case 'blockers': return r.blocks.map((a) => `${n(a.blocker)}→${n(a.attacker)}`).join(', ') || '(none)';
      case 'arrange': return Object.entries(r.piles).map(([k, v]) => `${k}: ${v.map(n).join(',')}`).join(' / ');
      default: return r.kind;
    }
  }
  /** Play on: everyone passes priority; decisions use the scripted answers, then the practice bot. */
  until(stop: (s: Scenario) => boolean, max = 1500): this {
    drive(this.game, (p) => {
      this.flushLog();
      const d = p.decision;
      if (d.kind === 'priority') return stop(this) ? 'stop' : undefined;
      if (d.kind === 'payMana') return this.answer(d, p.player, () => (d.canAutoPay ? { kind: 'payMana', auto: true } : botRespond(this.game, p.player)));
      if (d.kind === 'declareAttackers') return this.answer(d, p.player, () => ({ kind: 'attackers', attacks: [] }));
      if (d.kind === 'declareBlockers') return this.answer(d, p.player, () => ({ kind: 'blockers', blocks: [] }));
      return this.answer(d, p.player, () => botRespond(this.game, p.player), true);
    }, max);
    this.flushLog();
    return this;
  }
  private answer(d: Decision, who: PlayerId, dflt: () => DecisionResponse, note = false): DecisionResponse {
    const key = `${d.kind} ${d.prompt}`;
    let r: DecisionResponse | undefined; let scripted = false;
    for (let i = 0; i < this.queue.length; i++) {
      const a = this.queue[i];
      if (!a.on.test(key) || (a.who && a.who !== who)) continue;
      r = a.do(d, this, who);
      if (!r) continue;
      if (!a.keep) this.queue.splice(i, 1);
      scripted = true;
      break;
    }
    r ??= dflt();
    const quiet = !scripted && !note;
    if (!quiet) this.out.push(`   ? ${this.name(who)} ${d.kind}${d.sourceId ? ` <${this.name(d.sourceId)}>` : ''} "${d.prompt}" ${this.show(d)}  ⇒ ${this.showR(r, d)}${scripted ? '' : '   (bot)'}`);
    return r;
  }
  get idle() { return this.g.s.stack.length === 0 && this.g.s.pending.length === 0; }
  settle() { return this.until((s) => s.idle); }
  actions(pid?: PlayerId) { const p = this.top(); return p?.decision.kind === 'priority' && (!pid || p.player === pid) ? p.decision.actions : []; }
  labels() { return this.actions().map((a) => a.label); }
  /** Take a priority action (by label or predicate). `hold`: leave it on the stack. */
  do(what: RegExp | ((a: ReturnType<Scenario['actions']>[number]) => boolean), answers: Ans[] = [], o: { hold?: boolean; mana?: boolean } = {}): this {
    const p = this.top()!;
    if (o.mana !== false) this.mana(p.player);
    const q = this.top()!;
    const acts = this.actions();
    const a = acts.find((x) => (what instanceof RegExp ? what.test(x.label) : what(x)));
    if (!a) throw new Error(`no action ${what}; have ${acts.map((x) => x.label).join(' | ')}`);
    this.queue.unshift(...answers);
    this.out.push(`>> ${this.name(q.player)}: ${a.label}`);
    const r = this.game.respond(q.player, q.decision.id, { kind: 'action', actionId: a.id });
    if (!r.ok) throw new Error('rejected: ' + JSON.stringify(r));
    if (o.hold) this.until(() => true); else this.settle();
    return this;
  }
  cast(name: string, answers: Ans[] = [], o: { hold?: boolean; alt?: string; mana?: boolean } = {}) {
    return this.do((a) => a.type === 'cast' && this.name(a.card) === name && (o.alt === undefined || (a as { alt?: string }).alt === o.alt), answers, o);
  }
  /** Give the priority to `pid` (others pass). */
  to(pid: PlayerId, step?: Step) { return this.until((s) => s.top()?.player === pid && (!step || s.g.s.step === step)); }
  /** Stop at every step for this player, so responses are possible. */
  stops(pid: PlayerId) { const all: Step[] = ['upkeep', 'draw', 'main1', 'beginCombat', 'declareAttackers', 'declareBlockers', 'combatDamage', 'endCombat', 'main2', 'end'] as Step[]; this.game.setStops(pid, { myTurn: all, opponentsTurn: all, autoPassNoActions: false }); return this; }
  attack(list: [ObjectId, PlayerId | ObjectId][], answers: Ans[] = [], end: (s: Scenario) => boolean = (s) => s.g.s.activePlayer !== s.turnOf || s.g.s.step === 'main2' || s.g.s.step === 'end') {
    const turnOf = this.turnOf = this.g.s.activePlayer;
    this.queue.push({ on: /^declareAttackers/, who: turnOf, do: () => ({ kind: 'attackers', attacks: list.map(([attacker, t]) => ({ attacker, target: (this.g.s.players.some((x) => x.id === t) ? { kind: 'player', id: t } : { kind: 'object', id: t }) as TargetRef })) }) }, ...answers);
    this.out.push('>> combat');
    return this.until(end);
  }
  nextTurn(pid?: PlayerId, step: Step = 'main1') { const t = this.g.s.turn; return this.until((s) => s.g.s.turn > t && (!pid || s.g.s.activePlayer === pid) && s.g.s.step === step && s.idle); }
  text() { this.flushLog(); return this.out.join('\n'); }
}

// ---- answer builders
const match = (s: Scenario, id: string, w: string | RegExp) => id === w || (typeof w === 'string' ? s.name(id) === w : w.test(s.name(id)));
/** Targets: one entry per spec, by name / id / list. */
export const T = (...w: (string | RegExp | (string | RegExp)[])[]): Ans => ({ on: /^chooseTargets/, do: (d, s) => {
  if (d.kind !== 'chooseTargets') return undefined;
  const targets: Record<string, TargetRef[]> = {}; let ok = true;
  d.specs.forEach((sp, i) => {
    const want = ([] as (string | RegExp)[]).concat(w[i] ?? []);
    const used: TargetRef[] = [];
    for (const x of want) { const t = sp.legal.find((l) => !used.includes(l) && match(s, l.id, x)); if (!t) { ok = false; return; } used.push(t); }
    targets[sp.id] = used;
  });
  return ok ? { kind: 'targets', targets } : undefined;
} });
export const C = (on: RegExp, ...w: (string | RegExp)[]): Ans => ({ on: new RegExp('^chooseCards.*' + on.source, 'is'), do: (d, s) => {
  if (d.kind !== 'chooseCards') return undefined;
  const used: ObjectId[] = [];
  for (const x of w) { const t = d.from.find((l) => !used.includes(l) && match(s, l, x)); if (!t) return undefined; used.push(t); }
  return { kind: 'cards', cards: used };
} });
export const O = (on: RegExp, ...pick: RegExp[]): Ans => ({ on: new RegExp('^chooseOption.*' + on.source, 'is'), do: (d) => {
  if (d.kind !== 'chooseOption') return undefined;
  const ids = pick.map((p) => d.options.find((o) => p.test(o.label) || p.test(o.id))?.id);
  if (ids.some((x) => !x)) return undefined;
  return { kind: 'options', ids: ids as string[] };
} });
export const N = (on: RegExp, value: number): Ans => ({ on: new RegExp('^chooseNumber.*' + on.source, 'is'), do: () => ({ kind: 'number', value }) });
export const B = (...pairs: [ObjectId, ObjectId][]): Ans => ({ on: /^declareBlockers/, do: (d) => (d.kind === 'declareBlockers' && pairs.some(([b]) => d.blockers.some((x) => x.id === b)) ? { kind: 'blockers', blocks: pairs.map(([blocker, attacker]) => ({ blocker, attacker })) } : undefined) });
export const keep = (a: Ans): Ans => ({ ...a, keep: true });
export const by = (who: PlayerId, a: Ans): Ans => ({ ...a, who });
export const YES = (on = /./): Ans => keep(O(on, /^(yes|pay|ok)\b/i));

// ---- runner
type Case = { name: string; run: (check: (what: string, got: unknown, want: unknown) => void) => Scenario | void };
const cases: Case[] = [];
export const scn = (name: string, run: Case['run']) => { cases.push({ name, run }); };
export function runAll() {
  const only = process.argv[2]; const verbose = process.argv.includes('-v');
  let bad = 0;
  for (const k of cases) {
    if (only && only !== '-v' && !new RegExp(only, "i").test(k.name)) continue;
    const fails: string[] = []; let s: Scenario | void = undefined; let last: Scenario | undefined;
    const chk = (what: string, got: unknown, want: unknown) => { if (JSON.stringify(got) !== JSON.stringify(want)) fails.push(`${what}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); };
    (globalThis as { __last?: Scenario }).__last = undefined;
    try { s = k.run(chk); } catch (e) { fails.push('THREW ' + (e as Error).message.slice(0, 500)); }
    last = (s as Scenario | undefined) ?? (globalThis as { __last?: Scenario }).__last;
    console.log(`${fails.length ? '✗' : '✓'} ${k.name}`);
    for (const f of fails) console.log('    ' + f);
    if (last && fails.length) { const gaps = new Set<string>(); for (const o of Object.values(last.g.s.objects)) if (o.cardId && o.zone !== 'library') { const lv = SUP[o.cardId]; if (lv && lv.level !== 'full') gaps.add(`${o.cardId}:${lv.level}(${lv.unsupported.join(',')})`); } if (gaps.size) console.log('    KNOWN GAPS ' + [...gaps].join(' ')); }
    if (last?.queue.some((q) => !q.keep)) console.log('    unused answers: ' + last.queue.filter((q) => !q.keep).map((q) => q.on.source).join(' , '));
    if (fails.length) bad++;
    if ((verbose || fails.length) && last) console.log(last.text().split('\n').filter((l) => !/maximum hand size|to hand size/.test(l)).slice(-26).map((l) => l.slice(0, 420)).map((l) => '    | ' + l).join('\n'));
  }
  console.log(`${bad} failing of ${cases.length}`);
}
export const S = (sides: Side[], o?: { seats?: number }) => { const s = new Scenario(sides, o); (globalThis as { __last?: Scenario }).__last = s; return s; };
