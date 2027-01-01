import { topSlice } from './util.js';
import { bent } from './bend.js';
import { addEffect } from './effectsUtil.js';
import { queryStatic } from './statics.js';
// CR 601.2h
import type { PlayerId, ObjectId } from '@commandery/shared';
import type { G } from './core.js';
import type { GameObject } from './state.js';
import type { Ctx } from './registry.js';
import type { Gen } from './util.js';
import { splitCost } from './abilities.js';
import { parseManaCost, forgeManaToBraces, type CostSlot } from './mana.js';
import { chars, hasKeyword } from './characteristics.js';
import { matchesFilter, filterCtxFor } from './filters.js';
import { SHARES } from './filtersExtra.js';
import { moveObject, tapObject, addCounters, removeCounters, payLife, millCards, drawCards, dealDamage, unattached } from './ops.js';
import { counterKey, evalNum } from './values.js';
import { lifePaidByLibrary } from './replacements/lifeGain.js';
import { emit, emitDiscardedAll } from './events.js';
import { payManaSlots, canAffordSlots } from './cast.js';
import { activeStatics } from './statics.js';
import { staticFc, staticNum } from './statics/common.js';

export interface CostPart {
  orChoose?: boolean;
  t: 'sac' | 'discard' | 'life' | 'exileFromGrave' | 'exileAnyGrave' | 'exiledToGrave' | 'exileCtrlOrGrave' | 'exileFromHand' | 'exile' | 'subCounter' | 'addCounter' | 'tapXType' | 'untapXType' | 'return' | 'mill' | 'gainLife' | 'unattach' | 'reveal' | 'energy' | 'draw' | 'exert' | 'removeAnyCounter' | 'exileFromTop' | 'waterbend' | 'tapPower' | 'collectEvidence' | 'blight' | 'rollDice' | 'behold' | 'forage' | 'manaOf' | 'revealChosen' | 'damageYou' | 'graveToBottom' | 'handToTop' | 'addMana' | 'flipCoin' | 'exileFromStack' | 'gainControl';
  n: string; // count expression (int or 'X')
  filter?: string;
  desc?: string;
  counter?: string;
  /** Baron Helmut Zemo: any number of cards that add up */
  total?: { of: string; cmp: string; want: string };
  raw: string;
}
export interface ParsedCosts {
  manaText: string;
  slots: CostSlot[];
  hasX: boolean;
  tap: boolean;
  untap: boolean;
  parts: CostPart[];
  unsupported: string[];
  /** Karn's Sylex */
  mana?: boolean;
  xMin?: number;
}

/** Kaervek's Spite, Tomb of Urami: pay mana before the lands go. Stormbind: before the random card shows */
const takesAll = (p: CostPart): boolean => (p.t === 'sac' && p.n === 'All') || (p.t === 'discard' && p.filter === 'Random');
export const beforeMana = (pc: ParsedCosts): ParsedCosts => (pc.parts.some(takesAll) ? { ...pc, parts: pc.parts.filter((p) => !takesAll(p)) } : pc);
export const afterMana = (pc: ParsedCosts): ParsedCosts | null => (pc.parts.some(takesAll) ? { ...pc, slots: [], tap: false, untap: false, parts: pc.parts.filter(takesAll) } : null);

const MANA_TOKEN = /^(\d+|[WUBRGCSXYZ]|[WUBRGC]\/[WUBRGC]|2\/[WUBRG]|[WUBRG](\/[WUBRG])?\/P)$/;
const cache = new Map<string, ParsedCosts>();

function normalizeManaToken(t: string): string {
  let m = /^([WUBRG])([WUBRG])$/.exec(t);
  if (m && m[1] !== m[2]) return `${m[1]}/${m[2]}`;
  m = /^([WUBRG])P$/.exec(t);
  if (m) return `${m[1]}/P`;
  m = /^2([WUBRG])$/.exec(t);
  if (m) return `2/${m[1]}`;
  return t;
}

export function parseCosts(cost: string | undefined): ParsedCosts {
  // Arashi, the Sky Asunder
  const key = (cost ?? '').replace(/\/NICKNAME>/g, '/CARDNAME>');
  let r = cache.get(key);
  if (r) return r;
  const out: ParsedCosts = { manaText: '', slots: [], hasX: false, tap: false, untap: false, parts: [], unsupported: [] };
  const manaTokens: string[] = [];
  for (const tok0 of splitCost(key)) {
    const tok = normalizeManaToken(tok0);
    if (tok === 'T') out.tap = true;
    else if (tok === 'Q') out.untap = true;
    else if (MANA_TOKEN.test(tok)) manaTokens.push(tok);
    else if (tok === 'Forage') out.parts.push({ t: 'forage', n: '1', raw: tok });
    else if (tok === 'Mandatory') continue;
    else if (/^XMin\d+$/.test(tok)) out.xMin = parseInt(tok.slice(4), 10);
    else {
      const m = /^(\w+)<(.*)>$/.exec(tok);
      if (!m) { out.unsupported.push(`cost:${tok}`); continue; }
      const [name, argstr] = [m[1], m[2]];
      const a = argstr.split('/');
      const part = (t: CostPart['t'], extra: Partial<CostPart> = {}) => {
        // Ooze Flux
        if (a[0] === 'X1+') out.xMin = Math.max(1, out.xMin ?? 0);
        const sum = a[0] === '1+' ? /\+withTotal(CMC|ManaSymbols_\w+?_)(EQ|GE|LE)(\w+)/.exec(extra.filter ?? '') : null;
        out.parts.push({ t, n: a[0] === 'X1+' ? 'X' : sum ? '1' : a[0], raw: tok, ...extra, ...(sum ? { filter: extra.filter!.replace(sum[0], ''), total: { of: sum[1], cmp: sum[2], want: sum[3] } } : {}) });
      };
      switch (name) {
        case 'Sac': part('sac', { filter: a[1] ?? 'CARDNAME', desc: a[2] }); break;
        case 'Discard': part('discard', { filter: a[1] ?? 'Card', desc: a[2] }); break;
        case 'PayLife': part('life'); break;
        // Browbeat, Book Burning
        case 'DamageYou': part('damageYou'); break;
        // Herald of Leshrac
        case 'GainControl': part('gainControl', { filter: a[1] ?? 'Permanent', desc: a[2] }); break;
        case 'ExileFromGrave': part('exileFromGrave', { filter: a[1] ?? 'Card', desc: a[2] }); break;
        case 'ExileAnyGrave': part('exileAnyGrave', { filter: a[1] ?? 'Card', desc: a[2] }); break;
        case 'ExiledMoveToGrave': part('exiledToGrave', { filter: a[1] ?? 'Card', desc: a[2] }); break;
        case 'ExileCtrlOrGrave': part('exileCtrlOrGrave', { filter: a[1] ?? 'Permanent', desc: a[2] }); break;
        case 'ExileFromHand': part('exileFromHand', { filter: a[1] === 'All' ? 'Hand' : a[1] ?? 'Card', desc: a[2] }); break;
        case 'Exile': part('exile', { filter: a[1] ?? 'CARDNAME', desc: a[2] }); break;
        case 'SubCounter': if (a[2] && !/^(CARDNAME|NICKNAME|OriginalHost)$/.test(a[2])) part('removeAnyCounter', { counter: a[1], filter: a[2], desc: a[3] }); else part('subCounter', { counter: a[1], filter: a[2] }); break;
        case 'AddCounter': part('addCounter', { counter: a[1], filter: a[2] }); break;
        case 'tapXType': part('tapXType', { filter: a[1] ?? 'Creature', desc: a[2] }); break;
        case 'untapYType': part('untapXType', { filter: a[1] ?? 'Creature', desc: a[2] }); break;
        case 'Return': part('return', { filter: a[1] ?? 'CARDNAME', desc: a[2] }); break;
        case 'Mill': part('mill'); break;
        case 'GainLife': part('gainLife'); break;
        case 'Unattach': out.parts.push({ t: 'unattach', n: '1', raw: tok }); break;
        case 'PayEnergy': part('energy'); break;
        // Clay Golem
        case 'RollDice': out.parts.push({ t: 'rollDice', n: a[1] ?? '6', raw: tok }); break;
        case 'Reveal': part('reveal', { filter: (a[1] ?? 'Card').replace(/;/g, ','), desc: a[2] }); break;
        // Monstrous Emergence
        case 'RevealOrChoose': part('reveal', { filter: (a[1] ?? 'Card').replace(/;/g, ','), desc: a[2], orChoose: true }); break;
        case 'Draw': part('draw', { filter: a[1] }); break;
        case 'tapPower': part('tapPower', { filter: a[1] ?? 'Creature', desc: a[2] }); break;
        case 'Exert': part('exert', { filter: a[1] ?? 'CARDNAME' }); break;
        // CR 701.59
        case 'CollectEvidence': out.parts.push({ t: 'collectEvidence', n: a[0] ?? '1', raw: tok }); break;
        // Stalking Leonin, Guardian Archon
        case 'RevealChosen': out.parts.push({ t: 'revealChosen', n: '1', raw: tok, filter: a[0] }); break;
        case 'Blight': out.parts.push({ t: 'blight', n: a[0] ?? '1', raw: tok }); break;
        case 'Behold': part('behold', { filter: a[1] ?? 'Card', desc: a[2] }); break;
        case 'BeholdExile': part('behold', { filter: a[1] ?? 'Card', desc: a[2], counter: 'exile' }); break;
        // Close Encounter
        case 'ChooseCard': part('behold', { filter: (a[1] ?? 'Card').replace(/;/g, ','), desc: a[2], counter: 'choose' }); break;
        case 'Waterbend': part('waterbend'); break;
        // Heirloom Epic
        case 'TapCreatures': part('waterbend', { filter: 'Creature' }); break;
        // Back from the Brink, Merseine
        case 'Mana': part('manaOf', { filter: a[0].split('\\')[1] }); break;
        // Arc-Slogger, Phyrexian Devourer
        case 'ExileFromTop': part('exileFromTop'); break;
        // Tainted Specter, Timestream Navigator
        case 'PutCardToLibFromBattlefield': part('return', { filter: a[2] ?? 'CARDNAME', counter: a[1] === '-1' ? 'libBottom' : 'libTop' }); break;
        // Night Soil
        case 'ExileSameGrave': part('exileAnyGrave', { filter: a[1] ?? 'Card', counter: 'sameGrave' }); break;
        case 'PutCardToLibFromHand': part('handToTop', { filter: a[2] ?? 'Card' }); break;
        case 'PutCardToLibFromGrave': part('graveToBottom', { filter: a[2] ?? 'Card' }); break;
        case 'PutCardToLibFromSameGrave': part('graveToBottom', { filter: a[2] ?? 'Card', counter: 'sameGrave' }); break;
        case 'AddMana': part('addMana', { filter: a[1] }); break;
        case 'FlipCoin': part('flipCoin'); break;
        case 'ExileFromStack': part('exileFromStack', { filter: a[1] ?? 'Card.Self', desc: a[2] }); break;
        case 'RemoveAnyCounter': part('removeAnyCounter', { counter: a[1] ?? 'Any', filter: a[2] ?? 'CARDNAME', desc: a[3] }); break;
        default: out.unsupported.push(`cost:${name}`);
      }
    }
  }
  if (manaTokens.length) {
    out.manaText = forgeManaToBraces(manaTokens.join(' '));
    const pc = parseManaCost(out.manaText);
    out.slots = pc.slots;
    out.hasX = pc.hasX;
  }
  cache.set(key, out);
  return out;
}

export function isSummoningSick(g: G, o: GameObject, forAbility = false): boolean {
  const c = chars(g, o);
  if (!c.types.includes('creature')) return false;
  if (hasKeyword(c, 'Haste')) return false;
  if (forAbility && queryStatic(g, 'ActivateAbilityAsIfHaste', o)) return false;
  const start = g.s.turnStartTs[o.controller] ?? 0;
  return o.ctrlTs > start;
}

function costFc(g: G, ctrl: PlayerId, source: GameObject | undefined, ctx?: Ctx) {
  const fc = filterCtxFor(g, ctrl, source, ctx?.svars);
  if (ctx) { fc.event = ctx.event; fc.remembered = ctx.remembered; fc.targets = ctx.targets; fc.eventPlayer = ctx.event?.player; }
  return fc;
}

function nOf(ctx: Ctx | undefined, g: G, ctrl: PlayerId, n: string, x: number): number {
  // Satya, Aetherflux Genius
  if (n === 'X' && !x && ctx && ctx.svars.X && !/^Count\$xPaid$/.test(ctx.svars.X)) { try { return evalNum(ctx, 'X'); } catch { return 0; } }
  if (n === 'All') return 0; // SubCounter<All/KIND>
  if (n === 'X') return x;
  if (/^\d+$/.test(n)) return parseInt(n, 10);
  // Bolas's Citadel
  if (n === 'ConvertedManaCost' && ctx?.source) return chars(g, ctx.source).cmc;
  if (ctx) return evalNum(ctx, n);
  void g; void ctrl;
  return 1;
}

/** Candidate objects for a cost part. */
export function costCandidates(g: G, ctrl: PlayerId, source: GameObject | undefined, part: CostPart, ctx?: Ctx): GameObject[] {
  const fc = costFc(g, ctrl, source, ctx);
  // Osgir, the Reconstructor
  const f = (part.filter ?? 'Card').replace(/\+With(Same|Different)Names?\b|\.sharesCreatureTypeWith$/, '').replace(/^SameColor$/, 'Card').replace(/\bcmcEQX\b/g, !ctx?.x && !ctx?.xSet ? 'cmcGE0' : `cmcEQ${ctx.x}`);
  const self = f === 'CARDNAME';
  switch (part.t) {
    case 'sac': case 'return': case 'exile': {
      const sacOk = (o: GameObject) => part.t !== 'sac' || !queryStatic(g, 'CantSacrifice', o, { forCost: true });
      if (self) return source && source.zone === 'battlefield' && sacOk(source) ? [source] : [];
      return g.battlefieldOf(ctrl).filter((o) => matchesFilter(fc, f, o) && sacOk(o) && (!source || o.id !== source.id || !/\bOther\b/.test(f)));
    }
    case 'tapXType': case 'untapXType': {
      const wantTapped = part.t === 'untapXType';
      // Fishing Pole
      if (f === 'OriginalHost') return g.battlefieldOf(ctrl).filter((o) => o.tapped === wantTapped && o.attachedTo === source?.id && g.nameOf(o) === part.desc);
      // Benthic Explorers
      const base = (/\bOppCtrl\b/.test(f) ? g.inZone('battlefield').filter((o) => !o.phasedOut) : g.battlefieldOf(ctrl)).filter((o) => o.tapped === wantTapped && matchesFilter(fc, f.replace(/\bUntapped\b/g, 'Card'), o));
      return base.filter((o) => !(part.t === 'tapXType' && isSummoningSick(g, o) && chars(g, o).types.includes('creature') && false));
    }
    case 'discard': {
      if (self) return source && source.zone === 'hand' ? [source] : [];
      // Jandor's Ring
      if (f === 'LastDrawn') return g.inZone('hand', ctrl).filter((o) => o.drawnTurn === g.s.turn && o.drawnNo === g.player(ctrl).cardsDrawn);
      // Forgotten Creation
      return g.inZone('hand', ctrl).filter((o) => (f === 'Hand' || f === 'Random' || matchesFilter(fc, f, o)) && o.id !== source?.id);
    }
    case 'exileFromGrave': return g.inZone('graveyard', ctrl).filter((o) => (f === 'CARDNAME' ? o.id === source?.id : matchesFilter(fc, f, o)));
    case 'exileAnyGrave': {
      const all = g.s.players.map((pl) => g.inZone('graveyard', pl.id).filter((o) => matchesFilter(fc, f, o)));
      return (part.counter === 'sameGrave' ? all.filter((l) => l.length >= (parseInt(part.n, 10) || 1)) : all).flat();
    }
    case 'exiledToGrave': return g.s.players.flatMap((pl) => g.inZone('exile', pl.id)).filter((o) => matchesFilter(fc, f, o));
    case 'exileFromHand':
      // Masked Bandits
      if (self) return source && source.zone === 'hand' ? [source] : [];
      return g.inZone('hand', ctrl).filter((o) => (f === 'Hand' || matchesFilter(fc, f, o)) && o.id !== source?.id);
    // Craft
    case 'exileCtrlOrGrave': return [...g.battlefieldOf(ctrl), ...g.inZone('graveyard', ctrl)].filter((o) => o.id !== source?.id && matchesFilter(fc, f, o));
    // Nivmagus Elemental, Synthesis Pod
    case 'exileFromStack': return f === 'Card.Self' ? (source?.zone === 'stack' ? [source] : []) : g.s.stack.filter((i) => i.kind === 'spell' && i.controller === ctrl).map((i) => g.obj(i.id)).filter((o): o is GameObject => !!o && matchesFilter(fc, f, o));
    case 'gainControl': return g.inZone('battlefield').filter((o) => o.controller !== ctrl && !o.phasedOut && matchesFilter(fc, f, o));
    case 'tapPower': return g.battlefieldOf(ctrl).filter((o) => !o.tapped && matchesFilter(fc, f, o));
    case 'reveal':
      // Heir to Dragonfire
      if (self) return source && source.zone === 'hand' ? [source] : [];
      return [...(part.orChoose ? g.battlefieldOf(ctrl) : []), ...g.inZone('hand', ctrl)].filter((o) => (f === 'Hand' || matchesFilter(fc, f, o)) && o.id !== source?.id);
    default: return [];
  }
}

// Sphinx of the Chimes, Transmutation Font
const nameRule = (part: CostPart) => /\+With(Same|Different)Names?\b/.exec(part.filter ?? '')?.[1] ?? /^SameColor$|\bsharesCreatureTypeWith$/.exec(part.filter ?? '')?.[0];
/** Cards that can still join `picked` */
function namedChoices(g: G, cands: GameObject[], picked: GameObject[], rule: string, n: number): GameObject[] {
  const rest = cands.filter((o) => !picked.includes(o));
  // Illuminated Folio, Weight of Conscience
  const shares = rule === 'SameColor' ? SHARES.sharesColorWith : SHARES[rule];
  if (shares) {
    const fc = costFc(g, cands[0]?.controller ?? '', undefined);
    return rest.filter((o) => (picked.length ? picked : cands.filter((c) => c !== o)).some((c) => shares(fc, o, c)));
  }
  if (rule === 'Different') {
    const used = new Set(picked.map((o) => g.nameOf(o)));
    const free = rest.filter((o) => !used.has(g.nameOf(o)));
    return used.size + new Set(free.map((o) => g.nameOf(o))).size >= n ? free : [];
  }
  return rest.filter((o) => (picked.length ? g.nameOf(o) === g.nameOf(picked[0]) : cands.filter((c) => g.nameOf(c) === g.nameOf(o)).length >= n));
}

// Baron Helmut Zemo, Fabrication Foundry
function worthFor(g: G, o: GameObject, of: string): number {
  const c = chars(g, o);
  if (of === 'CMC') return c.cmc;
  const letter = ({ White: 'W', Blue: 'U', Black: 'B', Red: 'R', Green: 'G' } as Record<string, string>)[of.split('_')[1]!] ?? '?';
  return [...(c.manaCost ?? '').matchAll(/\{([^}]+)\}/g)].filter((m) => m[1]!.includes(letter)).length;
}
function addsUp(g: G, cands: GameObject[], t: NonNullable<CostPart['total']>, x: number): boolean {
  if (!cands.length) return false;
  const want = t.want === 'X' ? x : Number(t.want);
  const worth = cands.map((o) => worthFor(g, o, t.of));
  if (t.cmp === 'GE') return worth.reduce((a, b) => a + b, 0) >= want;
  if (t.cmp === 'LE') return Math.min(...worth) <= want;
  let sums = new Set<number>();
  for (const w of worth) sums = new Set([...sums, w, ...[...sums].map((s) => s + w)].filter((s) => s <= want));
  return sums.has(want);
}
function* pickTotal(g: G, ctrl: PlayerId, source: GameObject | undefined, p: CostPart, cands: GameObject[], x: number, cancellable: boolean): Gen<GameObject[] | null> {
  const t = p.total!, want = t.want === 'X' ? x : Number(t.want);
  const what = t.of === 'CMC' ? 'total mana value' : `${t.of.split('_')[1]!.toLowerCase()} mana symbols in total`;
  const say = `Choose cards to exile: ${what} ${t.cmp === 'GE' ? `${want} or more` : t.cmp === 'LE' ? `${want} or less` : want}`;
  for (let i = 0; i < 20; i++) {
    const resp = yield { kind: 'chooseCards', purpose: 'additionalCost', player: ctrl, prompt: i ? `${say}. That choice doesn't add up, choose again` : say, sourceId: source?.id, from: cands.map((o) => o.id), min: 1, max: cands.length, cancellable, pick: { does: 'exile' } };
    if (resp.kind !== 'cards') return null;
    const got = resp.cards.map((id) => g.mustObj(id)), sum = got.reduce((a, o) => a + worthFor(g, o, t.of), 0);
    if (t.cmp === 'GE' ? sum >= want : t.cmp === 'LE' ? sum <= want : sum === want) return got;
  }
  return null;
}
const COST_VERB = (p: CostPart): string => (({ sac: 'sacrifice', reveal: 'reveal', return: p.counter === 'libBottom' ? 'put on the bottom of its owner\'s library' : p.counter === 'libTop' ? 'put on top of its owner\'s library' : 'return to its owner\'s hand', exile: 'exile', discard: 'discard', exileFromGrave: 'exile', exileAnyGrave: 'exile', exiledToGrave: 'put into its owner\'s graveyard', exileCtrlOrGrave: 'exile', exileFromHand: 'exile', tapXType: 'tap', untapXType: 'untap', gainControl: 'take control of' } as Partial<Record<CostPart['t'], string>>)[p.t] ?? 'exile');

function* pickByRule(g: G, ctrl: PlayerId, source: GameObject | undefined, p: CostPart, cands: GameObject[], rule: string, n: number, cancellable: boolean): Gen<GameObject[] | null> {
  const chosen: GameObject[] = [];
  while (chosen.length < n) {
    const from = namedChoices(g, cands, chosen, rule, n);
    if (!from.length) return null;
    let pick = from[0];
    if (from.length > 1) {
      const resp = yield { kind: 'chooseCards', purpose: 'additionalCost', player: ctrl, prompt: `Choose ${p.desc ?? (rule === 'SameColor' ? 'cards that share a color' : 'a card')} to ${COST_VERB(p)} (${chosen.length + 1} of ${n})`, sourceId: source?.id, from: from.map((o) => o.id), min: 1, max: 1, cancellable };
      if (resp.kind === 'cancel') return null;
      if (resp.kind === 'cards') pick = g.mustObj(resp.cards[0]);
    }
    chosen.push(pick);
  }
  return chosen;
}

function graveCards(g: G, owner: PlayerId, source: GameObject | undefined, part: CostPart, ctx?: Ctx): GameObject[] {
  const fc = filterCtxFor(g, owner, source, ctx?.svars);
  // Daniels, Temporal Agent
  return g.inZone('graveyard', owner).filter((o) => (part.filter === 'CARDNAME' ? o.id === source?.id : matchesFilter(fc, part.filter ?? 'Card', o)));
}

/** Whose graveyards can pay it */
function graveOwners(g: G, ctrl: PlayerId, source: GameObject | undefined, part: CostPart, n: number, ctx?: Ctx): PlayerId[] {
  const who = part.counter === 'sameGrave' ? g.alivePlayers().map((p) => p.id) : [ctrl];
  return who.filter((id) => graveCards(g, id, source, part, ctx).length >= n);
}

export function cantPayLife(g: G, player: PlayerId, manaAbility?: boolean): boolean {
  return g.resolvingCtrl === undefined && queryStatic(g, 'CantPayLife', player, { manaAbility });
}
export function canPayParts(g: G, ctrl: PlayerId, source: GameObject | undefined, pc: ParsedCosts, x = 0, ctx?: Ctx): boolean {
  if (pc.unsupported.length) return false;
  if (pc.tap) {
    if (!source || source.tapped || source.zone !== 'battlefield') return false;
    if (isSummoningSick(g, source, true)) return false;
  }
  if (pc.untap) {
    if (!source || !source.tapped || source.zone !== 'battlefield') return false;
    if (isSummoningSick(g, source, true)) return false;
  }
  const used = new Set<string>();
  for (const p of pc.parts) {
    const n = nOf(ctx, g, ctrl, p.n, x);
    switch (p.t) {
      case 'life': if (n > 0 && !lifePaidByLibrary(g, ctrl, n) && (g.player(ctrl).life < n || cantPayLife(g, ctrl, pc.mana))) return false; break;
      case 'sac': case 'return': case 'exile': case 'discard': case 'exileFromGrave': case 'exileAnyGrave': case 'exiledToGrave': case 'exileCtrlOrGrave': case 'exileFromHand': case 'tapXType': case 'untapXType': case 'gainControl': {
        let c = costCandidates(g, ctrl, source, p, ctx).filter((o) => !used.has(o.id));
        if (p.t === 'tapXType' && source) c = c.filter((o) => !(o.id === source.id && pc.tap));
        if ((p.t === 'discard' || p.t === 'exileFromHand') && p.filter === 'Hand') { for (const o of c) used.add(o.id); break; }
        const rule = nameRule(p);
        if (rule && !namedChoices(g, c, [], rule, n).length) return false;
        if (c.length < n) return false;
        if (p.total && !(p.total.want === 'X' && !ctx?.xSet && !x) && !addsUp(g, c, p.total, x)) return false;
        // reserve for subsequent parts
        for (const o of c.slice(0, n)) used.add(o.id);
        break;
      }
      case 'subCounter': {
        const t = counterKey(p.counter ?? '');
        if (!source || (source.counters[t] ?? 0) < n) return false;
        break;
      }
      case 'mill': if (g.s.lists[ctrl].library.length < n) return false; break;
      case 'graveToBottom': if (!graveOwners(g, ctrl, source, p, n, ctx).length) return false; break;
      case 'handToTop': if (g.s.lists[ctrl].hand.filter((id) => id !== source?.id).length < n) return false; break;
      case 'addMana': case 'flipCoin': break;
      case 'exileFromStack': if (!costCandidates(g, ctrl, source, p, ctx).length) return false; break;
      case 'exileFromTop': if (g.s.lists[ctrl].library.length < n) return false; break;
      case 'energy': if ((g.player(ctrl).counters['ENERGY'] ?? 0) < n) return false; break;
      case 'tapPower': {
        const total = costCandidates(g, ctrl, source, p, ctx).filter((o) => !(source && o.id === source.id && pc.tap)).reduce((a, o) => a + tapPowerOf(g, o, source), 0);
        if (total < n) return false;
        break;
      }
      case 'draw': if (g.s.lists[drawer(p, ctrl)].library.length < n) return false; break;
      case 'exert': if (!source || source.zone !== 'battlefield') return false; break;
      case 'reveal': {
        // Sasaya, Orochi Ascendant, Land Grant
        const c = costCandidates(g, ctrl, source, p, ctx), rule = nameRule(p);
        if (p.filter !== 'Hand' && (c.length < n || (rule && !namedChoices(g, c, [], rule, n).length))) return false;
        break;
      }
      case 'waterbend': {
        const tappable = waterbendCands(g, ctrl, source, pc, new Set()).length;
        if (tappable < n && !canAffordSlots(g, ctrl, parseManaCost(`{${n - tappable}}`).slots, new Set(source ? [source.id] : []))) return false;
        break;
      }
      case 'manaOf': {
        const parts = pc.parts.filter((q) => q.t === 'exileFromGrave');
        const from = p.filter === 'Exiled' ? parts.flatMap((q) => costCandidates(g, ctrl, source, q, ctx)) : hostOf(g, source);
        if (!from.some((o) => g.face(o).manaCost && canAffordSlots(g, ctrl, parseManaCost(g.face(o).manaCost!).slots, new Set()))) return false;
        break;
      }
      case 'collectEvidence': if (g.inZone('graveyard', ctrl).reduce((a, o) => a + chars(g, o).cmc, 0) < n) return false; break;
      case 'revealChosen': if (!source || (p.filter === 'Type' ? !source.chosen.type : source.chosen.player === undefined)) return false; break;
      case 'forage': if (g.inZone('graveyard', ctrl).length < 3 && !g.battlefieldOf(ctrl).some((o) => chars(g, o).subtypes.includes('Food'))) return false; break;
      case 'blight': if (!g.battlefieldOf(ctrl).some((o) => chars(g, o).types.includes('creature'))) return false; break;
      case 'behold': if (!beholdCands(g, ctrl, source, p, ctx).length) return false; break;
      case 'removeAnyCounter': if (removableCounterObjects(g, ctrl, source, p, ctx).reduce((a, o) => a + totalRemovable(o, p.counter ?? 'Any'), 0) < n) return false; break;
      default: break;
    }
  }
  return true;
}

function drawer(p: CostPart, payer: PlayerId): PlayerId {
  return /^(?:its|that):(.+)$/.exec(p.filter ?? '')?.[1] ?? payer;
}

function totalRemovable(o: GameObject, type: string): number {
  if (type === 'Any') return Object.values(o.counters).reduce((a, b) => a + b, 0);
  return o.counters[counterKey(type)] ?? 0;
}
function removableCounterObjects(g: G, ctrl: PlayerId, source: GameObject | undefined, part: CostPart, ctx?: Ctx): GameObject[] {
  const f = part.filter ?? 'CARDNAME';
  if (f === 'CARDNAME') return source ? [source] : [];
  const fc = costFc(g, ctrl, source, ctx);
  return g.battlefieldOf(ctrl).filter((o) => matchesFilter(fc, f, o) && totalRemovable(o, part.counter ?? 'Any') > 0);
}

export function* payParts(g: G, ctrl: PlayerId, source: GameObject | undefined, pc: ParsedCosts, x: number, ctx: Ctx | undefined, scratch: Record<string, unknown>, cancellable = true): Gen<boolean> {
  if (pc.tap && source) tapObject(g, source, true);
  if (pc.untap && source) tapObject(g, source, false);
  const taken = new Set<string>();
  for (const p of pc.parts) {
    const n = nOf(ctx, g, ctrl, p.n, x);
    switch (p.t) {
      case 'life': yield* payLife(g, ctrl, n, source); scratch.lifePaid = Number(scratch.lifePaid ?? 0) + n; break;
      case 'damageYou': yield* dealDamage(g, source ?? null, { kind: 'player', id: ctrl }, n); break;
      case 'gainLife': break;
      case 'energy': removeCounters(g, { kind: 'player', id: ctrl }, 'ENERGY', n); break;
      case 'draw': {
        // Tresserhorn's Lord, Shakedown Heavy
        const who = drawer(p, ctrl);
        const got = yield* drawCards(g, who, n);
        if (got.length) g.log(`${g.pn(who)} draws ${got.length} card${got.length > 1 ? 's' : ''}.`);
        break;
      }
      case 'tapPower': {
        // Crew / Saddle style
        const cands = costCandidates(g, ctrl, source, p, ctx).filter((o) => !taken.has(o.id) && !(source && chars(g, source).subtypes.includes('Vehicle') && queryStatic(g, 'CantCrew', o)));
        const power = (o: GameObject) => tapPowerOf(g, o, source);
        let chosen: GameObject[] = [];
        for (let attempt = 0; attempt < 5; attempt++) {
          const resp = yield { kind: 'chooseCards', purpose: 'additionalCost', player: ctrl, prompt: `Tap any number of untapped ${p.desc ?? 'creatures'} with total power ${n} or more`, sourceId: source?.id, from: cands.map((o) => o.id), min: 1, max: cands.length, cancellable };
          if (resp.kind === 'cancel') return false;
          chosen = resp.kind === 'cards' ? resp.cards.map((id) => cands.find((o) => o.id === id)).filter((o): o is GameObject => !!o) : [];
          if (chosen.reduce((a, o) => a + power(o), 0) >= n) break;
          chosen = [];
        }
        if (!chosen.length) {
          let tot = 0;
          for (const o of [...cands].sort((a, b) => power(b) - power(a))) { if (tot >= n) break; chosen.push(o); tot += power(o); }
        }
        for (const o of chosen) { taken.add(o.id); tapObject(g, o, true, scratch.teamwork ? { teamwork: true } : {}); }
        if (source) (source.special ??= {}).crewedBy = chosen.length;
        const list = (scratch['tapped'] ??= []) as GameObject[];
        for (const o of chosen) list.push(structuredClone(o));
        if (source) { const t = (g.s.turnInfo.tally ??= {}); t[`crew:${source.id}`] = (t[`crew:${source.id}`] ?? 0) + chosen.length; }
        // Getaway Car
        if (source) for (const o of chosen) { const sp = (o.special ??= {}); sp.crewed = `${sp.crewed?.toString().startsWith(`${g.s.turn}|`) ? sp.crewed : `${g.s.turn}|`}${source.id}|`; }
        break;
      }
      case 'exert': if (source) { source.special = { ...(source.special ?? {}), exerted: g.s.turn }; g.log(`${g.r(source)} is exerted.`, { kind: 'game' }); g.touch(); emit(g, { type: 'Exerted', card: source.id, player: ctrl }); } break;
      case 'reveal': {
        const cands = costCandidates(g, ctrl, source, p, ctx).filter((o) => !taken.has(o.id));
        let chosen: GameObject[] = p.filter === 'Hand' ? cands : cands.slice(0, n);
        const rule = nameRule(p);
        if (rule) {
          const got = yield* pickByRule(g, ctrl, source, p, cands, rule, n, cancellable);
          if (!got) return false;
          chosen = got;
        } else if (p.filter !== 'Hand' && cands.length > n) {
          const resp = yield { kind: 'chooseCards', purpose: 'additionalCost', player: ctrl, prompt: p.orChoose ? `Choose a ${p.filter?.toLowerCase() ?? 'card'} you control, or one in your hand to reveal` : `Choose ${n} ${p.desc ?? 'card(s)'} to reveal`, sourceId: source?.id, from: cands.map((o) => o.id), min: n, max: n, cancellable };
          if (resp.kind === 'cancel') return false;
          chosen = resp.kind === 'cards' ? resp.cards.map((id) => g.mustObj(id)) : chosen;
        }
        for (const o of chosen) taken.add(o.id);
        ((scratch.revealedCost ??= []) as GameObject[]).push(...chosen.map((o) => structuredClone(o)));
        g.s.revealed.push({ id: ++g.s.nextReveal, cards: chosen.map((o) => o.id), by: ctrl, to: 'all', reason: source ? g.nameOf(source) : 'cost' });
        g.log(`${g.pn(ctrl)} reveals ${chosen.map((o) => g.nameOf(o)).join(', ') || 'an empty hand'}.`, { kind: 'game', player: ctrl });
        g.touch();
        break;
      }
      case 'manaOf': {
        const card = p.filter === 'Exiled' ? (scratch.exiled as GameObject[] | undefined)?.at(-1) : hostOf(g, source)[0];
        const cost = card ? g.face(card).manaCost : undefined;
        if (!cost) return false;
        if ((yield* payManaSlots(g, ctrl, parseManaCost(cost).slots, source, cancellable, source ? g.nameOf(source) : '', undefined)) === null) return false;
        break;
      }
      case 'waterbend': {
        const cands = waterbendCands(g, ctrl, source, pc, taken);
        let chosen: GameObject[] = [];
        if (cands.length) {
          const resp = yield { kind: 'chooseCards', purpose: 'additionalCost', player: ctrl, prompt: p.filter ? `Tap creatures to help pay ${n} (each pays for {1})` : `Waterbend ${n}: tap artifacts and creatures to help pay (each pays for {1})`, sourceId: source?.id, from: cands.map((o) => o.id), min: 0, max: Math.min(n, cands.length), cancellable };
          if (resp.kind === 'cancel') return false;
          chosen = resp.kind === 'cards' ? resp.cards.map((id) => g.mustObj(id)).slice(0, n) : [];
        }
        for (const o of chosen) { taken.add(o.id); tapObject(g, o, true); }
        if (!p.filter) bent(g, ctrl, 'water');
        const left = n - chosen.length;
        if (left > 0) {
          const spent = yield* payManaSlots(g, ctrl, parseManaCost(`{${left}}`).slots, source, cancellable, source ? g.nameOf(source) : '', source && pc.tap ? new Set([source.id]) : undefined);
          if (spent === null) return false;
        }
        break;
      }
      case 'collectEvidence': {
        const gy = g.inZone('graveyard', ctrl);
        let chosen: GameObject[] = [];
        // Urgent Necropsy
        if (gy.reduce((t, o) => t + chars(g, o).cmc, 0) < n) { g.log(`${g.pn(ctrl)} can't collect evidence ${n}.`); return false; }
        if (n <= 0) break;
        for (let attempt = 0; ; attempt++) {
          if (attempt >= 5) { chosen = [...gy]; break; }
          const resp = yield { kind: 'chooseCards', purpose: 'additionalCost', player: ctrl, prompt: `Collect evidence ${n}: exile cards with total mana value ${n} or more from your graveyard`, sourceId: source?.id, from: gy.map((o) => o.id), min: 1, max: gy.length, cancellable };
          if (resp.kind === 'cancel') return false;
          chosen = resp.kind === 'cards' ? resp.cards.map((id) => g.mustObj(id)) : [];
          if (chosen.reduce((a, o) => a + chars(g, o).cmc, 0) >= n) break;
          if (resp.kind !== 'cards') { chosen = [...gy]; break; }
        }
        const list = (scratch.collected ??= []) as GameObject[];
        for (const o of chosen) { list.push(structuredClone(o)); yield* moveObject(g, o.id, 'exile', { cause: 'collectEvidence' }); }
        g.log(`${g.pn(ctrl)} collects evidence ${n}.`);
        emit(g, { type: 'CollectedEvidence', player: ctrl });
        break;
      }
      case 'revealChosen': {
        if (source) { if (source.special) delete source.special.secretChoice; g.log(`${g.pn(ctrl)} reveals the chosen ${p.filter === 'Type' ? `type (${source.chosen.type})` : `player (${g.pn(source.chosen.player ?? ctrl)})`}.`); }
        break;
      }
      case 'forage': {
        const foods = g.battlefieldOf(ctrl).filter((o) => !taken.has(o.id) && chars(g, o).subtypes.includes('Food'));
        const gy = g.inZone('graveyard', ctrl);
        let useFood = foods.length > 0 && gy.length < 3;
        if (foods.length > 0 && gy.length >= 3) {
          const resp = yield { kind: 'chooseOption', purpose: 'additionalCost', player: ctrl, prompt: 'Forage: sacrifice a Food or exile three cards from your graveyard?', sourceId: source?.id, options: [{ id: 'food', label: 'Sacrifice a Food' }, { id: 'gy', label: 'Exile three cards from graveyard' }], min: 1, max: 1, cancellable };
          if (resp.kind === 'cancel') return false;
          useFood = resp.kind === 'options' && resp.ids[0] === 'food';
        }
        let chosen: GameObject[];
        if (useFood) {
          chosen = foods.slice(0, 1);
          if (foods.length > 1) {
            const resp = yield { kind: 'chooseCards', purpose: 'additionalCost', player: ctrl, prompt: 'Choose a Food to sacrifice', sourceId: source?.id, from: foods.map((o) => o.id), min: 1, max: 1, cancellable };
            if (resp.kind === 'cancel') return false;
            if (resp.kind === 'cards' && resp.cards[0]) chosen = [g.mustObj(resp.cards[0])];
          }
        } else {
          chosen = gy.slice(0, 3);
          if (gy.length > 3) {
            const resp = yield { kind: 'chooseCards', purpose: 'additionalCost', player: ctrl, prompt: 'Choose three cards from your graveyard to exile', sourceId: source?.id, from: gy.map((o) => o.id), min: 3, max: 3, cancellable };
            if (resp.kind === 'cancel') return false;
            if (resp.kind === 'cards' && resp.cards.length === 3) chosen = resp.cards.map((id) => g.mustObj(id));
          }
        }
        for (const o of chosen) {
          taken.add(o.id);
          const moved = yield* moveObject(g, o.id, useFood ? 'graveyard' : 'exile', { cause: useFood ? 'sac' : 'exileFromGrave' });
          if (useFood) emit(g, { type: 'Sacrificed', card: moved?.id, oldId: o.id, player: ctrl, cardLki: g.s.lki[o.id] });
        }
        emit(g, { type: 'Forage', player: ctrl });
        g.log(`${g.pn(ctrl)} forages (${useFood ? 'sacrifices a Food' : 'exiles three cards from graveyard'}).`);
        break;
      }
      case 'rollDice': {
        const roll = 1 + g.int(n);
        scratch.rolledX = roll;
        (g.s.turnInfo.tally ??= {})[`roll:${ctrl}`] = (g.s.turnInfo.tally[`roll:${ctrl}`] ?? 0) + 1;
        emit(g, { type: 'RolledDie', player: ctrl, amount: roll, extra: { sides: n } });
        emit(g, { type: 'RolledDieOnce', player: ctrl, amount: roll });
        g.log(`${g.pn(ctrl)} rolls a d${n}: ${roll}.`, { kind: 'game', player: ctrl });
        break;
      }
      case 'blight': {
        const cands = g.battlefieldOf(ctrl).filter((o) => chars(g, o).types.includes('creature'));
        let pick = cands[0];
        if (cands.length > 1) {
          const resp = yield { kind: 'chooseCards', purpose: 'additionalCost', player: ctrl, prompt: `Blight ${n}: choose a creature you control to get ${n} -1/-1 counter${n === 1 ? '' : 's'}`, sourceId: source?.id, from: cands.map((o) => o.id), min: 1, max: 1, cancellable };
          if (resp.kind === 'cancel') return false;
          if (resp.kind === 'cards' && resp.cards[0]) pick = g.mustObj(resp.cards[0]);
        }
        if (pick) { (scratch.counterPut ??= [] as GameObject[]); (scratch.counterPut as GameObject[]).push(structuredClone(pick)); }
        if (pick) { addCounters(g, { kind: 'object', id: pick.id }, 'M1M1', n, ctrl); g.log(`${g.pn(ctrl)} blights ${n}: ${g.r(pick)} gets ${n} -1/-1 counter${n === 1 ? '' : 's'}.`); }
        break;
      }
      case 'behold': {
        const cands = beholdCands(g, ctrl, source, p, ctx);
        let pick = cands[0];
        if (cands.length > 1) {
          const resp = yield { kind: 'chooseCards', purpose: 'additionalCost', player: ctrl, prompt: p.counter === 'choose' ? 'Choose a card for the additional cost' : `Behold ${p.desc ?? 'a card'}: choose one you control or reveal one from your hand`, sourceId: source?.id, from: cands.map((o) => o.id), min: 1, max: 1, cancellable };
          if (resp.kind === 'cancel') return false;
          if (resp.kind === 'cards' && resp.cards[0]) pick = g.mustObj(resp.cards[0]);
        }
        if (pick) {
          if (pick.zone === 'hand') g.s.revealed.push({ id: ++g.s.nextReveal, cards: [pick.id], by: ctrl, to: 'all', reason: source ? g.nameOf(source) : 'behold' });
          g.log(`${g.pn(ctrl)} ${p.counter === 'choose' ? 'chooses' : 'beholds'} ${g.nameOf(pick)}.`, { kind: 'game', player: ctrl });
          ((scratch.beheld ??= []) as GameObject[]).push(structuredClone(pick));
          if (p.counter === 'choose') ((scratch.revealedCost ??= []) as GameObject[]).push(structuredClone(pick));
          if (p.counter === 'exile' && source) {
            const moved = yield* moveObject(g, pick.id, 'exile', { cause: 'exile' });
            const host = g.obj(source.id);
            if (moved && host) (host.linked ??= []).push(moved.id);
          }
          g.touch();
        }
        break;
      }
      case 'removeAnyCounter': {
        let left = n;
        const objs = removableCounterObjects(g, ctrl, source, p, ctx);
        while (left > 0 && objs.length) {
          let target = objs[0];
          if (objs.length > 1) {
            const resp = yield { kind: 'chooseCards', purpose: 'additionalCost', player: ctrl, prompt: `Choose a permanent to remove a counter from`, sourceId: source?.id, from: objs.map((o) => o.id), min: 1, max: 1, cancellable };
            if (resp.kind === 'cancel') return false;
            if (resp.kind === 'cards' && resp.cards[0]) target = g.mustObj(resp.cards[0]);
          }
          let type = counterKey(p.counter === 'Any' ? '' : p.counter ?? '');
          if (p.counter === 'Any') {
            const kinds = Object.keys(target.counters).filter((k) => target.counters[k] > 0);
            type = kinds[0];
            if (kinds.length > 1) {
              const resp = yield { kind: 'chooseOption', purpose: 'additionalCost', player: ctrl, prompt: 'Choose a kind of counter to remove', sourceId: source?.id, options: kinds.map((k) => ({ id: k, label: k })), min: 1, max: 1, cancellable };
              if (resp.kind === 'cancel') return false;
              if (resp.kind === 'options' && resp.ids[0]) type = resp.ids[0];
            }
          }
          removeCounters(g, { kind: 'object', id: target.id }, type, 1);
          left--;
          const idx = objs.findIndex((o) => totalRemovable(g.obj(o.id) ?? o, p.counter ?? 'Any') <= 0);
          if (idx >= 0) objs.splice(idx, 1);
        }
        break;
      }
      case 'mill': scratch['milled'] = yield* millCards(g, ctrl, n); break;
      case 'addMana': {
        const color = (p.filter ?? 'C') as keyof ReturnType<G['player']>['mana'];
        g.player(ctrl).mana[color] += n;
        g.log(`${g.pn(ctrl)} adds ${`{${color}}`.repeat(n)}.`);
        g.touch();
        break;
      }
      case 'flipCoin': for (let i = 0; i < n; i++) {
        const heads = g.coin();
        const won = g.coin() === heads;
        g.log(`${g.pn(ctrl)} flips a coin and ${won ? 'wins' : 'loses'} the flip.`);
        emit(g, { type: 'FlippedCoin', player: ctrl, extra: { heads, won } });
      } break;
      case 'exileFromStack': {
        const spells = costCandidates(g, ctrl, source, p, ctx);
        let pick = spells[0];
        if (spells.length > 1) {
          const resp = yield { kind: 'chooseCards', purpose: 'additionalCost', player: ctrl, prompt: `Choose ${p.desc ?? 'a spell'} to exile`, sourceId: source?.id, from: spells.map((o) => o.id), min: 1, max: 1, cancellable };
          if (resp.kind === 'cancel') return false;
          if (resp.kind === 'cards') pick = g.mustObj(resp.cards[0]);
        }
        if (!pick) return false;
        ((scratch.exiled ??= []) as GameObject[]).push(structuredClone(pick));
        if (pick.id !== source?.id) g.log(`${g.pn(ctrl)} exiles ${g.r(pick)} from the stack.`, { kind: 'game', player: ctrl });
        yield* moveObject(g, pick.id, 'exile', { cause: 'exileFromStack' });
        break;
      }
      case 'graveToBottom': {
        const owners = graveOwners(g, ctrl, source, p, n, ctx);
        let owner = owners[0];
        if (owners.length > 1) {
          const resp = yield { kind: 'chooseOption', purpose: 'additionalCost', player: ctrl, prompt: 'Whose graveyard?', sourceId: source?.id, options: owners.map((id) => ({ id, label: g.pn(id) })), min: 1, max: 1, cancellable };
          if (resp.kind === 'cancel') return false;
          if (resp.kind === 'options' && owners.includes(resp.ids[0] as PlayerId)) owner = resp.ids[0] as PlayerId;
        }
        const cands = graveCards(g, owner, source, p, ctx);
        let chosen = cands.slice(0, n);
        if (cands.length > n) {
          const resp = yield { kind: 'chooseCards', purpose: 'additionalCost', player: ctrl, prompt: `Choose ${n} card${n === 1 ? '' : 's'} to put on the bottom of ${owner === ctrl ? 'your' : `${g.pn(owner)}'s`} library`, sourceId: source?.id, from: cands.map((o) => o.id), min: n, max: n, cancellable };
          if (resp.kind === 'cancel') return false;
          if (resp.kind === 'cards') chosen = resp.cards.map((id) => g.mustObj(id));
        }
        for (const o of chosen) yield* moveObject(g, o.id, 'library', { position: 'bottom' });
        g.log(`${g.pn(ctrl)} puts ${n} card${n === 1 ? '' : 's'} from a graveyard on the bottom of the library.`);
        break;
      }
      case 'handToTop': {
        const hand = g.inZone('hand', ctrl).filter((o) => o.id !== source?.id);
        let chosen = hand.slice(0, n);
        if (hand.length > n) {
          const resp = yield { kind: 'chooseCards', purpose: 'additionalCost', player: ctrl, prompt: `Choose ${n} card${n === 1 ? '' : 's'} to put on top of your library`, sourceId: source?.id, from: hand.map((o) => o.id), min: n, max: n, cancellable };
          if (resp.kind === 'cancel') return false;
          if (resp.kind === 'cards') chosen = resp.cards.map((id) => g.mustObj(id));
        }
        for (const o of chosen) yield* moveObject(g, o.id, 'library', { position: 'top' });
        g.log(`${g.pn(ctrl)} puts ${n} card${n === 1 ? '' : 's'} from their hand on top of their library.`);
        break;
      }
      case 'exileFromTop': {
        const top = topSlice(g.s.lists[ctrl].library, n).reverse();
        // Phyrexian Devourer
        for (const id of top) { const was = structuredClone(g.mustObj(id)); ((scratch.exiled ??= []) as GameObject[]).push(was); yield* moveObject(g, id, 'exile'); }
        if (top.length) g.log(`${g.pn(ctrl)} exiles the top ${top.length} card${top.length === 1 ? '' : 's'} of their library.`);
        break;
      }
      case 'subCounter': if (source) {
        // Jar of Eyeballs, Geometric Nexus
        const nn = p.n === 'All' ? source.counters[counterKey(p.counter ?? '')] ?? 0 : n;
        scratch.costCountersRemoved = nn;
        removeCounters(g, { kind: 'object', id: source.id }, counterKey(p.counter ?? ''), nn);
      } break;
      case 'addCounter': if (source) addCounters(g, { kind: 'object', id: source.id }, counterKey(p.counter ?? ''), n); break;
      case 'unattach': if (source) { if (source.attachedTo !== undefined) unattached(g, source, source.attachedTo as ObjectId); source.attachedTo = undefined; g.touch(); } break;
      case 'sac': case 'return': case 'exile': case 'discard': case 'exileFromGrave': case 'exileAnyGrave': case 'exiledToGrave': case 'exileCtrlOrGrave': case 'exileFromHand': case 'tapXType': case 'untapXType': case 'gainControl': {
        const cands = costCandidates(g, ctrl, source, p, ctx).filter((o) => !taken.has(o.id));
        let chosen: GameObject[];
        const verb = COST_VERB(p);
        const rule = nameRule(p);
        if (rule) {
          const got = yield* pickByRule(g, ctrl, source, p, cands, rule, n, cancellable);
          if (!got) return false;
          chosen = got;
        } else if (p.total) {
          const got = yield* pickTotal(g, ctrl, source, p, cands, x, cancellable);
          if (!got) return false;
          chosen = got;
        // Kaervek's Spite, Soulblast
        } else if (((p.t === 'discard' || p.t === 'exileFromHand') && p.filter === 'Hand') || p.n === 'All') chosen = cands;
        // CR 118.3
        else if (cands.length < n) return false;
        else if (p.filter === 'Random') chosen = g.shuffleArr([...cands]).slice(0, n);
        else if (p.filter === 'CARDNAME' || cands.length <= n) chosen = cands.slice(0, n);
        else {
          const resp = yield {
            kind: 'chooseCards', purpose: 'additionalCost', player: ctrl, prompt: `Choose ${n} ${p.desc ?? 'card(s)'} to ${verb}`, sourceId: source?.id,
            from: cands.map((o) => o.id), min: n, max: n, cancellable,
          };
          if (resp.kind === 'cancel') return false;
          chosen = resp.kind === 'cards' ? resp.cards.map((id) => g.mustObj(id)) : cands.slice(0, n);
        }
        // Night Soil
        if (p.counter === 'sameGrave' && p.t === 'exileAnyGrave' && chosen.some((o) => o.owner !== chosen[0].owner)) chosen = cands.filter((o) => o.owner === chosen[0].owner).slice(0, n);
        for (const o of chosen) taken.add(o.id);
        const discBatch: (string | undefined)[] = [];
        const list = (scratch[p.t === 'sac' ? 'sacrificed' : p.t === 'discard' ? 'discarded' : p.t === 'tapXType' ? 'tapped' : 'exiled'] ??= []) as GameObject[];
        // Scarlet Spider, Ben Reilly
        if (p.t === 'return') ((scratch.returned ??= []) as GameObject[]).push(...chosen.map((o) => structuredClone(o)));
        for (const o of chosen) {
          list.push(structuredClone(o));
          if (p.t === 'tapXType') tapObject(g, o, true);
          else if (p.t === 'untapXType') { ((scratch.untapped ??= []) as GameObject[]).push(structuredClone(o)); tapObject(g, o, false); }
          else if (p.t === 'gainControl') {
            const prevControl = { [o.id]: o.controller };
            o.controller = ctrl; o.ctrlTs = g.ts();
            g.log(`${g.pn(ctrl)} gains control of ${g.r(o)}.`);
            addEffect(g, { controller: ctrl, source: source?.id, duration: 'forever', objs: [o.id], mods: { control: ctrl, prevControl } });
          }
          else {
            const dest = p.t === 'sac' || p.t === 'exiledToGrave' ? 'graveyard' : p.t === 'discard' ? 'graveyard' : p.t === 'return' ? 'hand' : 'exile';
            const lkiBefore = chars(g, o);
            if (p.t === 'return') { const at = g.s.combat?.attackers.find((a) => a.id === o.id); if (at) scratch.returnedAttack = at.target; }
            const moved = p.t === 'return' && p.counter?.startsWith('lib') ? yield* moveObject(g, o.id, 'library', { cause: p.t, position: p.counter === 'libBottom' ? 'bottom' : 'top' }) : yield* moveObject(g, o.id, dest, { cause: p.t, asCost: true, ...(p.t === 'discard' && scratch.cycling ? { cycling: true } : {}) });
            if (p.t === 'sac') emit(g, { type: 'Sacrificed', card: moved?.id, oldId: o.id, player: ctrl, cardLki: g.s.lki[o.id] });
            if (p.t === 'discard') { emit(g, { type: 'Discarded', card: moved?.id, oldId: o.id, player: ctrl, cardLki: g.s.lki[o.id], extra: { asCost: true } }); discBatch.push(moved?.id); }
            void lkiBefore;
            // Gorex, the Tombshell
            const host = source && source.id !== o.id ? g.obj(source.id) : undefined;
            if (host && moved?.zone === 'exile' && !(host.linked ??= []).includes(moved.id)) host.linked.push(moved.id);
          }
        }
        if (p.t === 'discard') emitDiscardedAll(g, ctrl, discBatch, p.filter === 'Random');
        break;
      }
    }
  }
  return true;
}

export type { ObjectId };

function beholdCands(g: G, ctrl: PlayerId, source: GameObject | undefined, p: CostPart, ctx?: Ctx): GameObject[] {
  const fc = costFc(g, ctrl, source, ctx);
  const f = p.filter ?? 'Card';
  const more = p.counter === 'choose' ? g.inZone('exile', ctrl) : g.inZone('hand', ctrl);
  return [...g.battlefieldOf(ctrl), ...more].filter((o) => o.id !== source?.id && matchesFilter(fc, f, o));
}

export function tapPowerOf(g: G, o: GameObject, source: GameObject | undefined, station = false): number {
  let value = chars(g, o).power ?? 0;
  if (source && chars(g, source).subtypes.some((t) => t === 'Vehicle' || t === 'Mount' || (station && (t === 'Spacecraft' || t === 'Planet')))) {
    for (const sc of activeStatics(g, 'TapPowerValue')) {
      if (!matchesFilter(staticFc(sc), sc.st.params.ValidCard ?? 'Card.Self', o)) continue;
      if (!(sc.st.params.ValidSA ?? 'Crew,Saddle').split(',').some((x) => (station ? /Station/ : /Crew|Saddle/).test(x))) continue;
      const v = sc.st.params.Value;
      if (v === 'Toughness') value = chars(g, o).toughness ?? 0;
      else value += staticNum(sc, 'Value', 0);
    }
  }
  return Math.max(0, value);
}

const hostOf = (g: G, source: GameObject | undefined): GameObject[] => { const h = source?.attachedTo ? g.obj(source.attachedTo) : undefined; return h ? [h] : []; };

function waterbendCands(g: G, ctrl: PlayerId, source: GameObject | undefined, pc: ParsedCosts, taken: Set<string>): GameObject[] {
  const only = pc.parts.find((q) => q.t === 'waterbend')?.filter;
  return g.battlefieldOf(ctrl).filter((o) => !o.tapped && !taken.has(o.id) && !(source && o.id === source.id && pc.tap) && chars(g, o).types.some((t) => t === 'creature' || (t === 'artifact' && !only)));
}
