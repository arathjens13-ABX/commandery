import { expect, it } from 'vitest';
import { parse, play } from './combos/script.js';

/** `card & H card in hand & G card in graveyard & L card in library|set-up|steps`, with @ for a comma in a name */
function scene(line: string): string {
  const [who, setup = '', steps = ''] = line.split('|');
  const cards = who!.split('&').map((x) => { const [, zone, n] = /^(?:([HGL]) )?(.*)$/.exec(x.trim())!; return { n: n!.replace(/@/g, ','), z: [zone ?? 'B'], q: 1, c: false, s: '' }; });
  const r = play({ id: 'scene', kind: 'x', gives: [], pre: '', steps: '', pop: 0, cards, req: [] } as never, parse(`0* | ${setup} | ${steps}`)[0]!);
  return [r.why ? `FAILED ${r.why}` : 'played', r.result ?? '', r.change, ...r.log].join('\n');
}

const SCENES: [string, string, RegExp, RegExp?][] = [
  ['Double Vision copies a spell that was countered', 'Double Vision & H Shock & H Counterspell||Cast Shock! > p2 ; Cast Counterspell > Shock, *p2', /-2 life p2/],
  ['storm copies a spell that was countered', 'H Opt & H Grapeshot & H Counterspell||Cast Opt ; Cast Grapeshot! > p2 ; Cast Counterspell > Grapeshot, *p2', /-1 life p2/],
  ['Rings of Brighthearth copies an ability that was countered', "Rings of Brighthearth & Prodigal Sorcerer & H Stifle||Prodigal! > p2 ; Cast Stifle > Prodigal Sorcerer, *yes, *p2", /-1 life p2[^]*casts Stifle targeting Prodigal Sorcerer's ability/],
  ['Goblin Welder swaps artifacts', 'Goblin Welder & Ornithopter & G Sol Ring||Goblin Welder', /-1 Ornithopter.*\+1 Sol Ring/],
  ["Goblin Welder swaps an opponent's artifacts", 'Goblin Welder|+theirgraveyard Black Lotus|Goblin Welder', /P2 sacrifices Mind Stone\.\nBlack Lotus moves to the battlefield/],
  ['Mutiny', 'H Mutiny|+theirfield Shivan Dragon|Cast Mutiny > Shivan Dragon', /Shivan Dragon deals 5 damage to Grizzly Bears/],
  ['Breaking of the Fellowship', 'H Breaking of the Fellowship|+theirfield Shivan Dragon & Serra Angel|Cast Breaking > Shivan Dragon, Serra Angel', /Serra Angel dies/],
  ['Touch the Spirit Realm exiles itself and returns at once', 'H Touch the Spirit Realm & Starfield of Nyx & Oblivion Ring & Glorious Anthem & Glorious Anthem||Cast Touch > *Touch the Spirit Realm', /\+1 Touch the Spirit Realm/],
  ['Eye of the Storm copies every spell it holds', 'Eye of the Storm & H Shock & H Opt||Cast Shock > *p2, *yes ; Cast Opt > *Shock, *Opt, *yes, *p2', /-4 life p2/],
  ['Eye of the Storm leaves its own copies alone', 'Eye of the Storm & H Shock||Cast Shock > *p2, *yes', /-2 life p2/],
  ['Hogaak is paid with creatures and the graveyard', 'H Infested Thrinax & Hogaak@ Arisen Necropolis & Altar of Dementia||Cast Infested ; Altar of Dementia > Hogaak@ Arisen Necropolis, p2 ; Cast Hogaak > *Saproling Token', /\+7 Saproling Token\* \(tapped\)/],
  ['Mystic Reflection', 'Biovisionary & H Mystic Reflection & H Avenger of Zendikar|+mana UUGGGGG|Cast Avenger~ ; Cast Mystic > Biovisionary ; end', /won/],
  ['Infinite Reflection changes later creatures', 'Biovisionary & H Infinite Reflection & Hill Giant & Serra Angel & H Grizzly Bears||Cast Infinite > Biovisionary ; Cast Grizzly ; end', /won/],
  ['Essence of the Wild', 'Essence of the Wild & H Grizzly Bears||Cast Grizzly', /\+1 Essence of the Wild/],
  ['Barren Glory wins with nothing else', 'H Decree of Annihilation & Barren Glory|+mana RRRRRRRRRR|Cast Decree ; next ; next', /won/],
  ["Kaervek's Spite sacrifices everything as a cost", "H Kaervek's Spite & Sol Ring||Cast Kaervek > p2", /-5 life p2.*-1 Sol Ring/],
  ['Soulblast', 'H Soulblast & Shivan Dragon||Cast Soulblast > p2', /-7 life p2.*-1 Shivan Dragon/],
  ['Cho-Manno with Pariah', 'Cho-Manno@ Revolutionary & Pariah|+attach Pariah to Cho-Manno, Revolutionary|they attack', /^played(?![^]*-\d+ life p1)/],
  ['Living Plane with Humility', 'Living Plane & Humility||theirs', /p2 can: Play Forest/, /Forest: Add|Island: Add/],
  ['Frenetic Efreet flips once', 'Frenetic Efreet & Zndrsplt@ Eye of Wisdom||Frenetic Efreet! ; Frenetic Efreet! ; Frenetic Efreet', /^played[^]*phases out/, /sacrifices Frenetic/],
  ['Bronze Bombshell with Assault Suit is a draw', 'Assault Suit & Bronze Bombshell|+attach Assault Suit to Bronze Bombshell|next > *yes', /draw/],
  ['Phylactery Lich with Assault Suit is a draw', 'Phylactery Lich & Assault Suit|+attach Assault Suit to Phylactery Lich|next', /draw/],
  ['Barbara Wright grants read ahead', 'Terra@ Magical Adept & Barbara Wright||Terra > 4', /triggers: Chapter IV/],
  ['Mage il-Vec discards at random', 'Mage il-Vec & H Shock & H Opt||Mage il-Vec > p2', /-1 life p2/],
  ['Sonic Burst discards at random', 'H Sonic Burst & H Opt|+mana RR|Cast Sonic > p2', /-4 life p2/],
  ['Balduvian Horde is kept by a random discard', 'H Balduvian Horde & H Opt||Cast Balduvian > *yes', /\+1 Balduvian Horde/],
  ["Jandor's Ring discards the card just drawn", "Jandor's Ring & H Opt|+mana CC|Cast Opt ; Jandor's Ring: Draw", /\+1 Jandor's Ring \(tapped\)/],
  ['Baru discards another Baru', 'Baru@ Fist of Krosa & H Baru@ Fist of Krosa||Baru@ Fist of Krosa:', /\+1 Wurm Token/],
  ['Gang Up needs an X that fits', 'H Gang Up|+mana BBB|Cast Gang > 2, *Grizzly Bears', /-1 hand Gang Up/],
  ['Tameshi returns an artifact', 'Tameshi@ Reality Architect & G Sol Ring|+mana WC|Tameshi > 1, *Forest', /\+1 Sol Ring/],
  ['Ruthless Technomancer', 'Ruthless Technomancer & Sol Ring & Ornithopter & G Grizzly Bears|+mana BCC|Ruthless > 2, *Ornithopter', /\+1 Grizzly Bears/],
  ['March of Burgeoning Life', 'H March of Burgeoning Life & Biovisionary & L Biovisionary & H Giant Growth|+mana GGGGGGGG|Cast March > *4, *0, *Biovisionary', /\+1 Biovisionary \(tapped\)/],
  ['Searing Blaze', 'H Searing Blaze|+theirfield Shivan Dragon ; +mana RR|Cast Searing > p2, *Shivan Dragon', /1 damage to P2[^]*1 damage to Shivan Dragon/],
  ['The Fall of Kroog', 'H The Fall of Kroog|+theirfield Fugitive Wizard ; +mana RRCCCC|Cast The Fall > p2, *Forest', /-3 life p2[^]*Fugitive Wizard dies/],
  ['Fiery Annihilation exiles the Equipment', 'H Fiery Annihilation & Loxodon Warhammer & Shivan Dragon|+attach Loxodon Warhammer to Shivan Dragon ; +mana RCC|Cast Fiery > Shivan Dragon, *Loxodon Warhammer', /-1 Loxodon Warhammer/],
  ['Yosei taps that player only', 'Yosei@ the Morning Star & Altar of Dementia||Altar > *Yosei@ the Morning Star, *p2, *Forest', /skip their next untap/],
  ['Illuminated Folio', 'Illuminated Folio & H Shock & H Lightning Bolt & H Opt||Illuminated', /reveals (Shock, Lightning Bolt|Lightning Bolt, Shock)/],
  ['Weight of Conscience', 'H Weight of Conscience & Grizzly Bears & Runeclaw Bear & Hill Giant|+theirfield Serra Angel|Cast Weight > Serra Angel ; Weight', /Serra Angel moves to the exile/],
  ['Heir to Dragonfire in hand', 'H Heir to Dragonfire|+mana CCR|Heir to Dragonfire:', /reveals Heir to Dragonfire/],
  ['Skeleton Scavengers', 'Skeleton Scavengers|+put Skeleton Scavengers {P1P1 2}|Skeleton', /activates Skeleton Scavengers/],
  ["Benthic Explorers untaps an opponent's land", 'Benthic Explorers|+theirfield Island ; +tap Island|Benthic', /\+1 \{[UG]\}/],
  ['Nivmagus Elemental exiles a spell', 'Nivmagus Elemental & H Shock||Cast Shock! > p2 ; Nivmagus', /\+2 P1P1 on Nivmagus Elemental/, /-2 life p2/],
  ['Synthesis Pod', 'Synthesis Pod & H Shock||Cast Shock! > p2 ; Synthesis > *p3, *yes, *p2', /casts Mind Stone from exile/],
];

it.each(SCENES)('%s', (_name, line, want, never) => {
  const said = scene(line);
  expect(said).toMatch(want);
  if (never) expect(said).not.toMatch(never);
});
