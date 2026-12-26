// Ready-made Oathbreaker decks. No product was ever printed for the format, so these are made here: for bots, for random battles and for
// people without a deck. Plain, playable themes of well-known cards the engine fully automates (packages/carddb/test/formats.test.ts checks
// that each deck is legal). Basic lands fill a deck up to 60 cards.
import { FORMATS, type PreconDeck } from '@commandery/shared';

interface Made {
  name: string;
  oathbreaker: string;
  signature: string;
  /** Basic lands that fill up the deck, in equal shares. */
  basics: string[];
  cards: string;
}

const ROCKS = "Arcane Signet | Mind Stone | Fellwar Stone";

const DECKS: Made[] = [
  {
    name: "Chandra's Fire", oathbreaker: 'Chandra, Torch of Defiance', signature: 'Lightning Bolt', basics: ['Mountain'],
    cards: `Monastery Swiftspear | Soul-Scar Mage | Young Pyromancer | Guttersnipe | Thermo-Alchemist | Firebrand Archer |  Abbot of Keral Keep |
      Electrostatic Field | Bonecrusher Giant | Chandra's Spitfire | Chandra's Incinerator | Siege-Gang Commander | Inferno Titan | Glorybringer | Hellrider |
      Lava Spike | Chain Lightning | Searing Spear | Incinerate | Lightning Strike | Skewer the Critics | Rift Bolt | Fireblast | Anger of the Gods | Fiery Confluence |
      Faithless Looting | Light Up the Stage | Chaos Warp | Abrade | Fire Prophecy | Mind Stone | Arcane Signet | Ruby Medallion |
      Castle Embereth | Ramunap Ruins`,
  },
  {
    name: "Freyalise's Elves", oathbreaker: "Freyalise, Llanowar's Fury", signature: 'Harmonize', basics: ['Forest'],
    cards: `Llanowar Elves | Elvish Mystic | Fyndhorn Elves | Elvish Visionary | Priest of Titania | Elvish Archdruid | Imperious Perfect | Dwynen's Elite | Elvish Warmaster |
      Reclamation Sage | Wood Elves | Timberwatch Elf | Wellwisher | Immaculate Magistrate | Marwyn, the Nurturer | Ezuri, Renegade Leader | Llanowar Tribe | Elvish Champion |
      Beast Whisperer | Allosaurus Shepherd | Craterhoof Behemoth | Joraga Warcaller | Lys Alana Huntmaster |
      Beast Within | Overrun | Elvish Promenade | Rancor | Lead the Stampede | Collected Company | Kindred Summons |
      Skullclamp | Swiftfoot Boots | Lightning Greaves | Coat of Arms |
      Castle Garenbrig | Pendelhaven`,
  },
  {
    name: "Liliana's Dead", oathbreaker: 'Liliana, Untouched by Death', signature: 'Victimize', basics: ['Swamp'],
    cards: `Gravecrawler | Diregraf Ghoul | Cryptbreaker | Carrion Feeder | Death Baron | Cemetery Reaper | Lord of the Accursed | Undead Warchief | Lord of the Undead |
      Fleshbag Marauder | Gray Merchant of Asphodel | Gempalm Polluter | Gravedigger | Diregraf Colossus | Graveborn Muse | Noxious Ghoul | Geralf's Messenger |
      Relentless Dead | Champion of the Perished | Ghoulraiser | Vengeful Dead | Zombie Master | Grave Titan |
      Go for the Throat | Infernal Grasp | Murder | Read the Bones | Sign in Blood | Night's Whisper | Damnation | Endless Ranks of the Dead | Zombify |
      Skullclamp | Arcane Signet | Mind Stone |
      Castle Locthwain | Bojuka Bog`,
  },
  {
    name: "Elspeth's Army", oathbreaker: 'Elspeth, Knight-Errant', signature: 'Secure the Wastes', basics: ['Plains'],
    cards: `Thraben Inspector | Doomed Traveler | Adanto Vanguard | Precinct Captain | Blade Splicer | Mentor of the Meek | Attended Knight | Hero of Bladehold | Geist-Honored Monk |
      Cloudgoat Ranger | Angel of Invention | Sun Titan | Baneslayer Angel | Captain of the Watch | Ranger of Eos | Leonin Warleader | Regal Caracal | Champion of the Parish |
      Raise the Alarm | Spectral Procession | Swords to Plowshares | Path to Exile | Martial Coup | Day of Judgment | Captain's Call | Unbreakable Formation |
      Honor of the Pure | Glorious Anthem | Intangible Virtue | Oblivion Ring | Banishing Light | Force of Virtue |
      Mind Stone | Arcane Signet |
      Castle Ardenvale | Windbrisk Heights`,
  },
  {
    name: "Mu Yanling's Skies", oathbreaker: 'Mu Yanling, Sky Dancer', signature: 'Winged Words', basics: ['Island'],
    cards: `Siren Stormtamer | Spectral Sailor | Faerie Seer | Warkite Marauder | Watertrap Weaver |  Favorable Winds |  Pteramander |
      Brineborn Cutthroat | Cloudkin Seer | Mulldrifter | Air Elemental | Sphinx of Enlightenment |  Serendib Efreet | Vendilion Clique |  Glen Elendra Archmage | Sower of Temptation | Windreader Sphinx | Consecrated Sphinx | Galecaster Colossus | Tempest Djinn | Dream Eater |  Man-o'-War |  Stitched Drake |
      Counterspell | Essence Scatter | Into the Roil | Ponder | Preordain | Opt | Rapid Hybridization | Pongify | Cyclonic Rift |
      Arcane Signet | Mind Stone | Sky Diamond |
      Castle Vantress |  Faerie Conclave`,
  },
  {
    name: "Huatli's Garden", oathbreaker: 'Huatli, Radiant Champion', signature: 'Overrun', basics: ['Forest', 'Plains'],
    cards: `Avacyn's Pilgrim | Llanowar Elves | Voice of Resurgence | Fleecemane Lion | Qasali Pridemage | Selesnya Guildmage | Blade Splicer | Thragtusk | Emmara, Soul of the Accord |
      Trostani, Selesnya's Voice | Armada Wurm | Hornet Queen | Avenger of Zendikar | Loxodon Smiter | Knight of Autumn | Deranged Hermit | Imperious Perfect | Tendershoot Dryad | Beast Whisperer |
      Call of the Conclave | Scatter the Seeds | March of the Multitudes | Raise the Alarm | Selesnya Charm | Path to Exile | Advent of the Wurm | Second Harvest | Beast Within |
      Intangible Virtue | Glare of Subdual | Parallel Lives | ${ROCKS} |
      Command Tower | Temple Garden | Sunpetal Grove | Selesnya Guildgate | Blossoming Sands | Temple of Plenty | Evolving Wilds | Vitu-Ghazi, the City-Tree`,
  },
  {
    name: "Sorin's Court", oathbreaker: 'Sorin, Solemn Visitor', signature: 'Lingering Souls', basics: ['Plains', 'Swamp'],
    cards: `Vampire of the Dire Moon | Legion Lieutenant | Vampire Nighthawk | Gifted Aetherborn | Adanto Vanguard | Knight of the Ebon Legion | Cruel Celebrant | Blood Artist | Bloodghast |
      Champion of Dusk | Martyr of Dusk | Mavren Fein, Dusk Apostle |  Sanctum Seeker | Drana, Liberator of Malakir | Vito, Thorn of the Dusk Rose | Ajani's Pridemate |
      Bishop of Rebirth | Captivating Vampire | Bloodline Keeper | Elenda, the Dusk Rose | Vampire Nocturnus | Dusk Legion Zealot |
      Anguished Unmaking | Vindicate | Mortify | Swords to Plowshares | Go for the Throat | Night's Whisper | Read the Bones | Kaya's Wrath |  Sorin's Thirst | ${ROCKS} |
      Command Tower | Godless Shrine | Isolated Chapel | Orzhov Guildgate | Scoured Barrens | Temple of Silence | Evolving Wilds | Vault of the Archangel`,
  },
  {
    name: "Domri's Beasts", oathbreaker: 'Domri, Anarch of Bolas', signature: 'Savage Stomp', basics: ['Forest', 'Mountain'],
    cards: `Llanowar Elves | Elvish Mystic | Bloodbraid Elf | Burning-Tree Emissary | Zhur-Taa Goblin | Gruul Spellbreaker | Kird Ape | Radha, Heir to Keld |  Steel Leaf Champion |
      Goreclaw, Terror of Qal Sisma | Garruk's Packleader | Kalonian Tusker | Savageborn Hydra | Rampaging Baloths | Thragtusk | Polukranos, World Eater | Ghor-Clan Rampager | Stormbreath Dragon |
      Etali, Primal Storm | Carnage Tyrant | Atarka, World Render | Eternal Witness | Wood Elves | Colossal Dreadmaw |
      Lightning Bolt | Atarka's Command | Beast Within | Chaos Warp | Cultivate | Rampant Growth | Fires of Yavimaya | Rancor |
      Arcane Signet | Gruul Signet |
      Command Tower | Stomping Ground | Rootbound Crag | Gruul Guildgate | Rugged Highlands | Temple of Abandon | Evolving Wilds | Raging Ravine`,
  },
  {
    name: "Saheeli's Workshop", oathbreaker: 'Saheeli, Sublime Artificer', signature: 'Expressive Iteration', basics: ['Island', 'Mountain'],
    cards: `Goblin Electromancer | Young Pyromancer | Guttersnipe | Crackling Drake | Baral, Chief of Compliance | Pia and Kiran Nalaar | Murmuring Mystic | Talrand, Sky Summoner | Electrostatic Field |
      Snapcaster Mage | Etherium Sculptor | Thopter Engineer | Whirler Rogue | Niv-Mizzet, Parun | Stormwing Entity | Sprite Dragon | Solemn Simulacrum |
      Lightning Bolt | Counterspell | Ponder | Preordain | Brainstorm | Opt | Izzet Charm | Electrolyze | Prophetic Bolt |  Fiery Impulse | Abrade | Thoughtcast | Chaos Warp | Treasure Cruise |
      Izzet Signet | ${ROCKS} | Chief of the Foundry |
      Command Tower | Steam Vents | Sulfur Falls | Izzet Guildgate | Swiftwater Cliffs | Temple of Epiphany | Evolving Wilds | Wandering Fumarole`,
  },
  {
    name: "Vraska's Relics", oathbreaker: 'Vraska, Relic Seeker', signature: "Assassin's Trophy", basics: ['Swamp', 'Forest'],
    cards: `Llanowar Elves | Elvish Mystic | Sakura-Tribe Elder | Satyr Wayfinder | Eternal Witness | Deathrite Shaman | Lotleth Troll | Reaper of the Wilds | Putrid Leech | Jarad, Golgari Lich Lord |
      Golgari Findbroker | Ravenous Chupacabra | Shriekmaw | Thragtusk | Grave Titan | Izoni, Thousand-Eyed | Underrealm Lich | Savra, Queen of the Golgari | Skinrender | Vampire Nighthawk | Acidic Slime |
      Putrefy | Maelstrom Pulse | Abrupt Decay | Pernicious Deed | Golgari Charm | Beast Within | Cultivate | Rampant Growth | Night's Whisper | Go for the Throat | Vraska's Contempt | Casualties of War |
      Golgari Signet | Arcane Signet |
      Command Tower | Overgrown Tomb | Woodland Cemetery | Golgari Guildgate | Jungle Hollow | Temple of Malady | Evolving Wilds | Hissing Quagmire`,
  },
];

export function oathbreakerDecks(): PreconDeck[] {
  return DECKS.map((d) => {
    const cards = d.cards.split('|').map((name) => ({ name: name.replace(/\s+/g, ' ').trim(), count: 1 }));
    const missing = FORMATS.oathbreaker.deckSize - 2 - cards.length;
    d.basics.forEach((name, i) => cards.push({ name, count: Math.floor((missing + i) / d.basics.length) }));
    return {
      id: `oath-${d.oathbreaker.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`,
      name: d.name, set: 'OATH', format: 'oathbreaker' as const, commanders: [d.oathbreaker, d.signature], cards,
    };
  });
}
