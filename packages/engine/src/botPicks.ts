// How every practice bot answers "choose a creature type", "choose a color", "choose a player" and the like: the answer that suits its
// own deck and board, or hurts its opponents most, depending on what the card does with it. A bot knows its own deck list; of its
// opponents it only counts what everybody can see.
import { COLORS, type Color, type Decision, type ManaSymbol, type PlayerId } from '@commandery/shared';
import type { G } from './core.js';
import type { GameObject } from './state.js';
import { chars } from './characteristics.js';
import { parseManaCost } from './mana.js';
import { isPickAsk, type PickAsk } from './pickAsk.js';
import { isCreature, pw, tough } from './botSense.js';
import { type Politics, foes, friendly, hash01, targetPreference } from './botPolitics.js';

type OptionDecision = Extract<Decision, { kind: 'chooseOption' }>;
type Score = Map<string, number>;
const add = (s: Score, k: string, n: number) => { s.set(k, (s.get(k) ?? 0) + n); };
const worth = (g: G, o: GameObject) => 1 + chars(g, o).cmc + pw(g, o) + tough(g, o) / 2;

/** My deck list: every card I own, wherever it is now. Which card is where in the library plays no part. */
const deckOf = (g: G, me: PlayerId) => Object.values(g.s.objects).filter((o) => o.owner === me && !o.isToken && !!o.cardId);
/** What everybody can see of a player's deck, and how much each card says about what they are playing. */
function seenOf(g: G, p: PlayerId): { o: GameObject; w: number }[] {
  const { graveyard, exile, command } = g.s.lists[p];
  const at = (ids: string[], w: number) => ids.map((id) => ({ o: g.s.objects[id], w }));
  const stack = Object.values(g.s.objects).filter((o) => o.zone === 'stack' && o.controller === p);
  return [...g.battlefieldOf(p).map((o) => ({ o, w: 1 })), ...stack.map((o) => ({ o, w: 2 })), ...at(command, 2), ...at(graveyard, 0.3), ...at(exile, 0.3)].filter((x) => !!x.o && !x.o.faceDown);
}

/** "Goblins", "Elves", "Dwarves", "Mercenaries": the creature type a word of rules text means. */
const singular = (w: string) => [w, w.replace(/s$/, ''), w.replace(/ves$/, 'f'), w.replace(/ies$/, 'y'), w.replace(/es$/, '')];
function typesNamed(g: G, o: GameObject, among: Set<string>): Set<string> {
  const name = g.nameOf(o);
  const text = (chars(g, o).text ?? '').split(name).join(' ').split(name.split(',')[0]).join(' ');
  const out = new Set<string>();
  for (const m of text.matchAll(/(non-)?\b([A-Z][a-z]+(?:-[A-Z][a-z]+)?)\b/g)) if (!m[1]) { const t = singular(m[2]).find((x) => among.has(x)); if (t) out.add(t); }
  return out;
}

/** The types my deck is built around: cards of the type, more for those in play or in hand, and cards that ask for it by name. */
function deckTypes(g: G, me: PlayerId, among: Set<string>): Score {
  const s: Score = new Map();
  for (const o of deckOf(g, me)) {
    const lead = !!o.commanderKey;
    const w = (lead ? 3 : 1) + (o.zone === 'battlefield' ? 1 : o.zone === 'hand' ? 0.5 : 0);
    for (const t of chars(g, o).subtypes) if (among.has(t)) add(s, t, w);
    for (const t of typesNamed(g, o, among)) add(s, t, lead ? 4 : 0.5);
  }
  for (const o of g.battlefieldOf(me)) if (o.isToken) for (const t of chars(g, o).subtypes) if (among.has(t)) add(s, t, 0.5);
  return s;
}
function boardTypes(g: G, p: PlayerId, among: Set<string>, weigh: (o: GameObject) => number): Score {
  const s: Score = new Map();
  for (const o of g.battlefieldOf(p)) for (const t of new Set(chars(g, o).subtypes)) if (among.has(t)) add(s, t, weigh(o));
  return s;
}
const merge = (...parts: [Score, number][]): Score => { const s: Score = new Map(); for (const [p, w] of parts) for (const [k, n] of p) add(s, k, n * w); return s; };

/** Creatures or cards of my opponents that the answer is aimed at: one targeted player, or all of them. */
function victims(g: G, me: PlayerId, ask: PickAsk): PlayerId[] {
  const hit = ask.targets.flatMap((t) => (t.kind === 'player' && t.id !== me ? [t.id as PlayerId] : []));
  return hit.length ? hit : foes(g, me);
}

function creatureTypes(g: G, me: PlayerId, ask: PickAsk, among: Set<string>): Score {
  const { logic, text } = ask;
  const deck = deckTypes(g, me, among);
  const mineBy = (f: (o: GameObject) => number) => boardTypes(g, me, among, f);
  const value = (o: GameObject) => (isCreature(g, o) ? worth(g, o) : 0);
  const theirs = () => {
    const ps = victims(g, me, ask);
    const seen: Score = new Map();
    // an empty board still has commanders and graveyards to go by
    for (const p of ps) for (const { o, w } of seenOf(g, p)) if (o.zone !== 'battlefield') for (const t of chars(g, o).subtypes) if (among.has(t)) add(seen, t, w * 0.2);
    return merge(...ps.map((p): [Score, number] => [boardTypes(g, p, among, value), 1]), [seen, 1]);
  };
  // "creatures that aren't of the chosen type": the type that saves the most of mine and the least of theirs
  if (/(aren't|isn't) of (the|a|that)( chosen)? type|(aren't|isn't) of (a|the) type chosen/i.test(text)) return merge([mineBy(value), 1], [theirs(), -1], [deck, 0.01]);
  const against = /Opp|Human/.test(logic)
    || (!logic && !/chosen type (that )?you control|type you control|you control of (the|that)/i.test(text) && /gets? -|destroy|attack this turn if able|discards? all/i.test(text));
  if (against) {
    // it hits my own creatures of that type too, unless the card says otherwise or protects me from them
    const spares = /opponents? controls?|protection|prevent|target player|onto|owner's hand/i.test(text);
    return merge([theirs(), 1], ...(spares ? [] : [[mineBy(value), -1] as [Score, number]]));
  }
  if (/Graveyard/.test(logic)) {
    const s: Score = new Map();
    for (const id of g.s.lists[me].graveyard) { const o = g.s.objects[id]; if (o && isCreature(g, o)) for (const t of chars(g, o).subtypes) if (among.has(t)) add(s, t, worth(g, o)); }
    return merge([s, 1], [deck, 0.01]);
  }
  // counted or pumped right now: what I have in play, and the deck only to break ties
  if (/ComputerControls$/.test(logic) || (!logic && /type you control|you control of (the|that)|target player controls/i.test(text))) return merge([mineBy(() => 1), 1], [deck, 0.01]);
  return deck;
}

const COLOR_OF: Record<string, Color> = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' };
const TYPE_COLOR: Record<string, Color> = { Plains: 'W', Island: 'U', Swamp: 'B', Mountain: 'R', Forest: 'G' };
function pips(cost: string | null | undefined): Partial<Record<Color, number>> {
  const out: Partial<Record<Color, number>> = {};
  const put = (c: string, n: number) => { if (c in LANDS) out[c as Color] = (out[c as Color] ?? 0) + n; };
  for (const sl of parseManaCost(cost ?? null).slots) {
    if (sl.t === 'color' || sl.t === 'twobrid') put(sl.c, sl.t === 'color' ? 1 : 0.5);
    else if (sl.t === 'hybrid' || sl.t === 'phyrexian') for (const c of sl.opts) put(c, 0.5);
  }
  return out;
}
const LANDS: Record<Color, string> = { W: 'Plains', U: 'Island', B: 'Swamp', R: 'Mountain', G: 'Forest' };
/** The coloured mana I need: my deck's costs, the cards I hold most of all. `short`: less of what I can already make. */
export function manaNeed(g: G, me: PlayerId, short: boolean): Score {
  const s: Score = new Map();
  for (const o of deckOf(g, me)) {
    if (o.zone === 'battlefield' || o.zone === 'graveyard') continue;
    const w = o.zone === 'hand' ? 6 : o.zone === 'command' ? 4 : 1;
    for (const [c, n] of Object.entries(pips(chars(g, o).manaCost))) add(s, c, n * w);
  }
  if (!short) return s;
  const have: Score = new Map();
  for (const o of g.battlefieldOf(me)) {
    const c = chars(g, o);
    const made = c.types.includes('land') || c.types.includes('artifact') ? `${c.text ?? ''}` : '';
    for (const col of COLORS) if (c.subtypes.includes(LANDS[col]) || new RegExp(`Add [^.]*(\\{${col}\\}|any color)`).test(made)) add(have, col, 1);
  }
  return new Map([...s].map(([c, n]) => [c, n / (1 + (have.get(c) ?? 0))]));
}

function colorScore(g: G, me: PlayerId, ask: PickAsk): Score {
  const { logic, text } = ask;
  const s: Score = new Map();
  const count = (o: GameObject, w: number) => { for (const c of chars(g, o).colors) add(s, c, w); };
  const board = (p: PlayerId, w: number, ok: (o: GameObject) => boolean = () => true) => { for (const o of g.battlefieldOf(p)) if (ok(o)) count(o, w); };
  const enemy = victims(g, me, ask);
  if (/InActivePlayerHand/.test(logic)) return manaNeed(g, me, false);
  if (/MostProminent(Permanent|InGame)/.test(logic)) { for (const p of g.alivePlayers()) board(p.id, 1); return s; }
  const excess = /Excess/.test(logic) || (!logic && /destroy all|return all/i.test(text));
  if (excess) { for (const p of enemy) board(p, 1); board(me, -1); return s; }
  if (/Human|Attackers|^Protection/.test(logic) || (!logic && /protection from|hexproof from|prevent|reveals/i.test(text))) {
    const creatures = /Creatures|Attackers/.test(logic);
    for (const p of enemy) for (const { o, w } of seenOf(g, p)) count(o, creatures && !(o.zone === 'battlefield' && isCreature(g, o)) ? w * 0.05 : w);
    // what is coming at me or mine right now comes first
    if (!/destroy|damage to each/i.test(text)) {
      for (const it of g.s.stack) {
        if (friendly(g, me, it.controller) || !Object.values(it.targets).flat().some((t) => (t.kind === 'player' ? t.id : g.s.objects[t.id]?.controller) === me)) continue;
        const o = g.s.objects[it.kind === 'spell' ? it.id : (it as { sourceId?: string }).sourceId ?? ''];
        if (o) count(o, 100);
      }
      for (const a of g.s.combat?.attackers ?? []) { const o = g.s.objects[a.id]; if (o && a.defender === me) count(o, worth(g, o)); }
    }
    return s;
  }
  // devotion: coloured mana symbols among my permanents
  if (/devotion/i.test(text)) { for (const o of g.battlefieldOf(me)) for (const [c, n] of Object.entries(pips(chars(g, o).manaCost))) add(s, c, n); return merge([s, 1], [manaNeed(g, me, false), 0.001]); }
  // a land, a mana rock, an Aura on a land: the colour I am short of. (Caged Sun, which adds to every land of a colour, wants the main one.)
  if (/\{T\}[^.]*: Add|enchanted (land|forest)[^.]* adds?/i.test(text) && !/whenever a land's ability|whenever you tap a land/i.test(text)) return manaNeed(g, me, true);
  if (/ComputerControls/.test(logic)) board(me, 1);
  for (const o of deckOf(g, me)) count(o, /ComputerControls/.test(logic) ? 0.01 : o.zone === 'battlefield' ? 2 : 1);
  return s;
}

function landScore(g: G, me: PlayerId, ask: PickAsk, among: Set<string>): Score {
  const lands = (p: PlayerId) => boardTypes(g, p, among, () => 1);
  const enemy = victims(g, me, ask);
  if (/Landwalk|Opp/.test(ask.logic) || /landwalk/i.test(ask.text)) return merge(...enemy.map((p): [Score, number] => [lands(p), 1]));
  if (/phasing/i.test(ask.text)) return merge(...enemy.map((p): [Score, number] => [lands(p), 1]), [lands(me), -1]);
  const land = ask.targets.map((t) => (t.kind === 'object' ? g.s.objects[t.id] : undefined)).find((o) => !!o);
  // somebody else's land: the type that is no use to them, as far as their cards on the table show
  if (land && !friendly(g, me, land.controller)) {
    const s: Score = new Map();
    for (const { o, w } of seenOf(g, land.controller)) for (const [c, n] of Object.entries(pips(chars(g, o).manaCost))) add(s, LANDS[c as Color], -n * w);
    for (const t of chars(g, land).subtypes) add(s, t, -100);
    return s;
  }
  const need = manaNeed(g, me, !/each land you control/i.test(ask.text));
  const s: Score = new Map();
  for (const [t, c] of Object.entries(TYPE_COLOR)) if (among.has(t)) add(s, t, need.get(c) ?? 0);
  return [...s.values()].some((n) => n > 0) && !/nonbasic/i.test(ask.text) ? s : lands(me);
}

/** What an unknown hand is likely to hold. */
const USUAL_HAND: Record<string, number> = { Land: 36, Creature: 28, Instant: 11, Artifact: 9, Sorcery: 8, Enchantment: 7, Planeswalker: 1 };
function cardTypeScore(g: G, me: PlayerId, ask: PickAsk, among: Set<string>): Score {
  const { text } = ask;
  const s: Score = new Map();
  const count = (o: GameObject, w: number) => { for (const t of chars(g, o).types) { const k = t[0].toUpperCase() + t.slice(1); if (among.has(k)) add(s, k, w); } };
  const myLands = g.battlefieldOf(me).filter((o) => chars(g, o).types.includes('land')).length;
  if (among.has('Nonland')) return new Map(/chosen a|guess/i.test(text) ? [] : [['Land', myLands < 4 ? 2 : 0], ['Nonland', 1]]);
  if (/protection/i.test(text) || /Protection/.test(ask.logic)) return new Map([['Creature', 5], ['Instant', 2], ['Sorcery', 1]]);
  if (ask.logic === 'Turnabout') {
    const own = !victims(g, me, ask).some((p) => ask.targets.some((t) => t.id === p));
    for (const p of own ? [me] : victims(g, me, ask)) for (const o of g.battlefieldOf(p)) if (o.tapped === own) count(o, isCreature(g, o) ? 2 : 1);
    return s;
  }
  if (/opponent reveals their hand/i.test(text)) return new Map(Object.entries(USUAL_HAND));
  if (/from your graveyard/i.test(text)) { for (const id of g.s.lists[me].graveyard) count(g.s.objects[id], 1); return s; }
  if (/each player sacrifices/i.test(text)) { for (const p of foes(g, me)) for (const o of g.battlefieldOf(p)) count(o, 1); for (const o of g.battlefieldOf(me)) count(o, -1.5); return s; }
  if (/can't (be )?cast|cost \{\d+\} more/i.test(text)) { for (const p of foes(g, me)) for (const { o, w } of seenOf(g, p)) count(o, w); for (const o of deckOf(g, me)) count(o, -0.1); return s; }
  const library = /library/i.test(text);
  for (const o of deckOf(g, me)) {
    if (library && o.zone !== 'library' && !o.faceDown) continue;
    const land = chars(g, o).types.includes('land');
    // lands don't get cheaper, and later in the game they are the last thing to dig for
    count(o, !land ? 1 : library ? (myLands < 4 ? 1 : 0.5) : 0);
  }
  return s;
}

/** Effects that are a present to the player who was picked. */
const GIFT = /^(Draw|Token|CopyPermanent|GainLife|Mana|ManaReflected|PutCounter|GainControl|Untap|MakeCard|ChangeZone)$/;
function playerPick(g: G, pol: Politics, me: PlayerId, d: OptionDecision, ask: PickAsk | undefined): string {
  const ids = d.options.filter((o) => !o.disabled && isPlayer(g, o.id)).map((o) => o.id as PlayerId);
  const prefs = targetPreference(g, pol, me);
  const like = (p: PlayerId) => prefs.get(p) ?? (p === me ? -2 : -1); // a teammate is no target either
  const most = (f: (p: PlayerId) => number) => ids.reduce((a, b) => (f(b) > f(a) ? b : a));
  const enemies = ids.filter((p) => !friendly(g, me, p));
  const logic = ask?.logic ?? '';
  if (logic === 'MostCardsInHand') return most((p) => (p === me ? -1 : g.s.lists[p].hand.length + like(p) / 10));
  if (logic === 'LeastCreatures') return most((p) => (friendly(g, me, p) ? -1000 : -g.battlefieldOf(p).filter((o) => isCreature(g, o)).length + like(p) / 10));
  if (logic === 'Random') return enemies.length ? enemies[Math.floor(hash01(`${g.s.gameId}:${g.s.turn}:${d.sourceId}`) * enemies.length)] : ids[0];
  const gift = logic === 'Pump' || logic === 'BestAllyBoardPosition' || (logic !== 'Curse' && (GIFT.test(ask?.next ?? '') || /copy it|to draw|treasure|to create/i.test(d.prompt)));
  // a present goes to me, else to whoever worries me least
  return gift ? most((p) => -like(p)) : most(like);
}
const isPlayer = (g: G, id: string) => g.s.players.some((p) => p.id === id);

/** The mana a label such as "{G}{W}" stands for, by how much I need it. */
const manaLabel = (label: string, need: Score) => [...label.matchAll(/\{(\w)\}/g)].reduce((n, m) => n + (need.get(m[1]) ?? 0), 0);

/** The bot's answer to a "choose a ..." question, or null for questions that have nothing to do with these. */
export function pickOption(g: G, pol: Politics, me: PlayerId, d: OptionDecision, aux: unknown): string[] | null {
  const ok = d.options.filter((o) => !o.disabled);
  if (ok.length < 2) return null;
  const ask = isPickAsk(aux) ? aux : undefined;
  if (d.max === 1 && ok.every((o) => isPlayer(g, o.id) || o.id === '__none')) return [playerPick(g, pol, me, d, ask)];
  const among = new Set(ok.map((o) => o.id));
  let score: Score | undefined;
  if (ask) {
    switch (ask.pick) {
      case 'creatureType': score = creatureTypes(g, me, ask, among); break;
      case 'landType': score = landScore(g, me, ask, among); break;
      case 'cardType': { const s = cardTypeScore(g, me, ask, new Set([...among].map(title))); score = new Map([...among].map((id) => [id, s.get(title(id)) ?? 0])); break; }
      case 'planeswalkerType': case 'otherType': score = deckTypes(g, me, among); break;
      case 'color': {
        const s = colorScore(g, me, ask);
        if (/ButGreen/.test(ask.logic) && [...s].some(([c, n]) => c !== 'G' && n > 0)) s.delete('G');
        score = new Map(ok.map((o) => [o.id, s.get(COLOR_OF[o.id] ?? o.id) ?? 0]));
        break;
      }
      case 'tapUntap': {
        const mine = ask.targets.length > 0 && ask.targets.every((t) => friendly(g, me, (t.kind === 'player' ? t.id : g.s.objects[t.id]?.controller) as PlayerId));
        return [mine && among.has('untap') ? 'untap' : ok[0].id];
      }
      case 'player': return null;
    }
  } else if (/choose the color of mana$|choose the mana to add$|^Choose mana from /.test(d.prompt)) {
    const need = manaNeed(g, me, false);
    score = new Map(ok.map((o) => [o.id, need.get(o.id as ManaSymbol) ?? manaLabel(o.label, need)]));
  }
  if (!score) return null;
  // nothing to go by: any answer, not always the first one in the alphabet
  if (!ok.some((o) => score.get(o.id))) return pickAny(g, me, d, ok.map((o) => o.id));
  const ranked = [...ok].sort((a, b) => (score.get(b.id) ?? 0) - (score.get(a.id) ?? 0));
  const n = Math.max(d.min, Math.min(d.max, d.max === 2 ? ranked.filter((o) => (score.get(o.id) ?? 0) > 0).length : 1));
  return ranked.slice(0, n).map((o) => o.id);
}
const title = (s: string) => s[0].toUpperCase() + s.slice(1);
function pickAny(g: G, me: PlayerId, d: OptionDecision, ids: string[]): string[] {
  const from = Math.floor(hash01(`${g.s.gameId}:${me}:${g.s.turn}:${d.prompt}`) * ids.length);
  return Array.from({ length: Math.max(1, d.min) }, (_, i) => ids[(from + i) % ids.length]);
}
