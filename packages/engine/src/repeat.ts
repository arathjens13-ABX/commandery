import type { Decision, DecisionResponse, LegalAction, ObjectId, PlayerId, TargetRef } from '@commandery/shared';
import type { G } from './core.js';
import { landPlaysLeft, type ActionAux } from './cast.js';
import type { DecisionReq, Gen } from './util.js';
import { chars, hasKeyword } from './characteristics.js';
import { diff, isBot, keyOf, objName, same, snapshot as board, type Snap } from './loopWatch.js';

/** Repeating a combo, CR 732.2a */
const MOST_NUMBERS = 1_000_000;
const MOST_TIMES = 200;
const MAX_STEPS = 60;
const MAX_MARKS = 80;
/** Using something up: worth offering from here */
const WORTH_IT = 5;
const MOST_LISTED = 1000;
const MAX_ASKED = 12;

type Ref = { id: ObjectId; name: string; controller: PlayerId; tapped: boolean; zone: string; land: boolean };
interface Step { question: string; d: DecisionReq; r: DecisionResponse; refs: Map<string, Ref>; stack: number; top: string; action?: LegalAction; paid?: Tap[][] }
type Tap = { id: ObjectId; ability: number; option: number }
interface Mark { snap: Snap; at: number; stack: string; ids: Set<ObjectId> }
interface Run { player: PlayerId; stack: string; steps: Step[]; next: number; total: number; left: number; permanents: number; last: Numbers; step: Snap; seen: Set<string>; delta?: Snap; asking?: 'new' | 'again'; asked: number; pays: number }

/** Everything that may be multiplied */
interface Numbers { snap: Snap; ids: string; lists: string; kinds: Record<string, Record<string, Partial<Record<string, number>>>>; counters: Map<ObjectId, Record<string, number>> }

const stackOf = (g: G) => g.s.stack.map((it) => `${keyOf(it)}|${it.alt ?? ''}|${it.kicked}|${it.x}|${it.modes}|${it.isCopy}>${Object.values(it.targets).flat().map((t) => { const o = t.kind === 'object' ? g.obj(t.id) : undefined; return o ? objName(g, o) : t.id; })}`).join();

/** The table and what happened this turn: storm, landfall, deaths */
function snapshot(g: G): Snap {
  const m = board(g), t = g.s.turnInfo;
  const add = (k: string, n: number) => { if (n) m.set(k, (m.get(k) ?? 0) + n); };
  for (const p of g.s.players) { add(`stat|cast|${p.id}`, t.cast[p.id]?.length ?? 0); add(`stat|drawn|${p.id}`, p.cardsDrawn); }
  add('stat|died', t.diedCreatures.length);
  add('stat|entered', t.entered.reduce((n, e) => n + (e.to === 'battlefield' ? 1 : 0), 0));
  return m;
}
/** Underworld Breach: which cards are in the graveyard may differ */
function cost(g: G, me: PlayerId, step: Snap): Snap {
  let sum = 0, ready = 0;
  const out: Snap = new Map(), flips = new Map<string, number>();
  const land = (name: string) => { const o = g.battlefieldOf(me).find((x) => objName(g, x) === name); return !!o && chars(g, o).types.includes('land'); };
  for (const [k, n] of step) {
    const [kind, who, name, how, on] = k.split('|') as [string, string, string, string, string];
    if (kind === 'graveyard' && who === me) sum += n;
    // Peregrine Drake: other lands may be tapped now
    else if (kind === 'bf' && who === me && !on && !name.startsWith('t:') && land(name)) { if (!how) ready += n; flips.set('', (flips.get('') ?? 0) + n); }
    else if (kind === 'bf' && who === me) { const at = `${name}|${on}`; if (!how) flips.set(at, (flips.get(at) ?? 0) + n); out.set(k, n); }
    else out.set(k, n);
  }
  // only untapped
  for (const [k, n] of out) { const [kind, who, name, how, on] = k.split('|') as [string, string, string, string, string]; if (kind === 'bf' && who === me && how === 't' && n < 0 && flips.get(`${name}|${on}`) === -n) { out.delete(k); out.delete(`bf|${me}|${name}||${on}`); } }
  if (sum) out.set(`graveyard|${me}`, sum);
  if (ready < 0) out.set(`lands|${me}`, ready);
  if (flips.get('')) out.set(`bf|${me}|land||`, flips.get('')!);
  return out;
}
const COUNTS = /^stat\|(cast|drawn|died|entered)\b/;

const IDS = /\bo\d+\b/g;
const topKey = (g: G) => { const it = g.s.stack[g.s.stack.length - 1]; return it ? keyOf(it) : ''; };

function questionOf(g: G, d: DecisionReq): string {
  const o = d.sourceId ? g.obj(d.sourceId) ?? g.s.lki[d.sourceId]?.obj : undefined;
  return `${d.kind}|${o ? objName(g, o).replace('t:copy:', '') : ''}|${d.prompt.replace(/\d+/g, '#')}`;
}

function numbers(g: G): Numbers {
  const s = g.s, t = s.turnInfo;
  return {
    snap: snapshot(g),
    ids: s.battlefield.join(),
    lists: JSON.stringify([s.effects.length, s.delayed.length, s.rng, s.players.map((p) => [Object.keys(p.manaKinds ?? {}), p.persistentMana, p.combatMana])]),
    kinds: structuredClone(Object.fromEntries(s.players.map((p) => [p.id, p.manaKinds ?? {}]))),
    counters: new Map(s.battlefield.map((id) => [id, { ...s.objects[id]!.counters }])),
  };
}

const isNumber = (k: string) => /^(life|worst|poison|mana|pc|counter|stat|shrink)\|/.test(k) && k !== 'shrink|effects';

/** What one round brings, in words */
function inWords(g: G, me: PlayerId, step: Snap): string {
  const signed = (n: number) => `${n > 0 ? '+' : '-'}${Math.abs(n).toLocaleString('en-US')}`;
  const out: string[] = [];
  const made = new Map<string, number>();
  const nameOf = (key: string) => { const id = g.s.battlefield.find((x) => objName(g, g.s.objects[x]!) === key); return id ? chars(g, g.s.objects[id]!).name : 'card'; };
  for (const [k, n] of step) {
    const [kind, who, what, more] = k.split('|') as [string, string, string, string];
    const whose = who === me ? '' : `${g.s.players.find((p) => p.id === who)?.name ?? ''}: `;
    if (kind === 'mana') out.push(`${whose}${signed(n)} {${what}}`);
    else if (kind === 'life') out.push(`${whose || (n < 0 ? 'You: ' : '')}${signed(n)} life`);
    else if (kind === 'poison') out.push(`${whose}${signed(n)} poison`);
    else if (kind === 'library') out.push(`${whose}${signed(n)} library`);
    else if (kind === 'counter') out.push(`${whose}${signed(n)} ${more === 'P1P1' ? '+1/+1' : more.toLowerCase()} counter on ${nameOf(what)}`);
    else if (kind === 'bf') made.set(`${whose}|${what}`, (made.get(`${whose}|${what}`) ?? 0) + n);
  }
  for (const [k, n] of made) if (n) { const [whose, what] = k.split('|') as [string, string]; out.push(`${whose}${signed(n)} ${nameOf(what)}`); }
  if (!out.some((x) => x.startsWith('+') || (x.includes(': ') && !x.startsWith('You: ')))) {
    const had = out.length;
    const say = (k: string, one: string, many: string) => { const n = step.get(k) ?? 0; if (n > 0) out.push(`${n} ${n === 1 ? one : many}`); };
    say(`stat|cast|${me}`, 'spell cast', 'spells cast');
    say(`stat|drawn|${me}`, 'card drawn', 'cards drawn');
    say('stat|died', 'creature dies', 'creatures die');
    if (out.length === had) say('stat|entered', 'permanent enters', 'permanents enter');
  }
  return out.slice(0, 4).join(', ') || 'the same again';
}

/** Smaug the Impenetrable and Pestilence: how much more damage your creatures can take */
function survives(g: G, me: PlayerId, name: string, each: number): number {
  let most = MOST_NUMBERS;
  for (const o of g.battlefieldOf(me)) {
    if (objName(g, o) !== name) continue;
    const c = chars(g, o);
    if (hasKeyword(c, 'Indestructible') || c.toughness === null) continue;
    most = Math.min(most, Math.floor((c.toughness - o.damage - 1) / each));
  }
  return most;
}

/** How often it can go on, 0: not at all */
function howOften(g: G, me: PlayerId, step: Snap, worth = 1): number {
  let most = MOST_NUMBERS, gain = false, spends = false;
  const now = snapshot(g);
  for (const [k, n] of cost(g, me, step)) {
    if (k.startsWith('stat|')) { if (n > 0 && COUNTS.test(k)) gain = true; continue; }
    const mine = k.split('|')[1] === me;
    if (!isNumber(k)) most = Math.min(most, MOST_TIMES);
    if (/^(stack|x|amount|combat|extraTurns)\b/.test(k)) return 0;
    if (!mine) { gain = true; continue; }
    if (k.startsWith('worst|')) { if (n > 0) most = Math.min(most, survives(g, me, k.split('|')[2]!, n)); continue; }
    // Devoted Druid: until it dies, or for good with Swift Reconfiguration
    if (k.startsWith('shrink|') && k !== 'shrink|effects') {
      if (n > 0) for (const o of g.battlefieldOf(me)) { const c = chars(g, o); if (objName(g, o) === k.split('|')[2] && c.types.includes('creature')) most = Math.min(most, Math.floor(((c.toughness ?? 0) - o.damage - 1) / n)); }
      continue;
    }
    if (/^(shrink|poison)\|/.test(k)) { if (n > 0) return 0; continue; }
    // Mystic Forge: that is a new card every time
    if (n > 0 && k.startsWith('bf|') && !k.split('|')[2]!.startsWith('t:')) return 0;
    if (n > 0) gain = true;
    else if (/^(life|library)\|/.test(k)) most = Math.min(most, Math.floor(((now.get(k) ?? 0) - 1) / -n));
    // Lands that are still untapped
    else if (k.startsWith('lands|')) { most = Math.min(most, Math.floor(g.battlefieldOf(me).filter((o) => !o.tapped && chars(g, o).types.includes('land')).length / -n)); spends = true; }
    // Underworld Breach
    else if (k.startsWith('graveyard|')) most = Math.min(most, Math.floor(g.s.lists[me]!.graveyard.length / -n));
    // Walking Ballista, Treasures
    else if (/^(mana|counter|pc|bf)\|/.test(k) && (!k.startsWith('bf|') || k.split('|')[2]!.startsWith('t:'))) { most = Math.min(most, Math.floor((now.get(k) ?? 0) / -n)); spends = true; }
    else return 0;
  }
  return gain && (!spends || most >= worth) ? most : 0;
}

/** Undying: the counter is on a creature that just came back, so it won't come back again */
function cameBack(g: G, step: Snap, before: Set<ObjectId>): boolean {
  for (const [k, n] of step) {
    if (!k.startsWith('counter|') || n < 0) continue;
    const [, who, name] = k.split('|') as [string, string, string];
    const made = [...step].reduce((sum, [x, m]) => sum + (x.startsWith(`bf|${who}|${name}|`) ? m : 0), 0);
    if (made <= 0 && g.battlefieldOf(who).some((o) => objName(g, o) === name && !before.has(o.id) && Object.values(o.counters).some((c) => c > 0))) return true;
  }
  return false;
}

/** Smaug the Impenetrable: everyone else down to 1 life, then attack */
function stopsFor(g: G, me: PlayerId, step: Snap, most: number): { label: string; value: number }[] {
  const others = g.alivePlayers().filter((p) => p.id !== me);
  const hurt = others.map((p) => ({ name: p.name, life: p.life, each: -(step.get(`life|${p.id}`) ?? 0) })).filter((p) => p.each > 0).sort((a, b) => a.life / a.each - b.life / b.each);
  const out: { label: string; value: number }[] = [];
  const add = (label: string, value: number) => { if (value >= 1 && value <= most && !out.some((x) => x.value === value)) out.push({ label, value }); };
  const even = hurt.length > 1 && hurt.length === others.length && hurt.every((p) => p.life === hurt[0]!.life && p.each === hurt[0]!.each);
  for (const p of even ? hurt.slice(0, 1) : hurt) {
    const who = even ? 'everyone else' : p.name, left = p.life - Math.floor((p.life - 1) / p.each) * p.each;
    add(`Until ${who} is at ${left} life`, Math.floor((p.life - 1) / p.each));
    add(`Until ${who} is out`, Math.ceil(p.life / p.each));
  }
  return out.slice(0, 6);
}

export class ComboWatch {
  run: Run | null = null;
  private player: PlayerId | null = null;
  private when = '';
  private steps: Step[] = [];
  private marks: Mark[] = [];
  private found: { steps: Step[]; step: Snap; most: number; stack: string } | null = null;
  private refused = false;

  reset(): void { this.steps = []; this.marks = []; this.found = null; }

  mark(g: G, player: PlayerId): void {
    if (this.run) return;
    const when = `${g.s.turn}:${g.s.step}`;
    if (this.when !== when) { this.refused = false; this.when = when; this.reset(); }
    if (this.player !== player) { if (player !== g.s.activePlayer) return; this.player = player; this.reset(); }
    const last = this.marks[this.marks.length - 1];
    if (last?.at === this.steps.length && g.s.stack.length) return;
    const snap = snapshot(g), stack = stackOf(g);
    if (last?.at === this.steps.length && last.stack === '') { last.snap = snap; return; }
    this.found = null;
    if (!this.refused && !isBot(g, player)) for (let i = this.marks.length - 1; i >= 0; i--) {
      if (this.marks[i]!.stack !== stack || this.marks[i]!.at === this.steps.length) continue;
      const step = diff(this.marks[i]!.snap, snap);
      const steps = this.steps.slice(this.marks[i]!.at);
      const lands = steps.filter((s) => s.action?.type === 'playLand').length;
      const most = Math.min(howOften(g, player, step, WORTH_IT), lands ? Math.floor(landPlaysLeft(g, player) / lands) : MOST_NUMBERS);
      const real = ([...cost(g, player, step)].some(([k, n]) => (n > 0 || k.split('|')[1] !== player) && !k.startsWith('mana|') && (!k.startsWith('stat|') || COUNTS.test(k)))) || steps.some((s) => s.action && !(s.action.type === 'activate' && s.action.isManaAbility));
      if (most < 1 || !real || cameBack(g, step, this.marks[i]!.ids)) continue;
      this.found = { steps, step, most, stack };
      break;
    }
    this.marks.push({ snap, at: this.steps.length, stack, ids: new Set(g.s.battlefield) });
    if (this.marks.length > MAX_MARKS || this.steps.length > MAX_STEPS) {
      const from = this.marks[1]!.at;
      this.marks = this.marks.slice(1).map((m) => ({ ...m, at: m.at - from }));
      this.steps = this.steps.slice(from);
    }
  }

  saw(g: G, d: Decision, r: DecisionResponse): void {
    if (this.run) {
      const run = this.run;
      if (!run.asking) return;
      if (r.kind === 'cancel') { this.stop(g); return; }
      run.steps = [...run.steps.slice(0, run.next), this.stepOf(g, d, r), ...run.steps.slice(run.next + (run.asking === 'again' ? 1 : 0))];
      run.next++;
      run.asking = undefined;
      return;
    }
    const action = d.kind === 'priority' && r.kind === 'action' ? d.actions.find((a) => a.id === r.actionId) : undefined;
    if (action?.type === 'pass') { if (!g.s.stack.length) this.reset(); return; }
    if (action?.type === 'special' && action.special === 'repeat') return;
    if (d.player !== this.player || r.kind === 'cancel') { this.reset(); return; }
    this.steps.push(this.stepOf(g, d, r, action));
  }

  private stepOf(g: G, d: Decision, r: DecisionResponse, action?: LegalAction): Step {
    const refs = new Map<string, Ref>();
    for (const m of (JSON.stringify(r) + (action && 'card' in action ? action.card : '')).matchAll(IDS)) {
      const o = g.obj(m[0]);
      if (o) refs.set(m[0], { id: o.id, name: objName(g, o), controller: o.controller, tapped: o.tapped, zone: o.zone, land: chars(g, o).types.includes('land') });
    }
    return { question: questionOf(g, d as DecisionReq), d: d as DecisionReq, r: structuredClone(r), refs, stack: g.s.stack.length, top: topKey(g), action };
  }

  offers(g: G, player: PlayerId, nextId: () => string, now: ActionAux[]): ActionAux[] {
    const f = this.found;
    if (!f || this.run || player !== this.player || stackOf(g) !== f.stack || this.marks[this.marks.length - 1]?.at !== this.steps.length) return [];
    const first = f.steps[0]!;
    if (first.d.kind === 'priority' ? first.stack === g.s.stack.length && !again(g, first, { kind: 'priority', player, prompt: '', actions: now.map((a) => a.action) } as DecisionReq) : !g.s.stack.length) return [];
    return [{ kind: 'special', abIdx: -2, action: { id: nextId(), type: 'special', special: 'repeat', card: '', label: 'Repeat this combo', costText: inWords(g, player, f.step) } }];
  }

  *start(g: G, player: PlayerId, canRespond: (p: PlayerId) => boolean): Gen<boolean> {
    const f = this.found;
    if (!f) return false;
    const each = inWords(g, player, f.step);
    const n = yield { kind: 'chooseNumber', purpose: 'repeat', player, prompt: `Repeat how many times? Each time: ${each}`, min: 1, max: f.most, cancellable: true, stops: stopsFor(g, player, f.step, f.most) };
    if (n.kind !== 'number') return false;
    for (const p of g.apnap(player)) {
      if (p === player || isBot(g, p) || !canRespond(p)) continue;
      const says = yield {
        kind: 'chooseOption', purpose: 'other', player: p, prompt: `${g.pn(player)} wants to repeat a combo ${n.value.toLocaleString('en-US')} time${n.value === 1 ? '' : 's'}. Each time: ${each}`,
        options: [{ id: 'allow', label: 'Let it happen' }, { id: 'respond', label: 'No, one at a time' }], min: 1, max: 1, cancellable: false,
      };
      if (says.kind === 'options' && says.ids[0] === 'respond') {
        this.refused = true;
        this.found = null;
        g.log(`${g.pn(p)} wants to see the combo one at a time, so it can't be repeated this step.`);
        return false;
      }
    }
    g.log(`${g.pn(player)} repeats a combo ${n.value.toLocaleString('en-US')} time${n.value === 1 ? '' : 's'}.`, { kind: 'action', player });
    this.run = { player, stack: f.stack, steps: f.steps, next: 0, total: n.value, left: n.value, permanents: g.s.battlefield.length, last: numbers(g), step: f.step, seen: new Set(), asked: 0, pays: 0 };
    return true;
  }

  /** Lines that were already in the log during this run */
  hushed(g: G, text: string): boolean {
    if (!this.run) return false;
    const key = text.replace(/\[\[(o\d+)\]\]/g, (_m, id: string) => { const o = g.obj(id) ?? g.s.lki[id]?.obj; return o ? objName(g, o) : '?'; }).replace(/\d+/g, '#');
    if (this.run.seen.has(key)) return true;
    this.run.seen.add(key);
    return false;
  }

  /** Basalt Monolith: pay for a repeated step with the same permanents as the first time */
  paid<T extends { src: { obj: { id: ObjectId }; abIdx: number }; option: number }>(g: G, player: PlayerId, taps: T[], use: (taps: Tap[]) => T[] | null): T[] {
    if (player !== this.player) return taps;
    if (!this.run) {
      const step = this.steps[this.steps.length - 1];
      if (step) (step.paid ??= []).push(taps.map((t) => ({ id: t.src.obj.id, ability: t.src.abIdx, option: t.option })));
      return taps;
    }
    const was = this.run.steps[this.run.next - 1]?.paid?.[this.run.pays++];
    return (was?.length && use(was)) || taps;
  }

  /** For the combo tests */
  ended = '';

  private stop(g: G, why = ''): null {
    this.ended = why;
    const r = this.run!;
    this.run = null;
    this.reset();
    const most = r.left || !r.delta ? 0 : howOften(g, r.player, r.delta, WORTH_IT);
    if (most) { this.marks = [{ snap: snapshot(g), at: 0, stack: stackOf(g), ids: new Set(g.s.battlefield) }]; this.found = { steps: r.steps, step: r.delta!, most, stack: r.stack }; }
    if (r.left) g.log(`The combo stopped after ${(r.total - r.left).toLocaleString('en-US')} times.`);
    return null;
  }

  /** The next answer while repeating; null: ask the player */
  answer(g: G, req: DecisionReq, fits: (r: DecisionResponse) => boolean): DecisionResponse | null {
    const run = this.run;
    if (!run) return null;
    const pass = req.kind === 'priority' ? req.actions.find((a) => a.type === 'pass' && !a.until) : undefined;
    if (req.player !== run.player) return pass ? { kind: 'action', actionId: pass.id } : this.stop(g, 'someone else is asked');
    const home = req.kind === 'priority' && stackOf(g) === run.stack;
    if (req.kind === 'priority' && !g.s.stack.length) while (run.next < run.steps.length && run.steps[run.next]!.d.kind !== 'priority') run.next++;
    if (home && run.next === run.steps.length && !this.round(g, run)) return this.stop(g, 'done');
    if (req.kind !== 'priority') {
      const q = questionOf(g, req);
      let i = run.next;
      while (i < run.steps.length && run.steps[i]!.d.kind !== 'priority' && run.steps[i]!.question !== q) i++;
      if (run.steps[i]?.question !== q) return this.ask(g, run, req, 'new');
      run.next = i;
    }
    const step = run.steps[run.next];
    if (req.kind === 'priority' && (!step || step.d.kind !== 'priority' || step.stack !== g.s.stack.length || step.top !== topKey(g))) {
      return g.s.stack.length && pass ? { kind: 'action', actionId: pass.id } : this.stop(g, `out of step: ${step?.action?.label ?? step?.question ?? 'none'}`);
    }
    const r = step ? again(g, step, req, run.steps) : null;
    if (!r || !fits(r)) return this.ask(g, run, req, 'again');
    run.next++;
    run.pays = 0;
    return r;
  }

  /** A question that is new, or whose answer no longer fits: the player answers and the repeating goes on */
  private ask(g: G, run: Run, req: DecisionReq, how: 'new' | 'again'): null {
    if (req.kind === 'priority' || ++run.asked > MAX_ASKED) return this.stop(g, `${how}: ${req.prompt} ${run.steps[run.next]?.action?.label ?? ''}`);
    run.asking = how;
    return null;
  }

  /** One round is done; false: that was all */
  private round(g: G, run: Run): boolean {
    run.next = 0;
    run.left--;
    const now = numbers(g);
    const step = diff(run.last.snap, now.snap);
    if (run.left > 0 && run.delta && same(run.delta, step) && [...step.keys()].every(isNumber) && (now.ids === run.last.ids || ![...step.keys()].some((k) => k.startsWith('counter|'))) && now.lists === run.last.lists) {
      let jump = run.left - 1;
      for (const [k, n] of step) if (n < 0 && k.startsWith('life|')) jump = Math.min(jump, Math.floor((now.snap.get(k) ?? 0) / -n) - 3);
      if (jump > 0) { this.multiply(g, run.last, now, jump, now.ids === run.last.ids); run.left -= jump; }
    }
    run.delta = step;
    run.last = numbers(g);
    if (run.left <= 0) return false;
    return howOften(g, run.player, step) > 0 && g.s.battlefield.length - run.permanents <= MOST_TIMES;
  }

  private multiply(g: G, a: Numbers, b: Numbers, times: number, counters: boolean): void {
    const step = diff(a.snap, b.snap);
    for (const p of g.alivePlayers()) {
      const by = (k: string) => times * (step.get(`${k}|${p.id}`) ?? 0);
      p.life += by('life'); p.poison += by('poison'); p.lifeGained += by('stat|gained'); p.lifeLost += by('stat|lost'); p.cardsDrawn += by('stat|drawn');
      const add = (to: Record<string, number>, kind: string) => { for (const [k, n] of step) { const [x, who, what] = k.split('|') as [string, string, string]; if (x === kind && who === p.id) to[what] = (to[what] ?? 0) + times * n; } };
      add(p.mana as unknown as Record<string, number>, 'mana');
      add(p.counters, 'pc');
      // Shadow the Hedgehog
      for (const [k, t] of Object.entries(p.manaKinds ?? {})) for (const sy of Object.keys(t)) {
        const n = (b.kinds[p.id]?.[k]?.[sy] ?? 0) - (a.kinds[p.id]?.[k]?.[sy] ?? 0);
        t[sy] = Math.max(0, Math.min((t[sy] ?? 0) + times * n, (p.mana as unknown as Record<string, number>)[sy] ?? 0));
      }
    }
    const t = g.s.turnInfo;
    const more = <T>(list: T[] | undefined, each: number) => { if (list && each > 0) { const last = list.slice(-each); for (let i = 0; i < times && list.length < MOST_LISTED; i++) list.push(...last); } };
    for (const p of g.s.players) more(t.cast[p.id], step.get(`stat|cast|${p.id}`) ?? 0);
    more(t.diedCreatures, step.get('stat|died') ?? 0);
    more(t.entered, step.get('stat|entered') ?? 0);
    if (counters) for (const [id, after] of b.counters) {
      const before = a.counters.get(id) ?? {}, o = g.mustObj(id);
      for (const [c, n] of Object.entries(after)) { const d = n - (before[c] ?? 0); if (d) o.counters[c] = n + times * d; }
    }
    g.touch();
  }
}

/** The same answer, for the cards that are there now */
function again(g: G, step: Step, req: DecisionReq, steps: Step[] = []): DecisionResponse | null {
  const taken = new Set<string>();
  const find = (id: string, legal: string[]): string | null => {
    const was = step.refs.get(id);
    const free = legal.filter((x) => !taken.has(x));
    let hit = free.find((x) => x === id);
    if (!hit && was) {
      const like = free.filter((x) => { const o = g.obj(x); return !!o && objName(g, o) === was.name && o.controller === was.controller; });
      hit = like.find((x) => g.obj(x)!.tapped === was.tapped) ?? like[0];
    }
    // Peregrine Drake: any land will do
    if (!hit && was?.zone === 'battlefield' && was.land && req.kind === 'chooseCards') hit = free.map((x) => g.obj(x)).find((o) => o?.zone === 'battlefield' && o.tapped === was.tapped && o.controller === was.controller && chars(g, o).types.includes('land'))?.id;
    // Underworld Breach: lands go first, cards of the combo never
    if (!hit && was?.zone === 'graveyard' && req.kind === 'chooseCards') {
      const keep = new Set(steps.flatMap((s) => (s.action && 'card' in s.action ? [s.refs.get(s.action.card)?.name] : [])));
      const spare = free.map((x) => g.obj(x)).filter((o) => o?.zone === 'graveyard' && !keep.has(objName(g, o)));
      hit = (spare.find((o) => chars(g, o!).types.includes('land')) ?? spare[0])?.id;
    }
    if (hit) taken.add(hit);
    return hit ?? null;
  };
  const all = (ids: string[], legal: string[]) => { const out = ids.map((id) => find(id, legal)); return out.every((x): x is string => !!x) ? out : null; };
  const ref = (t: TargetRef, legal: TargetRef[]): TargetRef | null => {
    if (t.kind === 'player') return legal.find((x) => x.kind === 'player' && x.id === t.id) ?? null;
    const id = find(t.id, legal.filter((x) => x.kind === 'object').map((x) => x.id));
    return id ? { kind: 'object', id } : null;
  };
  const r = step.r;
  if (req.kind === 'priority') {
    const a = step.action!;
    const number = (x: LegalAction) => ('ability' in x ? x.ability : 0);
    // Quicksilver Elemental: the same ability, gained again
    const like = req.actions.filter((x) => x.type === a.type && (number(x) === number(a) || x.label === a.label)
      && ('alt' in x ? x.alt : 0) === ('alt' in a ? a.alt : 0) && ('faceIndex' in x ? x.faceIndex : 0) === ('faceIndex' in a ? a.faceIndex : 0));
    if (!('card' in a)) return null;
    const id = find(a.card, like.flatMap((x) => ('card' in x ? [x.card] : [])));
    const hit = like.find((x) => 'card' in x && x.card === id && number(x) === number(a) && x.label === a.label) ?? like.find((x) => 'card' in x && x.card === id && number(x) === number(a)) ?? like.find((x) => 'card' in x && x.card === id);
    return hit ? { kind: 'action', actionId: hit.id } : null;
  }
  switch (r.kind) {
    case 'targets': {
      if (req.kind !== 'chooseTargets') return null;
      const targets: Record<string, TargetRef[]> = {};
      for (const sp of req.specs) {
        taken.clear();
        const got = (r.targets[sp.id] ?? []).map((t) => ref(t, sp.legal));
        if (got.some((x) => !x)) return null;
        targets[sp.id] = got as TargetRef[];
      }
      return { ...r, targets };
    }
    case 'cards': {
      if (req.kind !== 'chooseCards') return null;
      const cards = r.cards.map((id) => find(id, req.from)).filter((x): x is string => !!x);
      const lands = r.cards.length > 0 && r.cards.every((id) => step.refs.get(id)?.land);
      return cards.length === r.cards.length || (lands && cards.length >= req.min) ? { ...r, cards } : null;
    }
    case 'arrange': {
      if (req.kind !== 'arrange') return null;
      const piles: Record<string, string[]> = {};
      for (const [k, ids] of Object.entries(r.piles)) { const got = all(ids, req.cards); if (!got) break; piles[k] = got; }
      if (Object.keys(piles).length === Object.keys(r.piles).length) return { ...r, piles };
      // Viscera Seer: other cards, same piles
      const was = step.d.kind === 'arrange' ? step.d.cards : [];
      if (was.length !== req.cards.length) return null;
      for (const [k, ids] of Object.entries(r.piles)) piles[k] = ids.map((x) => req.cards[was.indexOf(x)]!);
      return { ...r, piles };
    }
    case 'distribute': {
      if (req.kind !== 'distribute') return null;
      const amounts = r.amounts.map((a) => ({ amount: a.amount, ref: ref(a.ref, req.targets.map((t) => t.ref)) }));
      return amounts.every((a) => a.ref) ? { ...r, amounts: amounts as { ref: TargetRef; amount: number }[] } : null;
    }
    case 'payMana': {
      if (req.kind !== 'payMana') return null;
      if (r.auto) return req.canAutoPay ? r : null;
      const tap = r.tap.map((t) => ({ ...t, id: find(t.id, req.sources.filter((x) => x.ability === t.ability).map((x) => x.id)) }));
      return tap.every((t) => t.id) ? { ...r, tap: tap as typeof r.tap } : null;
    }
    default: return r;
  }
}
