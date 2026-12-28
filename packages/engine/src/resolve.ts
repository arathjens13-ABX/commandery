// Running an ability chain: conditions, optional / unless-cost, effect handler dispatch, SubAbility links, manual fallback.
import { addCounters } from './ops.js';
import type { ScriptAbility, PlayerId } from '@commandery/shared';
import { restoreSnapshot, type G } from './core.js';
import type { StackItem, GameObject, GameEvent } from './state.js';
import type { Ctx } from './registry.js';
import type { Gen } from './util.js';
import { getEffect } from './registry.js';
import { subAbility } from './abilities.js';
import { conditionOk, evalNum, UnsupportedValue } from './values.js';
import { resolveDefined, UnsupportedDefined } from './defined.js';
import { parseCosts, payParts, canPayParts } from './costs.js';
import { payManaCostFor, canAffordSlots, costLabel } from './cast.js';
import { resolveX, xColor } from './mana.js';
import { cleanText } from './sanitize.js';

export function ctxFromItem(g: G, item: StackItem): Ctx {
  const src = g.obj(item.sourceId);
  const lki = g.s.lki[item.sourceId];
  return {
    g, controller: item.controller, source: src, sourceLki: item.sourceLki ?? lki, sourceName: item.sourceName, svars: item.svars,
    targets: item.targets[''] ?? [], allTargets: structuredClone(item.targets), x: item.x, item, event: item.event, trigger: item.trigger,
    remembered: [...(item.remembered ?? [])], imprinted: src?.imprinted ?? [], abKey: '', scratch: { ...(item.scratch ?? {}) }, depth: 0, modes: item.modes, strict: true,
  };
}

/** Context for evaluating targets/choices before the item exists (casting, trigger put on stack). */
export function ctxFor(g: G, opts: { controller: PlayerId; source?: GameObject; sourceName?: string; svars: Record<string, string>; x?: number; event?: GameEvent; trigger?: ScriptAbility; remembered?: string[]; item?: StackItem }): Ctx {
  const lki = opts.source ? undefined : undefined;
  return {
    g, controller: opts.controller, source: opts.source, sourceLki: lki, sourceName: opts.sourceName ?? (opts.source ? g.nameOf(opts.source) : ''),
    svars: opts.svars, targets: [], allTargets: {}, x: opts.x ?? 0, event: opts.event, trigger: opts.trigger, remembered: opts.remembered ? [...opts.remembered] : [],
    imprinted: opts.source?.imprinted ?? [], abKey: '', scratch: {}, depth: 0, item: opts.item,
  };
}

export function describe(ctx: Ctx, ab: ScriptAbility): string {
  const d = ab.params.StackDescription && ab.params.StackDescription !== 'SpellDescription' && ab.params.StackDescription !== 'None'
    ? ab.params.StackDescription : ab.params.SpellDescription ?? ab.params.TriggerDescription ?? '';
  return cleanText(d, { name: ctx.sourceName, base: ab.params.SpellDescription });
}

/** Resolve a whole ability chain starting at `ab`. */
export function* runChain(ctx: Ctx, ab: ScriptAbility, key = '', inherited?: import('@commandery/shared').TargetRef[]): Gen<void> {
  let cur: ScriptAbility | undefined = ab;
  let curKey = key;
  let inh = inherited ?? ctx.targets;
  let prevTargetOnly = false;
  for (let guard = 0; cur && guard < 40; guard++) {
    ctx.abKey = curKey;
    const own = ctx.allTargets[curKey];
    ctx.parentTargets = inh;
    ctx.targets = cur.params.ValidTgts !== undefined ? own ?? [] : inh;
    // RememberTargets$ True (Arcane Denial "its controller may draw ..."): remember what it targets before it resolves
    if (cur.params.ForgetOtherTargets === 'True') ctx.remembered.length = 0;
    if (cur.params.RememberTargets === 'True') for (const t of ctx.targets) { const k = t.kind === 'player' ? 'p:' + t.id : t.id; if (!ctx.remembered.includes(k)) ctx.remembered.push(k); }
    // ImprintCards$ (effect.ts reads its own): what the line names is imprinted on the source
    if (cur.params.ImprintCards && cur.api !== 'Effect') for (const n of cur.params.ImprintCards.split(',')) for (const o of resolveDefined(ctx, n.trim()).objects) {
      if (!ctx.imprinted.includes(o.id)) ctx.imprinted.push(o.id);
      if (ctx.source && ctx.imprinted !== ctx.source.imprinted && !ctx.source.imprinted.includes(o.id)) ctx.source.imprinted.push(o.id);
    }
    yield* runOne(ctx, cur);
    if (ctx.scratch.__abortChain) { delete ctx.scratch.__abortChain; break; }
    // A run of TargetOnly abilities (Decimate, Fumarole, Volcanic Offering...) only collects targets: "Defined$ Targeted" after it means
    // every target in the run, not just the last one's.
    if (cur.api === 'TargetOnly' && prevTargetOnly) inh = [...inh, ...ctx.targets.filter((t) => !inh.some((x) => x.kind === t.kind && x.id === t.id))];
    else inh = ctx.targets;
    prevTargetOnly = cur.api === 'TargetOnly';
    const sub = subAbility(ctx.svars, cur);
    if (!sub) break;
    cur = sub.ab;
    curKey = sub.name;
  }
}

function* runOne(ctx: Ctx, ab: ScriptAbility): Gen<void> {
  try {
    yield* runOneInner(ctx, ab);
  } catch (e) {
    // anything the interpreter cannot evaluate (conditions, optional/unless checks) falls back to the manual table tools
    if (e instanceof UnsupportedValue || e instanceof UnsupportedDefined || e instanceof EngineUnsupported) yield* manualFallback(ctx, ab, e.message);
    else {
      ctx.g.log(`Engine error while resolving ${ctx.sourceName} (${ab.api}): ${(e as Error).message}`, { kind: 'system' });
      yield* manualFallback(ctx, ab, `Engine error: ${(e as Error).message}`);
    }
  }
}

const EACH_PLAYER = /^(Player|Opponent)(\.[\w.+]+)?$|^Remembered$/;
const EACH_MAY = new Set(['Discard', 'Draw', 'Sacrifice', 'Scry', 'Investigate', 'Dig', 'DigMultiple', 'ChooseCard', 'ChangeZone']);

/** Whether a bot should answer no to its own "you may". */
function botWouldSkip(ctx: Ctx, ab: ScriptAbility, player: PlayerId): boolean {
  if (ab.api === 'Sacrifice') return true;
  if (ab.api !== 'Discard' || ab.params.AnyNumber === 'True') return false;
  const hand = ctx.g.inZone('hand', player).length;
  if (ab.params.Mode === 'Hand') {
    // "discard their hand and draw N": worth it with fewer cards than it draws
    const next = ab.params.SubAbility ? subAbility(ctx.svars, ab)?.ab : undefined;
    const draws = next?.api === 'Draw' ? Number(next.params.NumCards) || 5 : 0;
    return hand >= draws;
  }
  // "discard a card, or lose life": only worth it when the life matters
  return ctx.g.player(player).life > 8;
}

function* runOneInner(ctx: Ctx, ab: ScriptAbility): Gen<void> {
  const g = ctx.g;
  let p = ab.params;
  // ability-level condition (Condition* params)
  // "you may pay {1} up to three times" (Hawkeye): the number is chosen as the cost is paid, before anything that reads it
  const times = /^Mana<(\w+)\\(\w+)>$/.exec(p.Cost ?? '');
  // AddPhase reads its own turn and phase conditions, and says why it added nothing
  const cond = ab.api === 'AddPhase' ? { ...p, ConditionPhases: '', ConditionPlayerTurn: undefined as unknown as string } : p;
  if (!times && hasConditionParams(p) && !conditionOk(ctx, cond, 'Condition')) return;
  if (p.ConditionDefined || p.ConditionPresent) { /* handled in conditionOk */ }
  // "At the beginning of your upkeep, you may pay {4}. If you do, untap this artifact" (Mana Vault): nothing to ask when it is
  // untapped as this resolves. Only for plain mana: a sacrifice or discard cost can be worth paying for its own sake.
  const price = ab.kind === 'AB' ? p.Cost : p.UnlessSwitched === 'True' ? p.UnlessCost : undefined;
  if (ctx.trigger && ab.api === 'Untap' && price && /^[\dWUBRGC ]+$/.test(price) && !p.SubAbility && p.ValidTgts === undefined) {
    const what = resolveDefined(ctx, p.Defined ?? 'Self').objects.map((o) => g.obj(o.id));
    if (what.length && what.every((o) => o?.zone === 'battlefield' && !o.tapped)) {
      for (const o of what) g.log(`${g.r(o!)} is already untapped.`, { kind: 'game' });
      return;
    }
  }
  const h = getEffect(ab.api);
  if (!h) {
    yield* manualFallback(ctx, ab, `Unsupported effect ${ab.api}`);
    return;
  }
  // "Each player may ..." / "any opponent may ...": every one of those players answers for themselves (Snort, Desecration Demon)
  const eachKey = p.Optional === 'True' && !p.OptionalDecider && EACH_MAY.has(ab.api) ? (['Defined', 'DefinedPlayer'] as const).find((k) => EACH_PLAYER.test(p[k] ?? '') && (k === 'DefinedPlayer' || p[k] !== 'Remembered')) : undefined;
  if (eachKey) {
    const yes: PlayerId[] = [];
    const all = resolveDefinedPlayers(ctx, p[eachKey]!);
    const at = Math.max(0, all.indexOf(g.s.activePlayer));
    for (const d of [...all.slice(at), ...all.slice(0, at)]) {
      const prompt = describe(ctx, ab) || `${ctx.sourceName}: do you want to do this?`;
      const resp = yield { kind: 'chooseOption', purpose: 'optional', player: d, sourceId: ctx.source?.id, prompt, options: [{ id: 'yes', label: 'Yes', ...(botWouldSkip(ctx, ab, d) ? { botSkip: true } : {}) }, { id: 'no', label: 'No' }], min: 1, max: 1, cancellable: false };
      if (resp.kind === 'options' && resp.ids[0] === 'yes') yes.push(d);
      else g.log(`${g.pn(d)} declines (${ctx.sourceName}).`, { kind: 'game', player: d });
    }
    // nobody: the rest of the card still resolves ("each opponent who doesn't loses 1 life")
    if (!yes.length) return;
    ab = { ...ab, params: { ...p, [eachKey]: `PlayerUIDs:${yes.join(';')}` } };
    p = ab.params;
  }
  // Optional ("you may")
  // OptionalDecider$ True on Draw: each drawing player decides for themselves (Kwain, Itinerant Meddler); the Draw effect asks
  // "they may cast that card": the Play effect puts that question to whoever casts (Transforming Flourish, the destroyed permanent's controller)
  if (!eachKey && ((p.OptionalDecider && !(p.OptionalDecider === 'True' && ab.api === 'Draw')) || (p.Optional === 'True' && ab.api !== 'Play'))) {
    // "target opponent may draw a card" (Phelddagrif): the one targeted decides, not every opponent
    const aimed = p.OptionalDecider === 'Opponent' && /^(Player|Opponent)\b/.test(p.ValidTgts ?? '');
    const deciders = aimed ? ctx.targets.flatMap((t) => (t.kind === 'player' ? [t.id as PlayerId] : [])) : p.OptionalDecider ? resolveDefinedPlayers(ctx, p.OptionalDecider) : [ctx.controller];
    // an effect without words of its own is asked about in the words of its trigger
    const said = ctx.item?.kind === 'triggered' && ctx.item.ability === ab ? ctx.item.text.replace(/[.\s]+$/, '') : '';
    for (const d of deciders) {
      const prompt = describe(ctx, ab) || `${ctx.sourceName}: ${said || 'do you want to do this'}?`;
      const resp = yield { kind: 'chooseOption', purpose: 'optional', player: d, sourceId: ctx.source?.id, prompt, options: [{ id: 'yes', label: 'Yes' }, { id: 'no', label: 'No' }], min: 1, max: 1, cancellable: false };
      if (!(resp.kind === 'options' && resp.ids[0] === 'yes')) return;
    }
  }
  // "AB$ ... | Cost$ ..." inside a triggered / delayed / sub-ability chain: "you may pay [cost]. If you do, ..." (the root of an
  // activated ability has already had its cost paid at activation time, and spells pay at cast time).
  const repeated = /^Mana<(.+)\\NumTimes>$/.exec(p.Cost ?? '');
  if (ab.kind === 'AB' && repeated && ctx.item && ctx.item.kind === 'triggered') {
    // "you may pay {1}{U} any number of times" (the Adversaries, Tranquil Frillback)
    const times = yield* offerRepeatedCost(ctx, repeated[1], p.AnnounceMax ? Number(p.AnnounceMax) : 99);
    if (!times) { ctx.scratch.__abortChain = true; return; }
    ctx.svars = { ...ctx.svars, [p.Announce ?? 'NumTimes']: String(times) };
  } else if (ab.kind === 'AB' && p.Cost && p.Cost !== '0' && ctx.item && ctx.item.kind === 'triggered') {
    let paid: boolean;
    if (times) {
      const n = yield* offerRepeatedCost(ctx, times[1], p.AnnounceMax ? Number(p.AnnounceMax) : 99);
      paid = n > 0;
      if (paid) ctx.svars = { ...ctx.svars, [times[2]]: String(n) };
    } else paid = /^(?=.*\bX\b)([WUBRGX]|\d+)( ([WUBRGX]|\d+))*$/.test(p.Cost.trim()) && /^Count\$xPaid$/.test(ctx.svars.X ?? 'Count$xPaid')
      ? yield* offerAnyAmount(ctx, p.Cost.trim(), xColor(p.XColor), p.XMax ? evalNum(ctx, p.XMax) : 200)
      : yield* offerUnlessCost(ctx, ctx.controller, p.Cost, true, true);
    if (!paid) { ctx.scratch.__abortChain = true; return; } // "you may pay X. If you do, ...": the sub-abilities are part of "if you do"

  }
  // UnlessCost
  if (p.UnlessCost) {
    // Forge's default payer is the targeted object's controller: "counter target spell unless its controller pays {3}"
    const payers = resolveDefinedPlayers(ctx, p.UnlessPayer ?? (ab.api === 'Counter' && ctx.targets.length ? 'TargetedController' : 'You'));
    const switched = p.UnlessSwitched === 'True';
    // switched: "If [payer] pays [cost], [effect]", and one payment from any of them is enough (Temporal Extortion)
    // "unless you pay {G} for each wind counter on it" (Cyclone)
    const cost = p.UnlessColor ? Array(Math.max(0, evalNum(ctx, p.UnlessCost))).fill(p.UnlessColor).join(' ') || '0' : p.UnlessCost;
    let paid = false;
    for (const payer of payers) if ((paid = yield* offerUnlessCost(ctx, payer, cost, switched, switched))) break;
    // UnlessResolveSubs$: "if they pay, ..." / "if they don't, ..." sub-abilities; without it the chain goes on either way
    if (p.UnlessResolveSubs && (p.UnlessResolveSubs === 'WhenPaid') !== paid) ctx.scratch.__abortChain = true;
    if (paid !== switched) return; // "unless" paid: the effect doesn't happen
  }
  try {
    yield* h.resolve(ctx, ab);
  } catch (e) {
    if (e instanceof UnsupportedValue || e instanceof UnsupportedDefined || e instanceof EngineUnsupported) {
      yield* manualFallback(ctx, ab, e.message);
    } else {
      g.log(`Engine error while resolving ${ctx.sourceName} (${ab.api}): ${(e as Error).message}`, { kind: 'system' });
      yield* manualFallback(ctx, ab, `Engine error: ${(e as Error).message}`);
    }
  }
}

export class EngineUnsupported extends Error {}

export function hasConditionParams(p: Record<string, string>): boolean {
  for (const k in p) if (k.startsWith('Condition') && k !== 'ConditionDescription') return true;
  return false;
}

export function resolveDefinedPlayers(ctx: Ctx, def: string): PlayerId[] {
  const r = resolveDefined(ctx, def);
  const out = [...r.players];
  return [...new Set(out)].filter((x) => ctx.g.s.players.some((pl) => pl.id === x && pl.status === 'playing'));
}

/** Pay a mana cost any number of times (up to `max`): asks how many, limited to what can be paid. Returns the number paid. */
function* offerRepeatedCost(ctx: Ctx, cost: string, max: number): Gen<number> {
  const g = ctx.g;
  const pc = parseCosts(cost);
  if (pc.unsupported.length || !pc.slots.length) throw new EngineUnsupported(`repeated cost ${cost}`);
  const times = (n: number) => Array.from({ length: n }, () => pc.slots).flat();
  let most = 0;
  while (most < max && canAffordSlots(g, ctx.controller, times(most + 1))) most++;
  if (!most) return 0;
  const resp = yield {
    kind: 'chooseOption', purpose: 'optional', player: ctx.controller, sourceId: ctx.source?.id,
    prompt: `${ctx.sourceName}: pay ${pc.manaText} how many times?`, options: Array.from({ length: most + 1 }, (_, i) => ({ id: String(i), label: i ? `${i}` : "Don't pay" })), min: 1, max: 1, cancellable: false,
  };
  const n = resp.kind === 'options' ? Math.max(0, Math.min(most, Number(resp.ids[0]) || 0)) : 0;
  if (!n) return 0;
  const snap = structuredClone(g.s);
  const ok = yield* payManaCostFor(g, ctx.controller, { ...pc, slots: times(n) }, ctx.source, ctx, true);
  if (!ok) { restoreSnapshot(g, snap); return 0; }
  g.log(`${g.pn(ctx.controller)} pays ${pc.manaText} ${n} time${n === 1 ? '' : 's'} for ${ctx.sourceName}.`, { kind: 'game', player: ctx.controller });
  return n;
}

/** "You may pay any amount of {R}. When you do, ..." (Leyline Tyrant): X is chosen as the ability resolves. */
function* offerAnyAmount(ctx: Ctx, cost: string, color: ReturnType<typeof xColor>, cap = 200): Gen<boolean> {
  const g = ctx.g;
  const pc = parseCosts(cost);
  const slots = (x: number) => resolveX(pc.slots, x, color);
  let most = 0;
  while (most < Math.min(200, cap) && canAffordSlots(g, ctx.controller, slots(most + 1))) most++;
  if (!most) return false;
  const resp = yield {
    kind: 'chooseOption', purpose: 'optional', player: ctx.controller, sourceId: ctx.source?.id,
    prompt: `${ctx.sourceName}: how much do you pay for X?`, options: Array.from({ length: most + 1 }, (_, i) => ({ id: String(most - i), label: most - i ? `X = ${most - i}` : "Don't pay" })), min: 1, max: 1, cancellable: false,
  };
  const n = resp.kind === 'options' ? Math.max(0, Math.min(most, Number(resp.ids[0]) || 0)) : 0;
  if (!n) return false;
  const snap = structuredClone(g.s);
  if (!(yield* payManaCostFor(g, ctx.controller, { ...pc, slots: slots(n) }, ctx.source, ctx, true))) { restoreSnapshot(g, snap); return false; }
  ctx.x = n;
  ctx.svars = { ...ctx.svars, X: String(n) };
  return true;
}

/** "...unless [player] pays X": returns true if the payer paid. */
/** "you may pay {1}{B}", or for a cost that is an action, the action in words ("you may sacrifice a creature"). */
function plainCost(cost: string, willing: boolean, name: string): string {
  const parts = cost.match(/[A-Za-z]+<[^>]*>|[^\s<]+/g) ?? [];
  if (!parts.some((t) => /^(Sac|Discard)</.test(t)) || !parts.every((t) => !t.includes('<') || /^(Sac|Discard|PayLife)</.test(t))) return `${willing ? 'you may pay' : 'pay'} ${cost.replace(/ /g, '')}`;
  const mana = parts.filter((t) => !t.includes('<')).join('');
  const acts = [...(mana ? [`pay ${mana}`] : []), ...parts.filter((t) => t.includes('<')).map((t) => costLabel(t).replace(/^./, (c) => c.toLowerCase()).replace(/CARDNAME/g, name))];
  return `${willing ? 'you may ' : ''}${acts.join(' and ')}`;
}

export function* offerUnlessCost(ctx: Ctx, payer: PlayerId, costStr: string, willing = false, quiet = false): Gen<boolean> {
  const g = ctx.g;
  let cs = costStr;
  // "Cost$ Mandatory Sac<1/CARDNAME>": a cost that must be paid if possible ("sacrifice it. If you do, ...")
  let mandatory = false;
  if (/^Mandatory\s+/.test(cs)) { mandatory = true; cs = cs.replace(/^Mandatory\s+/, ''); }
  // "unless you pay its mana cost" (Pendrell Flux, Tariff): DefinedCost_<Self|ChosenCard|Remembered>[_MinusN]
  const dc = /^DefinedCost_(Self|ChosenCard|Remembered)(?:_Minus(\d+))?$/.exec(cs);
  if (dc) {
    const cards = dc[1] === 'Self' ? (ctx.source ? [ctx.source] : []) : resolveDefined(ctx, dc[1]).objects;
    const symbols = cards.flatMap((o) => ((g.face(o).manaCost ?? '').match(/\{[^}]+\}/g) ?? []).map((x) => x.slice(1, -1)));
    if (!symbols.length) return false; // no mana cost: it can't be paid
    const generic = symbols.filter((x) => /^\d+$/.test(x)).reduce((a, x) => a + Number(x), 0);
    cs = [String(Math.max(0, generic - Number(dc[2] ?? 0))), ...symbols.filter((x) => !/^\d+$/.test(x)).map((x) => x.replace('/', ''))].join(' ');
  }
  // "you may pay that spell's mana cost" (Ice Cave)
  if (cs === 'DefinedSACost_TriggeredSpellAbility') {
    const spell = resolveDefined(ctx, 'TriggeredCard').objects[0];
    const symbols = spell ? ((g.face(spell).manaCost ?? '').match(/\{[^}]+\}/g) ?? []).map((x) => x.slice(1, -1)) : [];
    if (!symbols.length) return false;
    cs = symbols.map((x) => x.replace('/', '')).join(' ');
  }
  if (/^[A-Za-z]\w*$/.test(cs) && ctx.svars[cs] !== undefined) {
    // "UnlessCost$ X" with SVar:X:Count$ChosenNumber: the svar is a number of generic mana, not a cost string
    const v = ctx.svars[cs];
    if (parseCosts(v).unsupported.length) {
      try { cs = String(Math.max(0, evalNum(ctx, v))); } catch { cs = v; }
    } else cs = v;
  }
  if (/^\d+$/.test(cs.trim()) || /^[WUBRGCX\d\s/]+$/.test(cs.trim())) {
    // mana cost "1" or "2 G"
  }
  // "Ward: get five poison counters" (The Serpent Society): the payer takes counters themselves
  const you = /^AddCounterYou<(\d+)\/(\w+)>$/.exec(cs);
  if (you) {
    const resp = yield { kind: 'chooseOption', purpose: 'optional', player: payer, sourceId: ctx.source?.id, prompt: `${ctx.sourceName}: get ${you[1]} ${you[2].toLowerCase()} counters?`, options: [{ id: 'yes', label: 'Pay' }, { id: 'no', label: "Don't pay" }], min: 1, max: 1, cancellable: false };
    if (!(resp.kind === 'options' && resp.ids[0] === 'yes')) return false;
    addCounters(g, { kind: 'player', id: payer }, you[2], Number(you[1]));
    return true;
  }
  // "may pay half their life, rounded up" (Temporal Extortion)
  const pc = parseCosts(cs === 'LifeTotalHalfUp' ? `PayLife<${Math.ceil(g.player(payer).life / 2)}>` : cs);
  if (pc.unsupported.length) throw new EngineUnsupported(`unless cost ${cs}`);
  // "you may sacrifice X Foods. If you do, ..." (Campsite Cuisine, Nyssa of Traken): the payer picks X now
  let x = 0;
  // ("tap any number of artifacts. When you do, ..." is mandatory in the script, but the number is still the player's: Yotia Declares War)
  if ((!mandatory || pc.parts.some((p) => p.n === 'X' && p.t === 'tapXType')) && !ctx.x && pc.parts.some((p) => p.n === 'X') && (!ctx.svars.X || /^Count\$xPaid$/.test(ctx.svars.X))) {
    let most = 0;
    while (most < 100 && canPayParts(g, payer, ctx.source, pc, most + 1, ctx)) most++;
    if (!most) return false;
    const resp = yield {
      kind: 'chooseOption', purpose: 'optional', player: payer, sourceId: ctx.source?.id,
      prompt: `${ctx.sourceName}: ${cs.replace(/ /g, '')}. How much is X?`, options: Array.from({ length: most + 1 }, (_, i) => ({ id: String(most - i), label: most - i ? `X = ${most - i}` : "Don't pay" })), min: 1, max: 1, cancellable: false,
    };
    x = resp.kind === 'options' ? Math.max(0, Math.min(most, Number(resp.ids[0]) || 0)) : 0;
    if (!x) return false;
    willing = true;
    ctx.x = x;
    ctx.svars = { ...ctx.svars, X: String(x) };
  }
  if (!x && !canPayParts(g, payer, ctx.source, pc, 0, ctx)) return false;
  // never offer a payment the player can't make (mana included): decline for them and say so
  const slots = resolveX(pc.slots, ctx.x ?? 0);
  if (slots.length && !canAffordSlots(g, payer, slots)) {
    if (!quiet) g.log(`${g.pn(payer)} can't pay ${cs.replace(/ /g, '')} for ${ctx.sourceName}.`, { kind: 'game', player: payer });
    return false;
  }
  if (!mandatory && !x) {
    // an X that is already settled is shown as its number ("pay 3 life", Tymna)
    const shown = cs.replace(/<X(?=[/>])/g, (m) => { try { return ctx.svars.X && !/^Count\$xPaid$/.test(ctx.svars.X) ? `<${evalNum(ctx, 'X')}` : m; } catch { return m; } });
    const resp = yield {
      kind: 'chooseOption', purpose: 'optional', player: payer, sourceId: ctx.source?.id,
      prompt: `${ctx.sourceName}: ${plainCost(shown, willing, ctx.sourceName)}?`, options: [{ id: 'yes', label: 'Pay' }, { id: 'no', label: "Don't pay" }], min: 1, max: 1, cancellable: false,
    };
    if (!(resp.kind === 'options' && resp.ids[0] === 'yes')) return false;
  }
  const snap = structuredClone(g.s);
  const ok = yield* payManaCostFor(g, payer, pc, ctx.source, ctx, true);
  if (!ok) { restoreSnapshot(g, snap); return false; }
  const scratch: Record<string, unknown> = {};
  const ok2 = yield* payParts(g, payer, ctx.source, pc, x, ctx, scratch, true);
  if (!ok2) { restoreSnapshot(g, snap); return false; }
  for (const [k, v] of Object.entries(scratch)) ctx.scratch[k] = v;
  // the effect that was paid off never happens, so nothing else would say where the mana or life went (Smothering Tithe, ward, a shock land)
  const life = /^PayLife<(\d+)>$/.exec(cs), mana = /^[WUBRGCX\d\s]+$/.test(cs.trim());
  if (!quiet && (life || mana)) {
    const paid = life ? `${life[1]} life` : cs.trim().split(/\s+/).map((v) => `{${v === 'X' ? ctx.x ?? 0 : v}}`).join('');
    if (paid !== '{0}') g.log(`${g.pn(payer)} pays ${paid} for ${ctx.sourceName}.`, { kind: 'game', player: payer });
  }
  return true;
}

/** Cannot automate: hand the controller a manualResolve decision. */
export function* manualFallback(ctx: Ctx, ab: ScriptAbility, why: string): Gen<void> {
  const g = ctx.g;
  const text = describe(ctx, ab) || `Resolve ${ctx.sourceName} (${ab.api}) manually`;
  // plain English for the log (the technical reason stays out of it, see g.manualReasons for coverage / debugging)
  g.manualReasons.push({ source: ctx.sourceName, api: ab.api, why });
  if (g.manualReasons.length > 400) g.manualReasons.shift();
  const isBot = !!g.cfg.seats.find((x) => x.id === ctx.controller)?.bot;
  const what = text ? `${text.replace(/[.\s]+$/, '')}.` : '';
  g.log(isBot
    ? `${ctx.sourceName}: ${what} (not automated; skipped for ${g.pn(ctx.controller)}).`.replace(/\s+/g, ' ')
    : `${ctx.sourceName}: ${what} (not automated; ${g.pn(ctx.controller)} resolves it by hand).`.replace(/\s+/g, ' '), { kind: 'system' });
  g.manualAffected = collectAffected(ctx);
  yield { kind: 'manualResolve', player: ctx.controller, prompt: `Resolve manually: ${ctx.sourceName}`, sourceId: ctx.source?.id, text: `${ctx.sourceName}: ${text}` };
  g.manualAffected = null;
}

export function collectAffected(ctx: Ctx): { objects: string[]; players: string[] } {
  const objects = new Set<string>();
  const players = new Set<string>();
  for (const ts of Object.values(ctx.allTargets)) for (const t of ts) (t.kind === 'object' ? objects : players).add(t.id);
  for (const t of ctx.targets) (t.kind === 'object' ? objects : players).add(t.id);
  if (ctx.source) objects.add(ctx.source.id);
  for (const r of ctx.remembered) (r.startsWith('p:') ? players.add(r.slice(2)) : objects.add(r));
  return { objects: [...objects], players: [...players] };
}

void evalNum;
