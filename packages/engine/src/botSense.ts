// What every practice bot can read off the table about a creature: size, keywords, and who wins a fight.
import type { ObjectId, PlayerId } from '@commandery/shared';
import { chars, hasKeyword } from './characteristics.js';
import type { G } from './core.js';
import type { GameObject } from './state.js';

export const pw = (g: G, o: GameObject) => Math.max(0, chars(g, o).power ?? 0);
export const tough = (g: G, o: GameObject) => Math.max(0, (chars(g, o).toughness ?? 0) - o.damage);
export const kw = (g: G, o: GameObject, k: string) => hasKeyword(chars(g, o), k);
export const isCreature = (g: G, o: GameObject) => chars(g, o).types.includes('creature');
/** Combat damage `o` deals in one combat. */
export const dmgOf = (g: G, o: GameObject) => pw(g, o) * (kw(g, o, 'Double Strike') ? 2 : 1);
/** Would `a` (dealing damage first if it has first strike) kill `b` in a fight between them? */
export function kills(g: G, a: GameObject, b: GameObject): boolean {
  return pw(g, a) > 0 && (pw(g, a) >= tough(g, b) || kw(g, a, 'Deathtouch')) && !kw(g, b, 'Indestructible');
}
/** Does `a` survive being blocked by / blocking `b`? */
export function survives(g: G, a: GameObject, b: GameObject): boolean {
  const aFirst = (kw(g, a, 'First Strike') || kw(g, a, 'Double Strike')) && !kw(g, b, 'First Strike') && !kw(g, b, 'Double Strike');
  if (aFirst && kills(g, a, b)) return true;
  return !kills(g, b, a);
}
export const lifeOf = (g: G, p: PlayerId): number => g.player(p).life;
export const cmcOf = (g: G, id: ObjectId): number => { const o = g.s.objects[id]; return o ? chars(g, o).cmc : 0; };

const isLandCard = (g: G, o: GameObject) => chars(g, o).types.includes('land');
/** Boros Garrison and friends: a land that sends one of my lands back to my hand when it enters. */
export const isBounceLand = (g: G, o: GameObject) => isLandCard(g, o) && /enters(?: the battlefield)?, return a land you control/i.test(chars(g, o).text ?? '');
/**
 * Would playing this land now get me nothing? A land that returns or costs another land when it enters gives itself up when I
 * have no other to offer: Dimir Aqueduct alone on the table comes straight back to hand, turn after turn. Two bounce lands
 * returning each other are the same trap, so another bounce land does not count as something to return.
 */
export function wastedLand(g: G, me: PlayerId, o: GameObject): boolean {
  const text = chars(g, o).text ?? '';
  const mine = g.battlefieldOf(me);
  const lands = mine.filter((x) => x.id !== o.id && isLandCard(g, x));
  if (isBounceLand(g, o)) return !lands.some((x) => !isBounceLand(g, x));
  // Karoo, the Lairs, Kjeldoran Outpost, Lotus Vale: "... an untapped Plains", "a non-Lair land", "two untapped lands"
  const price = /sacrifice it unless you return (an?) (untapped )?([\w-]+)(?: land)? you control/i.exec(text)
    ?? /would enter(?: the battlefield)?, sacrifice (an?|two) (untapped )?([\w-]+) instead/i.exec(text)
    ?? /enters(?: the battlefield)?, sacrifice (an?|two) (untapped )?(lands?)\b/i.exec(text);
  if (price) {
    const kind = price[3].toLowerCase();
    const fits = (x: GameObject) => {
      if (price[2] && x.tapped) return false;
      const subs = chars(g, x).subtypes.map((s) => s.toLowerCase());
      return /^lands?$/.test(kind) || (kind.startsWith('non-') ? !subs.includes(kind.slice(4)) : subs.includes(kind));
    };
    return lands.filter(fits).length < (price[1].toLowerCase() === 'two' ? 2 : 1);
  }
  // Rupture Spire, Command Bridge: a mana, or something untapped to tap
  const pay = /sacrifice it unless you (?:pay \{(\d+)\}|tap an untapped)/i.exec(text);
  if (pay) return mine.filter((x) => x.id !== o.id && !x.tapped && (isLandCard(g, x) || chars(g, x).types.includes('artifact'))).length < Number(pay[1] ?? 1);
  return false;
}
/** Lands in an opening hand that get a game going: none when every one of them needs another land in play first. */
export function openingLands(g: G, me: PlayerId, hand: ObjectId[]): number {
  const lands = hand.map((id) => g.s.objects[id]).filter((o): o is GameObject => !!o && isLandCard(g, o));
  return lands.some((o) => !wastedLand(g, me, o)) ? lands.length : 0;
}
/** After a mulligan: which `n` cards go to the bottom. Keeps up to four lands that work, then the cheapest spells. */
export function mulliganBottom(g: G, me: PlayerId, hand: ObjectId[], n: number): ObjectId[] {
  const land = (id: ObjectId) => { const o = g.s.objects[id]; return !!o && isLandCard(g, o); };
  const lands = hand.filter(land).sort((a, b) => Number(wastedLand(g, me, g.s.objects[a])) - Number(wastedLand(g, me, g.s.objects[b])));
  const spells = hand.filter((id) => !land(id)).sort((a, b) => cmcOf(g, a) - cmcOf(g, b));
  return [...lands.slice(0, 4), ...spells, ...lands.slice(4)].slice(hand.length - n);
}

/** Could this creature attack if combat started now? */
export function canAttackNow(g: G, me: PlayerId, o: GameObject): boolean {
  return o.zone === 'battlefield' && o.controller === me && isCreature(g, o) && !o.tapped && pw(g, o) > 0 && !kw(g, o, 'Defender')
    && (o.ctrlTs <= (g.s.turnStartTs[me] ?? 0) || kw(g, o, 'Haste'));
}

/** Is this nonland card a good next draw, or better in the graveyard to dig for something else? */
export function worthDrawing(g: G, me: PlayerId, o: GameObject): boolean {
  const c = chars(g, o);
  const land = (x: GameObject | undefined) => !!x && chars(g, x).types.includes('land');
  const lands = g.battlefieldOf(me).filter(land).length + g.s.lists[me].hand.filter((id) => land(g.obj(id))).length;
  if (lands < 4 || c.cmc > lands + 1) return false; // needs lands more
  const mana = c.abilities.some((a) => a.kind === 'AB' && a.api === 'Mana');
  return !(mana && !c.types.includes('creature') && lands >= 7);
}
