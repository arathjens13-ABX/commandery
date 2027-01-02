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
  ['Jace, Architect of Thought lasts one round', 'Jace@ Architect of Thought||Jace@ Architect of Thought: Until ; they attack ; next ; next ; they attack', /deals 1 to P1[^]*deals 2 to P1/],
  ['Season of the Bold stops after the next turn', 'H Season of the Bold & H Opt & H Shock & H Shock|+mana RRRUUU ; +theirfield Shivan Dragon|Cast Season > DBDamageEffect, *No more ; next ; Cast Opt > *Shivan Dragon ; next ; Cast Shock > p2', /2 damage to Shivan Dragon/, /2 damage to Shivan Dragon[^]*2 damage to Shivan Dragon/],
  ['Oracle en-Vec lasts the whole turn', 'Oracle en-Vec||Oracle ; they attack', /p2 can: nothing/],
  ['Spatial Binding lasts through the untap step', 'Spatial Binding & Breezekeeper||next ; next ; Spatial > *Breezekeeper ; next', /^played/],
  ['Chira counts only random discards', 'Chira@ All In & H Goblin Lore & H Opt & H Opt & H Opt & H Faithless Looting|+mana RRR|Cast Faithless ; Cast Goblin Lore', /\+1 P1P1 on Chira/],
  ["Mages' Contest is only between two players", "H Mages' Contest & H Opt|+mana RRRRUUU|Cast Opt! ; Cast Mages > *Opt", /opens the bidding at 1[^]*Opt is countered/, /P3 passes|P2 passes/],
  ['Goldberry draws after moving counters', 'Goldberry@ River-Daughter & Walking Ballista|+put Goldberry, River-Daughter {P1P1 3} ; +mana U|Goldberry@ River-Daughter: Move one > *Walking Ballista, *2', /P1 draws 1 card/],
  ['Spellweaver Volute moves to another instant', 'H Spellweaver Volute & G Lightning Bolt & G Shock & H Divination|+mana UUCCCUUU|Cast Spellweaver > *Lightning Bolt ; Cast Divination > *yes, *p2, *Shock', /becomes attached to Shock/],
  ["Volrath's Shapeshifter reads the top card of the graveyard", "Volrath's Shapeshifter & G Serra Angel & G Shivan Dragon|+mana R|Volrath ; attack Shivan Dragon", /-6 life p2/],
  ['an Aura for your own creatures falls off when the creature changes control', 'Bazaar Trader & Hill Giant & Accelerated Evolution|+attach Accelerated Evolution to Hill Giant|Bazaar > *Hill Giant, *p2', /-1 Accelerated Evolution/],
  ['March of the Machines sets power and toughness', 'March of the Machines & Mind Stone||attack Mind Stone', /-2 life p2/],
  ['Bludgeon Brawl turns an artifact into an Equipment', 'Bludgeon Brawl & Mind Stone & Grizzly Bears|+mana CC|Mind Stone: Equip > *Grizzly Bears ; attack Grizzly Bears', /-4 life p2/],
  ['Jetfire adds the mana for the counters', 'Jetfire@ Ingenious Scientist & Walking Ballista|+put Walking Ballista {P1P1 3}|Jetfire@ Ing > *3, *Walking Ballista, *p1', /\+3 \{C\}/],
  ['Ooze Flux removes X counters', 'Ooze Flux & Walking Ballista|+put Walking Ballista {P1P1 3} ; +mana GC|Ooze > *2, *Walking Ballista', /-2 P1P1 on Walking Ballista, \+1 Ooze/],
  ["Kitsune asks again when both creatures have the same controller", "H Kitsune@ Dragon's Daughter & Grizzly Bears|+mana UUCCCC|Cast Kitsune > *yes, *Grizzly Bears", /exchange control of/],
  ['Lightning Storm is charged on the stack', 'H Lightning Storm & H Forest|+mana RRC|Cast Lightning Storm! > p2 ; Lightning Storm: > *Forest, *p2', /-5 life p2/],
  ['Fabrication Foundry exiles artifacts that add up to X', 'Fabrication Foundry & Sol Ring & Basalt Monolith & G Mind Stone|+mana WCC|Fabrication Foundry: Return target > 4, *Sol Ring, *Basalt Monolith, *Mind Stone', /-1 Sol Ring, -1 Basalt Monolith.*\+1 Mind Stone/],
  ['Baron Helmut Zemo casts copies of the exiled cards', 'Baron Helmut Zemo & G Phyrexian Obliterator & G Phyrexian Obliterator & G Phyrexian Obliterator & G Phyrexian Obliterator||attack Baron Helmut Zemo ; main2 ; Baron > *all', /\+3 Phyrexian Obliterator/],
  ['Bösium Strip keeps reading the top of the graveyard', 'Bösium Strip & G Shock & G Lightning Bolt|+mana CCCRR|Bösium ; Cast Lightning > p2 ; Cast Shock > p2', /-5 life p2/],
  ['Spy Kit gives every creature name', 'Spy Kit & Grizzly Bears & H Echoing Truth|+attach Spy Kit to Grizzly Bears ; +theirfield Hill Giant ; +mana UC|Cast Echoing > *Hill Giant', /moves 2 cards to the hand/],
  ["Tresserhorn's Lord makes the opponent draw and stays", "H Tresserhorn's Lord@ Returned & Hill Giant & Ornithopter|+mana UBRCC|Cast Tresserhorn > *Pay, *Grizzly Bears, *Hill Giant, *Ornithopter, *p2", /\+1 Tresserhorn's Lord, Returned[^]*P2 draws 3 cards/],
  ['The Legend of Yangchen: both players draw', 'H The Legend of Yangchen|+mana WWWCCCC|Cast The Legend ; next > *Pay, *p2', /P2 draws 3 cards[^]*P1 draws 3 cards/],
  ['Altar of the Wretched crafts', 'Altar of the Wretched & Storm Crow & G Shivan Dragon|+mana BBCC|Craft > *2, *Storm Crow, *Shivan Dragon ; next ; attack Wretched Bonemass', /-6 life p2/],
  ["Saheeli's Lattice crafts", "Saheeli's Lattice & G Yidaro@ Wandering Monster|+mana RCCCC|Craft > *1, *Yidaro ; next ; attack Mastercraft Raptor", /-8 life p2/],
  ['Sunbird Standard crafts', 'Sunbird Standard & Storm Crow & G Shivan Dragon|+mana CCCCC|Craft > *2, *Storm Crow, *Shivan Dragon ; Sunbird Effigy', /\+1 \{U\}, \+1 \{R\}/],
  ['The Enigma Jewel crafts', 'The Enigma Jewel & Prodigal Sorcerer & Altar of Dementia & G Prodigal Pyromancer & Arcane Encyclopedia|+mana UCCCCCCCC|Craft > *4, *Prodigal Sorcerer, *Altar of Dementia, *Prodigal Pyromancer, *Arcane Encyclopedia ; next ; Locus > *p2', /-2 life p2/],
  ['Ore-Rich Stalactite crafts', 'Ore-Rich Stalactite & G Shock & G Shock & G Shock & G Shock|+mana RRCCC|Craft > *4, *Shock, *Shock, *Shock, *Shock ; next ; Cosmium > *yes, *p2', /-2 life p2/],
  ["Paleontologist's Pick-Axe crafts", "Paleontologist's Pick-Axe & Grizzly Bears & Storm Crow & G Shivan Dragon|+mana CCCCCCC|Craft > *1, *Shivan Dragon, *Grizzly Bears", /Grizzly Bears becomes a copy of Shivan Dragon/],
  ["Serra the Benevolent's emblem", 'Serra the Benevolent & Grizzly Bears|+put Serra the Benevolent {LOYALTY 6} ; +theirfield Shivan Dragon ; +life 2|Serra the Benevolent: You get ; they attack', /Life: P1 2 -> 1/],
  ["Angel's Grace keeps you at 1 life", "H Angel's Grace & H Shock|+life 2 ; +mana WR|Cast Angel's Grace ; Cast Shock > *p1", /-1 life p1/],
  ['Rune of Might on an Equipment', 'Rune of Might & Loxodon Warhammer & Grizzly Bears|+attach Rune of Might to Loxodon Warhammer ; +attach Loxodon Warhammer to Grizzly Bears|attack Grizzly Bears', /-6 life p2/],
  ['Dan Lewis makes artifacts Equipment', 'Dan Lewis & Mind Stone & Grizzly Bears|+mana CC|Mind Stone: Equip > *Grizzly Bears ; attack Grizzly Bears', /-3 life p2/],
  ['Gemcutter Buccaneer: Treasures add power', 'Gemcutter Buccaneer & Storm Crow & H Big Score|+mana RRCCC|Cast Big Score > *Forest ; Treasure Token: Equip > *Storm Crow ; attack Storm Crow', /-3 life p2/],
  ['Sedge Sliver', 'Sedge Sliver & Swamp & Plague Sliver||attack Plague Sliver', /-6 life p2/],
];

it.each(SCENES)('%s', (_name, line, want, never) => {
  const said = scene(line);
  expect(said).toMatch(want);
  if (never) expect(said).not.toMatch(never);
});
