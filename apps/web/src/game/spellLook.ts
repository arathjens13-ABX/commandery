// What a spell or ability looks like on the table: one "look" (fire, shadow, exile light ...) read from what its text
// does, and a colour from the card's colours. Used for the lines to its targets while it waits on the stack, and for
// what flies from the stack to those targets when it resolves.
import type { Color, GameView, StackItemView } from '@commandery/shared';

export type LookKind = 'fire' | 'shadow' | 'exile' | 'bounce' | 'counter' | 'pump' | 'shrink' | 'tap' | 'steal' | 'life' | 'arcane';

export interface Look {
  kind: LookKind;
  /** CSS colour for lines, trails and sparks. */
  color: string;
  /** A short word for what happens to a target ("Destroy", "Exile", "3 damage"); '' when there is nothing clear to say. */
  verb: string;
}

export const MANA_COLOR: Record<Color, string> = { W: '#ffe7a3', U: '#5cb8ff', B: '#b98cff', R: '#ff6b3d', G: '#6ddc72' };
const GOLD = '#f2c14e';
const GREY = '#c9d2de';

/** The card's colour for effects: its one colour, gold for several, steel grey for none. */
export function lookColor(colors: readonly Color[] | undefined): string {
  if (!colors || colors.length === 0) return GREY;
  if (colors.length > 1) return GOLD;
  return MANA_COLOR[colors[0]!];
}

const has = (t: string, re: RegExp) => re.test(t);

/** Read what a piece of rules text does to its target(s). The first match wins, in order of how drastic it is. */
export function lookKind(text: string): { kind: LookKind; verb: string } {
  const t = text.toLowerCase();
  const dmg = /deals? (\d+|x) damage/.exec(t);
  if (has(t, /counter target/)) return { kind: 'counter', verb: 'Counter' };
  if (has(t, /\bexile (target|up to|each|all|another)/)) return { kind: 'exile', verb: 'Exile' };
  if (has(t, /\bdestroy (target|up to|each|all|another)/)) return { kind: 'shadow', verb: 'Destroy' };
  if (has(t, /(target|each) (player|opponent)s? sacrifices?/)) return { kind: 'shadow', verb: 'Sacrifice' };
  if (dmg) return { kind: 'fire', verb: `${dmg[1]!.toUpperCase()} damage` };
  if (has(t, /deals? damage/)) return { kind: 'fire', verb: 'Damage' };
  if (has(t, /return (target|up to|each|all)[^.]*to (its|their) owners?'s? hands?/)) return { kind: 'bounce', verb: 'To hand' };
  if (has(t, /put (target|up to)[^.]*on (top|the bottom) of (its|their) owners?'s? library/)) return { kind: 'bounce', verb: 'To library' };
  if (has(t, /gain control of/)) return { kind: 'steal', verb: 'Steal' };
  if (has(t, /gets? -\d+\/-\d+|gets? -x\/-x|-1\/-1 counters?/)) return { kind: 'shrink', verb: 'Shrink' };
  if (has(t, /gets? \+\d+\/\+\d+|gets? \+x\/\+x|\+1\/\+1 counters?|gains? (flying|trample|indestructible|hexproof|lifelink|deathtouch|first strike|double strike|haste|vigilance|menace)/)) return { kind: 'pump', verb: 'Boost' };
  if (has(t, /\btap (target|up to)|doesn't untap/)) return { kind: 'tap', verb: 'Tap' };
  if (has(t, /gains? \d+ life|gain life equal|gains? x life/)) return { kind: 'life', verb: 'Gain life' };
  if (has(t, /loses? \d+ life|loses? x life/)) return { kind: 'shadow', verb: 'Lose life' };
  return { kind: 'arcane', verb: '' };
}

/** The look of a stack item: from its own text, coloured like the card (or the permanent whose ability it is). */
export function lookOf(view: GameView, it: StackItemView): Look {
  const src = it.sourceId ? view.objects[it.sourceId] : undefined;
  const { kind, verb } = lookKind(it.text);
  return { kind, verb, color: kind === 'counter' && !src?.colors?.length ? MANA_COLOR.U : lookColor(src?.colors) };
}
