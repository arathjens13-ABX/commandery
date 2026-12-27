// What the words on this site mean, in one place: the hover explainers (components/Explain.tsx), the word list in the table menu and the
// Formats page all read this. Keep a text to two or three short sentences; numbers come from FORMATS so they cannot go out of date.
import { FORMATS, GAME_VARIANTS, PROVISIONAL_GAMES, RANKS, type FormatId, type GameVariant } from '@commandery/shared';
import { COUNTERS, KEYWORDS, counterText, knownKeyword } from './effectWords';

export interface Term {
  title: string;
  text: string;
  /** Short facts, one per line. A pair is a name with what it means. */
  points?: (string | [name: string, text: string])[];
  /** The part of the Formats page that says more. */
  more?: string;
}

const players = (f: FormatId) => (FORMATS[f].minPlayers === FORMATS[f].maxPlayers ? `${FORMATS[f].maxPlayers} players` : `${FORMATS[f].minPlayers} to ${FORMATS[f].maxPlayers} players`);
const facts = (f: FormatId) => `${players(f)}, ${FORMATS[f].deckSize}-card decks, ${FORMATS[f].startingLife} life`;

/** One line per format, for comparing them. */
const FORMAT_LINES: Record<FormatId, string> = {
  commander: 'The big free-for-all. A legendary creature leads your deck.',
  'duel-commander': 'Commander one on one: faster, with a stricter banlist.',
  brawl: 'One on one with a commander and only cards that are on MTG Arena.',
  oathbreaker: 'Smaller decks, led by a planeswalker with a signature spell.',
};

export const BRACKET_INFO: { n: number; name: string; blurb: string; rules: string[] }[] = [
  {
    n: 1,
    name: 'Exhibition',
    blurb: 'Theme first. Win-conditions and power are secondary; games are slow and goofy on purpose.',
    rules: ['No Game Changers', 'No mass land denial', 'No extra-turn cards or only incidental ones', 'No two-card infinite combos', 'Tutors are rare'],
  },
  {
    n: 2,
    name: 'Core',
    blurb: 'The level of a typical modern preconstructed deck: straightforward, with a few upgrades.',
    rules: ['No Game Changers', 'No mass land denial', 'No chained extra turns (a couple of single extra turns are fine)', 'No two-card infinite combos', 'Few tutors'],
  },
  {
    n: 3,
    name: 'Upgraded',
    blurb: 'Powered beyond a precon: refined mana, good synergy, strong interaction, but not fully optimized.',
    rules: ['Up to three Game Changers', 'No mass land denial', 'No chained extra turns', 'Two-card combos are allowed, but only late in the game'],
  },
  {
    n: 4,
    name: 'Optimized',
    blurb: 'High power. Anything goes beyond the banned list: fast mana, tutors, early combos, mass land denial.',
    rules: ['No restrictions beyond the banlist', 'Four or more Game Changers, mass land denial, chained extra turns and early combos all push a deck here'],
  },
  {
    n: 5,
    name: 'cEDH',
    blurb: 'Competitive Commander, built to win the table as fast and reliably as possible with a metagame in mind.',
    rules: ['Same card pool as Bracket 4, but played to win with tight, tuned lists', 'Never auto-estimated: you declare Bracket 5 yourself'],
  },
];

const TERMS = {
  // ---- formats ----
  formats: {
    title: 'The formats',
    text: 'Each has its own rules, banlist and decks. New here? Start with Commander.',
    points: (Object.keys(FORMATS) as FormatId[]).filter((f) => FORMATS[f].enabled).map((f): [string, string] => [FORMATS[f].name, `${FORMAT_LINES[f]} ${facts(f)}.`]),
    more: '/formats',
  },
  commander: {
    title: 'Commander',
    text: 'A free-for-all. A legendary creature, your commander, leads your deck and can be cast again and again. Besides basic lands you play one copy of each card.',
    points: [facts('commander'), `${FORMATS.commander.commanderDamageLethal} combat damage from one commander knocks a player out`],
    more: '/formats',
  },
  'duel-commander': {
    title: 'Duel Commander',
    text: 'Commander for two, built for fair one-on-one games. It is faster and has a stricter banlist of its own.',
    points: [facts('duel-commander'), 'No commander damage and no free mulligan', 'With two commanders, only the first one you cast can be cast from the command zone'],
    more: '/formats#duel-commander',
  },
  brawl: {
    title: 'Brawl',
    text: 'One on one with a commander, using only cards that are on MTG Arena. A legendary planeswalker can lead your deck too.',
    points: [facts('brawl'), 'No commander damage'],
    more: '/formats#brawl',
  },
  oathbreaker: {
    title: 'Oathbreaker',
    text: 'Any planeswalker leads your deck, together with a signature spell: an instant or sorcery you can cast from the command zone while that planeswalker is on your battlefield.',
    points: [facts('oathbreaker'), 'No commander damage'],
    more: '/formats#oathbreaker',
  },
  // ---- lobby ----
  brackets: {
    title: 'Brackets',
    text: 'A rough power level for Commander decks, so everyone at the table expects the same kind of game. The site estimates yours from your card list.',
    points: BRACKET_INFO.map((b): [string, string] => [`${b.n} ${b.name}`, ['theme over power', 'like a ready-made deck', 'stronger than a ready-made deck', 'anything that is not banned', 'competitive, built to win'][b.n - 1]!]),
    more: '/formats#brackets',
  },
  'bracket-any': { title: 'Any bracket', text: 'Decks of every power level are welcome, so they can be uneven.', more: '/formats#brackets' },
  gameChanger: { title: 'Game Changer', text: 'A card on the official list of cards that can swing a whole game, such as fast mana and strong tutors. Up to three keep a deck in bracket 3; four or more make it bracket 4.', more: '/formats#game-changers' },
  pod: { title: 'Pod', text: 'A group of players at one table. Find a pod matches you with real players and starts the game once enough of them are waiting.' },
  rated: { title: 'Rated game', text: 'Winning raises your rating on the ladder and losing lowers it. Only games between people with an account, at a table anyone can join, can be rated.', more: '/formats#rated-games' },
  casual: { title: 'Casual game', text: 'Just for fun: your rating does not change. Games with bots, private tables, random battles and variants are always casual.', more: '/formats#rated-games' },
  random: { title: 'Random decks', text: 'Everyone gets a random ready-made deck when the game starts, and nobody knows which until then. No deck needed, and always casual.' },
  variants: { title: 'Variants', text: 'Extra rules on top of Commander, for a change. Variant games are always casual.' },
  standard: { title: 'Standard', text: 'The normal Commander rules, with nothing added.' },
  planechase: { title: 'Planechase', text: 'A shared plane card sits in the middle and changes the rules for everyone. On your turn you can roll the planar die, the first time for free: it may set off the plane\'s chaos effect or move everyone to a new plane.' },
  archenemy: { title: 'Archenemy', text: 'One player against all the others. The archenemy starts with 60 life, goes first and turns up a powerful scheme card each turn. The others win together.' },
  botLevels: { title: 'Bot difficulty', text: 'How well the practice bots play. No level ever sees your hand.', points: [['Easy', 'one spell a turn at most, and it misses attacks and blocks'], ['Normal', 'sensible, without planning far ahead'], ['Hard', 'plans its mana and picks its fights']] },
  inviteOnly: { title: 'Invite only', text: 'This table is not in the list of open tables. Only people with its invite link can join.' },
  // ---- ladder and tiers ----
  rating: { title: 'Rating', text: 'A number for how well you do in rated games. Everyone starts at 1000. Beating stronger players earns more, and two-player games and pods are counted apart.', more: '/formats#rated-games' },
  provisional: { title: 'Provisional', text: `Fewer than ${PROVISIONAL_GAMES} rated games so far, so this rating can still be far off. There is no rank until then.`, more: '/formats#rated-games' },
  ranks: { title: 'Ranks', text: `After ${PROVISIONAL_GAMES} rated games your rating gives you a rank. It moves up and down with your rating.`, points: RANKS.map((r, i): [string, string] => [r.name, i === 0 ? `below ${RANKS[1]!.from}` : i === RANKS.length - 1 ? `${r.from} and up` : `${r.from} to ${RANKS[i + 1]!.from - 1}`]), more: '/formats#ranks' },
  seasons: { title: 'Seasons', text: 'The ladder starts over every three months, and every rating moves halfway back to 1000. Play one rated game in the new season to be on the ladder again.', more: '/formats#ranks' },
  tiers: { title: 'Tiers', text: 'How well decks led by this card do here, from S (best) to D. It weighs the win rate and how often it is played, and needs at least 10 games.' },
  usage: { title: 'Usage', text: 'Out of all decks played, the share that this makes up.' },
  expected: { title: 'Versus expected', text: 'How far the win rate is above or below plain chance. In a four-player game everybody is expected to win 25% of the time, so winning 30% shows as +5.' },
  // ---- in a game ----
  colorIdentity: { title: 'Color identity', text: 'Every color in a card\'s mana cost and rules text. A deck may only have cards within the color identity of the card that leads it.' },
  commandZone: { title: 'Command zone', text: 'Where your commander starts. You can cast it from there, and when it would go to your graveyard, exile, hand or library you may put it back there instead.' },
  commanderTax: { title: 'Commander tax', text: 'Each time you cast your commander from the command zone, the next time costs 2 more mana.' },
  signatureSpell: { title: 'Signature spell', text: 'In Oathbreaker: an instant or sorcery you can cast from the command zone only while your Oathbreaker is on the battlefield under your control. Afterwards it goes back there and costs 2 more mana next time.' },
  commanderDamage: { title: 'Commander damage', text: 'In Commander, a player who has taken 21 combat damage from the same commander loses, whatever their life total. Each commander is counted apart.' },
  priority: { title: 'Priority', text: 'Your chance to act: play a card, use an ability, or pass. When everyone passes in a row, the top of the stack resolves, or the game moves to the next step.' },
  stack: { title: 'The stack', text: 'Spells and abilities wait on the stack before they happen, so players can respond. The last one added resolves first.' },
  autoPass: { title: 'Auto-pass', text: 'When you have nothing you could play or use, the game passes for you and moves on. You are still asked when you can respond.' },
  autoPay: { title: 'Auto-pay', text: 'The game picks which lands to tap for a cost. Tap them yourself when you want to save a color for later.' },
  stops: { title: 'Stops', text: 'The steps where the game waits for you even though nothing is on the stack. Tick one to get a chance to act there each turn, if you have something to play.' },
  mulligan: { title: 'Mulligan', text: 'Do not like your opening hand? Shuffle it back and draw seven new cards. For each mulligan that is not free you then put one card on the bottom of your library.' },
  monarch: { title: 'Monarch', text: 'The monarch draws an extra card at the end of their turn. Deal combat damage to the monarch with a creature and you take the crown.' },
  initiative: { title: 'Initiative', text: 'Whoever has it goes one room deeper into the Undercity dungeon when they take it and at the start of each of their turns. Deal combat damage to them with a creature to take it.' },
  cityBlessing: { title: "City's blessing", text: 'You get it when you control ten permanents and have a card with ascend, and you keep it for the rest of the game. Cards that mention it get better.' },
  ring: {
    title: 'The Ring',
    text: 'Each time the Ring tempts you, you choose one of your creatures as your Ring-bearer, and the Ring gains its next ability, up to four:',
    points: ['It is legendary, and creatures with greater power cannot block it', 'When it attacks, draw a card, then discard a card', 'When a creature blocks it, that creature is sacrificed at the end of combat', 'When it deals combat damage to a player, each opponent loses 3 life'],
  },
  speed: { title: 'Speed', text: 'Starts at 1 when you have a card with "Start your engines!". Once in each of your turns it goes up by 1 when an opponent loses life. At 4, max speed, your cards\' max speed abilities work.' },
  dungeon: { title: 'Dungeons completed', text: 'Dungeons this player has gone through to the last room. Some cards get better once you have completed one.' },
  day: { title: 'Day', text: 'It becomes night when a player casts no spells in their own turn. Werewolves and other cards with daybound turn over then.' },
  night: { title: 'Night', text: 'It becomes day again when a player casts two or more spells in their own turn. Until then, cards with nightbound show their night side.' },
  threshold: { title: 'Threshold', text: 'This player has seven or more cards in their graveyard. Cards with threshold are stronger now.' },
  delirium: { title: 'Delirium', text: 'This player has four or more kinds of card in their graveyard, such as a land, a creature, an instant and an artifact. Cards with delirium are stronger now.' },
  emblem: { title: 'Emblem', text: 'An effect that stays for the rest of the game, usually from a planeswalker. Nothing can remove it.' },
  inEffect: { title: 'In effect', text: 'Everything that is changing the game right now: effects that last, things about to happen, and what the cards in play do to the table.' },
  sick: { title: 'Summoning sick', text: 'It is new here: it cannot attack or use abilities that tap it until its controller starts a turn with it. It can block. Haste ignores this.' },
  suspected: { title: 'Suspected', text: 'It has menace, so it takes two or more creatures to block it, and it cannot block.' },
  prepared: { title: 'Prepared', text: 'Its controller may cast a copy of the spell printed on it, for that spell\'s cost and at the usual time for such a spell. Then it is no longer prepared.' },
  goaded: { title: 'Goaded', text: 'It must attack each turn if it can, and it must attack someone other than the player who goaded it if it can.' },
  // ---- the steps of a turn ----
  'step-untap': { title: 'Untap', text: 'Your tapped cards turn upright again. Nobody can act here.' },
  'step-upkeep': { title: 'Upkeep', text: 'The start of the turn, after untapping. "At the beginning of your upkeep" effects happen now.' },
  'step-draw': { title: 'Draw step', text: 'The player whose turn it is draws a card.' },
  'step-main1': { title: 'First main phase', text: 'Play a land and cast anything you like before combat: creatures, sorceries and the rest.' },
  'step-beginCombat': { title: 'Beginning of combat', text: 'The last moment to act before attackers are chosen, for example to tap a creature so it cannot attack.' },
  'step-declareAttackers': { title: 'Declare attackers', text: 'The player whose turn it is picks which creatures attack, and whom. Then everyone can respond.' },
  'step-declareBlockers': { title: 'Declare blockers', text: 'Players under attack choose which of their creatures block. Then everyone can respond.' },
  'step-firstStrikeDamage': { title: 'First-strike damage', text: 'Creatures with first strike or double strike deal their damage before the others.' },
  'step-combatDamage': { title: 'Combat damage', text: 'Attackers and blockers deal damage to each other. Attackers that were not blocked hit the player they attack.' },
  'step-endCombat': { title: 'End of combat', text: 'Combat is over. "At end of combat" effects happen now.' },
  'step-main2': { title: 'Second main phase', text: 'Another chance to play a land, if you have not yet, and cast spells after combat.' },
  'step-end': { title: 'End step', text: 'The last moment to act this turn. "At the beginning of the end step" effects happen now.' },
  'step-cleanup': { title: 'Cleanup', text: 'The player whose turn it is discards down to seven cards, damage wears off and "until end of turn" effects end.' },
} satisfies Record<string, Term>;

type Fixed = keyof typeof TERMS;
export type TermId = Fixed | `bracket-${1 | 2 | 3 | 4 | 5}` | `counter-${string}` | `keyword-${string}`;

export function term(id: string): Term | undefined {
  const b = BRACKET_INFO.find((x) => id === `bracket-${x.n}`);
  if (b) return { title: `Bracket ${b.n}: ${b.name}`, text: b.blurb, more: '/formats#brackets' };
  if (id.startsWith('counter-')) return counterText(id.slice(8));
  if (id.startsWith('keyword-')) return Object.hasOwn(KEYWORDS, id.slice(8)) ? KEYWORDS[id.slice(8)] : undefined;
  return Object.hasOwn(TERMS, id) ? TERMS[id as Fixed] : undefined;
}

export const bracketTerm = (b: number | null): TermId => (b === null ? 'bracket-any' : (`bracket-${b}` as TermId));
export const variantTerm = (v: GameVariant | null): TermId => v ?? 'standard';
export const stepTerm = (step: string): TermId => `step-${step}` as TermId;
/** Any counter, on a player or a card, by its key in the game ("RAD", "P1P1", "loyalty"). */
export const counterTerm = (key: string): TermId => `counter-${key}`;
/** A keyword of a card ("Ward:2"), when there is a text for it. */
export const keywordTerm = (line: string): TermId | undefined => {
  if (/^Ring-bearer\b/.test(line)) return 'ring';
  const k = knownKeyword(line);
  return k ? `keyword-${k}` : undefined;
};
/** Under a step that is in the player's stops. */
export const STOP_NOTE = 'The game stops here for you when you have something to play.';

/** The words of a game, for the list in the table menu and on the Formats page. */
export const GAME_WORDS: { title: string; ids: TermId[] }[] = [
  { title: 'Playing', ids: ['priority', 'stack', 'mulligan', 'autoPass', 'stops', 'autoPay'] },
  { title: 'Commanders', ids: ['commandZone', 'commanderTax', 'commanderDamage', 'signatureSpell', 'colorIdentity'] },
  { title: 'The steps of a turn', ids: (['untap', 'upkeep', 'draw', 'main1', 'beginCombat', 'declareAttackers', 'declareBlockers', 'firstStrikeDamage', 'combatDamage', 'endCombat', 'main2', 'end', 'cleanup'] as const).map(stepTerm) },
  { title: 'On a player', ids: [...['poison', 'rad', 'energy', 'experience', 'ticket'].map(counterTerm), 'monarch', 'initiative', 'dungeon', 'cityBlessing', 'ring', 'speed', 'emblem', 'threshold', 'delirium'] },
  { title: 'On a card', ids: ['sick', 'goaded', 'suspected', 'prepared', ...['P1P1', 'M1M1', ...Object.keys(COUNTERS).filter((k) => !['poison', 'rad', 'energy', 'experience', 'ticket'].includes(k))].map(counterTerm)] },
  { title: 'Keywords', ids: Object.keys(KEYWORDS).map((k): TermId => `keyword-${k}`) },
  { title: 'The whole table', ids: ['inEffect', 'day', 'night', ...GAME_VARIANTS] },
];

/** Checked by the tests: every id that can be asked for has a text. */
export const ALL_TERMS: string[] = [...Object.keys(TERMS), ...BRACKET_INFO.map((b) => `bracket-${b.n}`), ...Object.keys(COUNTERS).map(counterTerm), ...Object.keys(KEYWORDS).map((k) => `keyword-${k}`)];
