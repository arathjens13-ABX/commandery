// What can sit on a player or a card during a game, in plain words: counters and keywords. Read through lib/glossary.ts.
// Checked against how the engine plays them (radiation.ts, daynight.ts, speed.ts, ops.ts, turn.ts).
import { counterName } from '../game/readability';
import type { Term } from './glossary';

/** By the counter's name in lower case, as counterName() spells it. */
export const COUNTERS: Record<string, Term> = {
  poison: { title: 'Poison', text: 'A player with 10 poison counters loses the game.' },
  rad: { title: 'Rad counters', text: 'At the start of your first main phase you put that many cards from the top of your library into your graveyard. For each one that is not a land, you lose 1 life and one rad counter.' },
  energy: { title: 'Energy', text: 'A supply you save up and spend on cards that ask for energy. What you do not spend stays with you from turn to turn.' },
  experience: { title: 'Experience counters', text: 'They stay with you for the whole game, even when your commander leaves. Cards that mention them get stronger the more you have.' },
  ticket: { title: 'Tickets', text: 'You save these up and spend them on cards that ask for tickets.' },
  stun: { title: 'Stun counter', text: 'If this would untap, one stun counter comes off instead and it stays tapped.' },
  shield: { title: 'Shield counter', text: 'The next time this would be dealt damage or destroyed by an effect, a shield counter comes off instead.' },
  finality: { title: 'Finality counter', text: 'If this would go from the battlefield to the graveyard, it is exiled instead, so it does not come back easily.' },
  loyalty: { title: 'Loyalty', text: 'A planeswalker\'s life. Its abilities add or remove loyalty, one ability a turn, and damage removes it too. At 0 it goes to the graveyard.' },
  defense: { title: 'Defense', text: 'A battle\'s life. Damage removes it, and when the last counter is gone the battle is defeated.' },
  lore: { title: 'Lore counter', text: 'Marks the chapter a Saga is on. It gets one more each turn, and that chapter\'s effect happens. After the last chapter the Saga is sacrificed.' },
  time: { title: 'Time counter', text: 'A countdown. On most cards one comes off at the start of its owner\'s turn, and something happens when the last one is gone. The card says what.' },
  charge: { title: 'Charge counter', text: 'Does nothing by itself. The card stores these and says what they are for.' },
  oil: { title: 'Oil counter', text: 'Does nothing by itself. This card, or others that mention oil, use them.' },
  age: { title: 'Age counter', text: 'Usually one more is added each turn, and keeping the card costs more for each of them.' },
  bounty: { title: 'Bounty counter', text: 'Marks a target. A card that mentions bounties pays off when this one dies or is hit; that card says how.' },
};

/** What a permanent with the keyword does. The order is that of the word list. */
export const KEYWORDS: Record<string, Term> = {
  flying: { title: 'Flying', text: 'Only creatures with flying or reach can block it.' },
  reach: { title: 'Reach', text: 'It can block creatures with flying.' },
  'first strike': { title: 'First strike', text: 'It deals its combat damage before creatures without first strike do.' },
  'double strike': { title: 'Double strike', text: 'It deals combat damage twice: first with the first strikers, then again with everyone else.' },
  deathtouch: { title: 'Deathtouch', text: 'Any amount of damage it deals to a creature is enough to destroy it.' },
  trample: { title: 'Trample', text: 'When blocked, damage beyond what kills its blockers still hits the player or planeswalker it attacks.' },
  lifelink: { title: 'Lifelink', text: 'Damage it deals also gains its controller that much life.' },
  vigilance: { title: 'Vigilance', text: 'Attacking does not tap it, so it can still block afterwards.' },
  menace: { title: 'Menace', text: 'It can only be blocked by two or more creatures.' },
  haste: { title: 'Haste', text: 'It can attack and use its tap abilities right away, on the turn it arrives.' },
  hexproof: { title: 'Hexproof', text: 'Opponents cannot target it with spells or abilities. Effects that do not target still work. "Hexproof from" something only stops that.' },
  shroud: { title: 'Shroud', text: 'Nobody can target it with spells or abilities, not even its controller.' },
  ward: { title: 'Ward', text: 'When an opponent targets it, their spell or ability is countered unless they pay the ward cost.' },
  indestructible: { title: 'Indestructible', text: 'Damage and "destroy" effects do not destroy it. It can still be exiled, sacrificed or shrunk to 0 toughness.' },
  protection: { title: 'Protection', text: 'Whatever it is protected from cannot damage it, enchant or equip it, block it or target it.' },
  defender: { title: 'Defender', text: 'It cannot attack.' },
  flash: { title: 'Flash', text: 'It can be cast any time you could cast an instant, also in another player\'s turn.' },
  infect: { title: 'Infect', text: 'It damages creatures with -1/-1 counters and players with poison counters. 10 poison counters lose the game.' },
  toxic: { title: 'Toxic', text: 'When it deals combat damage to a player, they also get that many poison counters.' },
  wither: { title: 'Wither', text: 'It deals damage to creatures as -1/-1 counters.' },
  prowess: { title: 'Prowess', text: 'It gets +1/+1 until end of turn whenever you cast a spell that is not a creature.' },
  persist: { title: 'Persist', text: 'When it dies without a -1/-1 counter on it, it comes back with one.' },
  undying: { title: 'Undying', text: 'When it dies without a +1/+1 counter on it, it comes back with one.' },
  exalted: { title: 'Exalted', text: 'When one of your creatures attacks alone, it gets +1/+1 until end of turn.' },
  annihilator: { title: 'Annihilator', text: 'When it attacks, the defending player sacrifices that many permanents.' },
  shadow: { title: 'Shadow', text: 'It can only block, and be blocked by, creatures with shadow.' },
  fear: { title: 'Fear', text: 'Only artifact creatures and black creatures can block it.' },
  intimidate: { title: 'Intimidate', text: 'Only artifact creatures and creatures that share a color with it can block it.' },
  skulk: { title: 'Skulk', text: 'Creatures with greater power cannot block it.' },
  changeling: { title: 'Changeling', text: 'It is every creature type at once.' },
  decayed: { title: 'Decayed', text: 'It cannot block, and when it attacks it is sacrificed at the end of combat.' },
  ascend: { title: 'Ascend', text: 'Once you control ten permanents, you get the city\'s blessing for the rest of the game.' },
  phasing: { title: 'Phasing', text: 'It comes and goes: at the start of its controller\'s turns it disappears or comes back, and while gone it is treated as if it did not exist.' },
};

const counterKey = (k: string) => counterName(k).toLowerCase();

/** The text for a counter: its own, that of the keyword it gives, or what every counter of its kind does. */
export function counterText(key: string): Term {
  const k = counterKey(key);
  if (Object.hasOwn(COUNTERS, k)) return COUNTERS[k]!;
  const name = counterName(key);
  const pt = /^([+-]\d+)\/([+-]\d+)$/.exec(name);
  if (pt) {
    const cancel = name === '+1/+1' || name === '-1/-1' ? ' A +1/+1 and a -1/-1 counter on the same card cancel each other out.' : '';
    return { title: `${name} counter`, text: `Each one changes the creature's power by ${pt[1]} and its toughness by ${pt[2]} for as long as it stays there.${cancel}` };
  }
  if (Object.hasOwn(KEYWORDS, k)) return { title: `${name} counter`, text: `Gives it ${k} while the counter is there. ${KEYWORDS[k]!.text}` };
  return { title: `${name} counter`, text: 'Does nothing by itself. It matters to the card it is on, or to cards that mention it.' };
}

/** The keyword that a line such as "Ward:2", "Hexproof from black" or "First Strike" is about, if there is a text for it. */
export function knownKeyword(line: string): string | undefined {
  const k = line.trim().toLowerCase();
  return Object.keys(KEYWORDS).find((w) => k === w || k.startsWith(`${w}:`) || k.startsWith(`${w} `));
}
