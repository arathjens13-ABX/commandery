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
