// Where the face (or whatever the painting is about) sits in a commander's art, so a crop never cuts it off.
// Read off the real paintings for every commander of a ready-made deck. Other commanders use the usual spot.
import type { ImageRef } from './images';

export interface ArtFocus {
  /** Centre of the face, percent from the left. */
  x: number;
  /** Top of the head and bottom of the chin, percent from the top. */
  top: number;
  bottom: number;
}

/** The middle value of the table below: near the top, in the centre. */
const USUAL: ArtFocus = { x: 50, top: 5, bottom: 35 };

/** "set/number" of the printing: [x, top, bottom]. */
const FOCUS: Record<string, [x: number, top: number, bottom: number]> = {
  '40k/2': [48, 3, 28], // Abaddon the Despoiler
  'lcc/1': [48, 3, 22], // Admiral Brass, Unsinkable
  'mkc/198': [48, 14, 42], // Adrix and Nev, Twincasters
  'dsc/210': [62, 5, 60], // Aesi, Tyrant of Gyre Strait
  'dsc/1': [47, 3, 28], // Aminatou, Veil Piercer
  '2x2/169': [52, 8, 45], // Aminatou, the Fateshifter
  'ncc/1': [57, 3, 32], // Anhelo, the Painter
  'cmm/705': [58, 6, 28], // Anikthea, Hand of Erebos
  'c19/37': [50, 8, 30], // Anje Falkenrath
  'znc/1': [41, 2, 20], // Anowon, the Ruin Thief
  'c17/35': [57, 3, 28], // Arahbo, Roar of the World
  'ecc/1': [50, 8, 25], // Ashling, the Limitless
  'tdc/281': [36, 1, 45], // Atarka, World Render
  '2xm/190': [45, 4, 22], // Atraxa, Praetors' Voice
  'ecc/2': [50, 20, 60], // Auntie Ool, Cursewretch
  'blc/1': [48, 14, 38], // Bello, Bard of the Brambles
  'soc/298': [50, 3, 25], // Breena, the Demagogue
  'mh3/289': [48, 5, 36], // Breya, Etherium Shaper
  'moc/1': [53, 17, 38], // Bright-Palm, Soul Awakener
  'moc/2': [52, 10, 45], // Brimaz, Blight of Oreskos
  'inr/14': [50, 15, 42], // Bruna, the Fading Light
  'pip/1': [52, 14, 30], // Caesar, Legion's Emperor
  'msc/5': [50, 34, 80], // Captain America, Team Leader
  'clb/931': [38, 8, 28], // Captain N'ghathrod
  'nec/1': [35, 8, 45], // Chishiro, the Shattered Blade
  'lcc/2': [50, 7, 32], // Clavileño, First of the Blessed
  'fic/2': [52, 22, 42], // Cloud, Ex-SOLDIER
  'tmp/115': [50, 3, 30], // Commander Greven il-Vec
  'trc/2': [50, 5, 65], // Commander Spock
  'cmm/706': [57, 0, 22], // Commodore Guff
  'cmm/213': [52, 3, 35], // Daretti, Scrap Savant
  'who/1': [47, 5, 30], // Davros, Dalek Creator
  'pz1/98': [45, 2, 30], // Daxos the Returned
  'blc/87': [52, 4, 28], // Derevi, Empyrial Tactician
  'dmc/1': [45, 0, 18], // Dihada, Binder of Wills
  'soc/1': [56, 8, 50], // Dina, Essence Brewer
  'm3c/1': [52, 15, 38], // Disa the Restless
  'msc/6': [58, 10, 32], // Doctor Doom, King of Latveria
  'pip/2': [68, 3, 55], // Dogmeat, Ever Loyal
  'tmc/2': [60, 20, 45], // Donatello, the Brains
  'pip/3': [59, 17, 32], // Dr. Madison Li
  'inr/234': [50, 6, 28], // Edgar Markov
  'woc/2': [50, 9, 27], // Ellivere of the Wild Court
  'grn/168': [48, 5, 22], // Emmara, Soul of the Accord
  'exo/33': [35, 12, 42], // Ertai, Wizard Adept
  'tdc/3': [47, 23, 45], // Eshki, Temur's Roar
  'khm/168': [58, 17, 38], // Esika, God of the Tree
  'c18/40': [49, 0, 23], // Estrid, the Masked
  'pz1/102': [41, 9, 30], // Ezuri, Claw of Progress
  'clb/932': [52, 3, 22], // Faldorn, Dread Wolf Herald
  'tdc/4': [46, 8, 28], // Felothar the Steadfast
  'clb/933': [38, 4, 35], // Firkraag, Cunning Instigator
  'cmm/290': [58, 0, 22], // Freyalise, Llanowar's Fury
  'ltc/2': [63, 3, 20], // Frodo, Adventurous Hobbit
  'ltc/3': [43, 5, 25], // Galadriel, Elven-Queen
  'afc/1': [68, 10, 28], // Galea, Kindler of Hope
  'hoc/2': [51, 0, 45], // Gandalf, Party Guest
  'c20/7': [45, 10, 35], // Gavi, Nest Warden
  'dde/46': [36, 12, 30], // Gerrard Capashen
  'fdn/222': [80, 18, 52], // Ghalta, Primal Hunger
  '2x2/216': [50, 30, 70], // Ghave, Guru of Spores
  'c19/42': [57, 3, 28], // Ghired, Conclave Exile
  'cmm/161': [63, 5, 35], // Ghoulcaller Gisa
  'fdn/141': [46, 26, 42], // Giada, Font of Hope
  'moc/3': [52, 20, 48], // Gimbal, Gremlin Prodigy
  'inr/237': [42, 7, 48], // Gisa and Geralf
  'nec/37': [45, 10, 70], // Go-Shintai of Life's Origin
  'otc/1': [52, 12, 40], // Gonti, Canny Acquisitor
  'lcc/3': [52, 5, 33], // Hakbal of the Surging Soul
  'blc/2': [36, 12, 45], // Hazel of the Rootbloom
  'eoc/1': [40, 5, 60], // Hearthhull, the Worldseed
  'ncc/2': [50, 2, 35], // Henzie "Toolbox" Torre
  'c17/38': [50, 10, 27], // Inalla, Archmage Ritualist
  '40k/3': [47, 3, 35], // Inquisitor Greyfax
  'eoc/2': [55, 20, 80], // Inspirit, Flagship Vessel
  'scd/4': [58, 8, 30], // Isperia, Supreme Judge
  'onc/1': [29, 10, 25], // Ixhel, Scion of Atraxa
  'frc/1': [44, 0, 22], // Jace, Multiverse Architect
  'dmc/2': [57, 0, 22], // Jared Carthalion
  'trc/3': [47, 3, 38], // Jean-Luc Picard, Luminary
  'c13/194': [82, 3, 35], // Jeleva, Nephalia's Scourge
  'c20/8': [63, 2, 20], // Jirina Kudro
  'mh3/290': [52, 20, 42], // Kaalia of the Vast
  'c19/45': [57, 3, 35], // Kadena, Slinking Sorcerer
  'c20/9': [33, 5, 45], // Kalamax, the Stormsire
  'pz1/107': [49, 8, 28], // Kalemne, Disciple of Iroas
  'ncc/3': [38, 3, 38], // Kamiz, Obscura Oculus
  'dsc/223': [55, 15, 42], // Kardur, Doomscourge
  'moc/4': [49, 18, 36], // Kasla, the Broken Halo
  'c20/10': [57, 35, 68], // Kathril, Aspect Warper
  'mkc/1': [54, 3, 42], // Kaust, Eyes of the Glade
  'soc/4': [57, 3, 24], // Killian, Decisive Mentor
  'ncc/4': [62, 4, 28], // Kitt Kanto, Mayhem Diva
  'tdc/5': [52, 3, 32], // Kotis, Sibsig Champion
  'nec/2': [34, 8, 36], // Kotori, Pilot Prodigy
  'c16/36': [67, 4, 40], // Kynaios and Tiro of Meletis
  'tdc/219': [44, 3, 22], // Lathliss, Dragon Queen
  'fdn/242': [57, 5, 22], // Lathril, Blade of the Elves
  'mic/1': [53, 12, 30], // Leinore, Autumn Sovereign
  'tmc/1': [58, 8, 45], // Leonardo, the Balance
  'c18/43': [44, 0, 25], // Lord Windgrace
  'c13/198': [50, 5, 70], // Marath, Will of the Wild
  'cmm/346': [43, 10, 32], // Meren of Clan Nel Toth
  'voc/1': [58, 10, 38], // Millicent, Restless Revenant
  'mkc/2': [36, 13, 28], // Mirko, Obsessive Theorist
  '10e/279': [54, 4, 30], // Mirri, Cat Warrior
  'brc/1': [35, 5, 25], // Mishra, Eminent One
  'msc/2': [31, 2, 22], // Mister Fantastic
  'cmm/348': [45, 3, 30], // Mizzix of the Izmagnus
  'm3c/157': [27, 8, 45], // Morophon, the Boundless
  'mkc/3': [48, 8, 38], // Morska, Undersea Sleuth
  'blc/3': [52, 2, 38], // Ms. Bumbleflower
  'cmm/45': [58, 0, 22], // Nahiri, the Lithomancer
  'clb/934': [49, 5, 38], // Nalia de'Arnise
  'mkc/4': [35, 8, 28], // Nelly Borca, Impulsive Accuser
  'onc/2': [45, 9, 40], // Neyali, Suns' Vanguard
  'cmm/176': [49, 0, 22], // Ob Nixilis of the Black Oath
  'znc/2': [37, 2, 30], // Obuun, Mul Daya Ancestor
  'bbd/6': [60, 8, 40], // Okaun, Eye of Chaos
  'otc/2': [52, 4, 25], // Olivia, Opulent Outlaw
  'j14/9': [57, 20, 42], // Oloro, Ageless Ascetic
  'm3c/2': [50, 8, 30], // Omo, Queen of Vesuva
  'c21/8': [47, 2, 25], // Osgir, the Reconstructor
  'c20/12': [52, 45, 85], // Otrimi, the Ever-Playful
  'lcc/4': [75, 4, 32], // Pantlaza, Sun-Favored
  'ncc/5': [54, 8, 60], // Perrie, the Pulverizer
  'afc/2': [51, 0, 30], // Prosper, Tome-Bound
  'a25/214': [78, 5, 38], // Prossh, Skyraider of Kher
  'soc/7': [52, 5, 60], // Quintorius, History Chaser
  'khc/2': [53, 3, 28], // Ranar the Ever-Watchful
  '2xm/214': [50, 2, 32], // Riku of Two Reflections
  'sld/1230': [60, 8, 48], // Rin and Seri, Inseparable
  'soc/8': [48, 10, 40], // Rootha, Mastering the Moment
  'who/5': [52, 4, 30], // Rose Tyler
  'cma/191': [53, 2, 27], // Rubinia Soulsinger
  'drc/3': [47, 15, 43], // Saheeli, Radiant Creator
  'c18/44': [48, 0, 28], // Saheeli, the Gifted
  'drc/82': [71, 8, 45], // Sai, Master Thopterist
  'ltc/7': [52, 2, 60], // Sam, Loyal Attendant
  'who/6': [44, 7, 28], // Sarah Jane Smith
  'c16/41': [45, 3, 22], // Saskia the Unyielding
  'm3c/3': [64, 9, 32], // Satya, Aetherflux Genius
  'ltc/4': [42, 5, 50], // Sauron, Lord of the Rings
  'afc/3': [61, 10, 32], // Sefris of the Hidden Ways
  'c19/49': [54, 4, 27], // Sevinne, the Chronoclasm
  'tdc/7': [52, 10, 40], // Shiko and Narset, Unified
  'moc/5': [75, 8, 32], // Sidar Jabari of Zhalfir
  'cmm/707': [50, 10, 50], // Sliver Gravemother
  'otc/3': [60, 8, 35], // Stella Lee, Wild Card
  'voc/2': [50, 2, 20], // Strefan, Maurer Progenitor
  '40k/1': [60, 5, 45], // Szarekh, the Silent King
  'msc/7': [50, 17, 48], // T'Challa, the Black Panther
  'pls/74': [46, 15, 45], // Tahngarth, Talruum Hero
  'cmm/125': [52, 5, 35], // Teferi, Temporal Archmage
  'woc/1': [63, 2, 22], // Tegwyll, Duke of Splendor
  'drc/4': [58, 5, 38], // Temmet, Naktamun's Will
  'fic/4': [71, 8, 38], // Terra, Herald of Hope
  'trc/1': [50, 3, 38], // The Borg Queen
  'who/2': [42, 3, 40], // The Fourth Doctor
  'otc/234': [45, 15, 65], // The Mimeoplasm
  'cmm/1': [22, 3, 45], // The Prismatic Piper
  '40k/4': [55, 10, 45], // The Swarmlord
  'who/3': [44, 4, 32], // The Tenth Doctor
  'who/4': [52, 10, 75], // The Thirteenth Doctor
  'cmm/361': [33, 3, 32], // The Ur-Dragon
  'pip/4': [50, 10, 62], // The Wise Mothman
  'fic/5': [58, 6, 38], // Tidus, Yuna's Guardian
  'c19/204': [35, 2, 35], // Trostani, Selesnya's Voice
  'm3c/4': [50, 5, 60], // Ulalek, Fused Atrocity
  'brc/2': [62, 20, 40], // Urza, Chief Artificer
  'dsc/6': [54, 22, 60], // Valgavoth, Harrower of Souls
  'afc/4': [60, 20, 62], // Vrondiss, Rage of Ancients
  'mbc/57': [30, 12, 52], // Whtz, the Bibliophile
  'mic/2': [36, 10, 40], // Wilhelt, the Rotcleaver
  'c21/6': [47, 25, 68], // Willowdusk, Essence Seer
  'dsc/7': [40, 3, 28], // Winter, Cynical Opportunist
  'trc/4': [46, 2, 32], // Worf, Defiant Commander
  'cmr/362': [35, 2, 27], // Wyleth, Soul of Steel
  'dmr/205': [56, 2, 25], // Xira Arien
  'fic/7': [54, 3, 30], // Y'shtola, Night's Blessed
  'who/7': [26, 12, 42], // Yasmin Khan
  'cmm/363': [66, 13, 52], // Yennett, Cryptic Sovereign
  'c16/50': [47, 2, 30], // Yidris, Maelstrom Wielder
  'otc/4': [52, 3, 30], // Yuma, Proud Protector
  'j25/76': [45, 14, 42], // Zada, Hedron Grinder
  'c21/4': [50, 2, 28], // Zaffai, Thunder Conductor
  'c16/231': [40, 3, 45], // Zedruu the Greathearted
  'cmm/704': [50, 15, 42], // Zhulodok, Void Gorger
  'soc/10': [35, 14, 50], // Zimone, Infinite Analyst
  'dsc/8': [56, 9, 40], // Zimone, Mystery Unraveler
  'blc/4': [46, 2, 32], // Zinnia, Valley's Voice
  'bbd/5': [52, 8, 32], // Zndrsplt, Eye of Wisdom
  'tdc/10': [37, 9, 38], // Zurgo Stormrender
  'ltc/1': [43, 8, 42], // Éowyn, Shieldmaiden
};

export function artFocus(ref: ImageRef | undefined): ArtFocus {
  const f = ref && FOCUS[`${ref.scryfallSet}/${ref.collectorNumber}`.toLowerCase()];
  return f ? { x: f[0], top: f[1], bottom: f[2] } : USUAL;
}

/** CSS background position and size that fill a small square or circle with the face. */
export function faceBackground({ x, top, bottom }: ArtFocus): string {
  const h = Math.min(200, Math.max(100, 6500 / (bottom - top)));
  const w = h * 1.37; // the usual shape of the paintings
  const at = (centre: number, size: number) => (size <= 100 ? 50 : Math.round(Math.min(100, Math.max(0, ((centre * size) / 100 - 50) / (size - 100) * 100))));
  return `${at(x, w)}% ${at((top + bottom) / 2, h)}% / auto ${Math.round(h)}%`;
}

/** CSS `object-position` for a frame that shows the full width but only part of the height: the head stays in, with a little room above it
 *  when there is space. Holds down to 60% of the height, the shortest frame in use (a phone's deck page). */
export function artPosition({ x, top, bottom }: ArtFocus): string {
  const shown = 70;
  const least = 60;
  const start = top - Math.max(0, shown - (bottom - top)) * 0.2;
  const y = Math.min((start / (100 - shown)) * 100, (top / (100 - least)) * 100, 100);
  return `${x}% ${Math.round(Math.max(0, y))}%`;
}
