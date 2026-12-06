// Dev fixture: a small slice of cards.client.json used when /data/cards.client.json is unavailable.
import type { ClientCard } from '@commandery/shared';

export const SAMPLE_CARDS: ClientCard[] = [
 {
  "id": "sol-ring",
  "name": "Sol Ring",
  "layout": "normal",
  "faces": [
   {
    "name": "Sol Ring",
    "manaCost": "{1}",
    "typeLine": "Artifact",
    "oracle": "{T}: Add {C}{C}.",
    "colors": []
   }
  ],
  "cmc": 1,
  "colorIdentity": [],
  "types": [
   "artifact"
  ],
  "subtypes": [],
  "legendary": false,
  "legal": {
   "commander": "legal",
   "duelCommander": "banned"
  },
  "canBeCommander": false,
  "maxCopies": 1,
  "gameChanger": false,
  "bracketFlags": {
   "massLandDenial": false,
   "extraTurn": false,
   "chainedExtraTurn": false
  },
  "image": {
   "scryfallSet": "trc",
   "collectorNumber": "499"
  },
  "releaseDate": "2026-11-13",
  "rarity": "uncommon"
 },
 {
  "id": "lightning-bolt",
  "name": "Lightning Bolt",
  "layout": "normal",
  "faces": [
   {
    "name": "Lightning Bolt",
    "manaCost": "{R}",
    "typeLine": "Instant",
    "oracle": "Lightning Bolt deals 3 damage to any target.",
    "colors": [
     "R"
    ]
   }
  ],
  "cmc": 1,
  "colorIdentity": [
   "R"
  ],
  "types": [
   "instant"
  ],
  "subtypes": [],
  "legendary": false,
  "legal": {
   "commander": "legal",
   "duelCommander": "legal"
  },
  "canBeCommander": false,
  "maxCopies": 1,
  "gameChanger": false,
  "bracketFlags": {
   "massLandDenial": false,
   "extraTurn": false,
   "chainedExtraTurn": false
  },
  "image": {
   "scryfallSet": "msc",
   "collectorNumber": "806"
  },
  "releaseDate": "2026-09-02",
  "rarity": "uncommon"
 },
 {
  "id": "cultivate",
  "name": "Cultivate",
  "layout": "normal",
  "faces": [
   {
    "name": "Cultivate",
    "manaCost": "{2}{G}",
    "typeLine": "Sorcery",
    "oracle": "Search your library for up to two basic land cards, reveal those cards, put one onto the battlefield tapped and the other into your hand, then shuffle.",
    "colors": [
     "G"
    ]
   }
  ],
  "cmc": 3,
  "colorIdentity": [
   "G"
  ],
  "types": [
   "sorcery"
  ],
  "subtypes": [],
  "legendary": false,
  "legal": {
   "commander": "legal",
   "duelCommander": "legal"
  },
  "canBeCommander": false,
  "maxCopies": 1,
  "gameChanger": false,
  "bracketFlags": {
   "massLandDenial": false,
   "extraTurn": false,
   "chainedExtraTurn": false
  },
  "image": {
   "scryfallSet": "trc",
   "collectorNumber": "460"
  },
  "releaseDate": "2026-11-13",
  "rarity": "uncommon"
 },
 {
  "id": "llanowar-elves",
  "name": "Llanowar Elves",
  "layout": "normal",
  "faces": [
   {
    "name": "Llanowar Elves",
    "manaCost": "{G}",
    "typeLine": "Creature — Elf Druid",
    "oracle": "{T}: Add {G}.",
    "colors": [
     "G"
    ],
    "power": "1",
    "toughness": "1"
   }
  ],
  "cmc": 1,
  "colorIdentity": [
   "G"
  ],
  "types": [
   "creature"
  ],
  "subtypes": [
   "Elf",
   "Druid"
  ],
  "legendary": false,
  "legal": {
   "commander": "legal",
   "duelCommander": "legal"
  },
  "canBeCommander": false,
  "maxCopies": 1,
  "gameChanger": false,
  "bracketFlags": {
   "massLandDenial": false,
   "extraTurn": false,
   "chainedExtraTurn": false
  },
  "image": {
   "scryfallSet": "fdc",
   "collectorNumber": "213"
  },
  "releaseDate": "2026-09-02",
  "rarity": "common"
 },
 {
  "id": "grizzly-bears",
  "name": "Grizzly Bears",
  "layout": "normal",
  "faces": [
   {
    "name": "Grizzly Bears",
    "manaCost": "{1}{G}",
    "typeLine": "Creature — Bear",
    "oracle": "",
    "colors": [
     "G"
    ],
    "power": "2",
    "toughness": "2"
   }
  ],
  "cmc": 2,
  "colorIdentity": [
   "G"
  ],
  "types": [
   "creature"
  ],
  "subtypes": [
   "Bear"
  ],
  "legendary": false,
  "legal": {
   "commander": "legal",
   "duelCommander": "legal"
  },
  "canBeCommander": false,
  "maxCopies": 1,
  "gameChanger": false,
  "bracketFlags": {
   "massLandDenial": false,
   "extraTurn": false,
   "chainedExtraTurn": false
  },
  "image": {
   "scryfallSet": "10e",
   "collectorNumber": "268"
  },
  "releaseDate": "2026-09-02",
  "rarity": "common"
 },
 {
  "id": "atraxa-praetors-voice",
  "name": "Atraxa, Praetors' Voice",
  "layout": "normal",
  "faces": [
   {
    "name": "Atraxa, Praetors' Voice",
    "manaCost": "{G}{W}{U}{B}",
    "typeLine": "Legendary Creature — Phyrexian Angel Horror",
    "oracle": "Flying, vigilance, deathtouch, lifelink\nAt the beginning of your end step, proliferate. (Choose any number of permanents and/or players, then give each another counter of each kind already there.)",
    "colors": [
     "W",
     "U",
     "B",
     "G"
    ],
    "power": "4",
    "toughness": "4"
   }
  ],
  "cmc": 4,
  "colorIdentity": [
   "W",
   "U",
   "B",
   "G"
  ],
  "types": [
   "creature"
  ],
  "subtypes": [
   "Phyrexian",
   "Angel",
   "Horror"
  ],
  "legendary": true,
  "legal": {
   "commander": "legal",
   "duelCommander": "legal"
  },
  "canBeCommander": true,
  "maxCopies": 1,
  "gameChanger": false,
  "bracketFlags": {
   "massLandDenial": false,
   "extraTurn": false,
   "chainedExtraTurn": false
  },
  "image": {
   "scryfallSet": "2xm",
   "collectorNumber": "190"
  },
  "releaseDate": "2026-01-01",
  "rarity": "mythic"
 },
 {
  "id": "krenko-mob-boss",
  "name": "Krenko, Mob Boss",
  "layout": "normal",
  "faces": [
   {
    "name": "Krenko, Mob Boss",
    "manaCost": "{2}{R}{R}",
    "typeLine": "Legendary Creature — Goblin Warrior",
    "oracle": "{T}: Create X 1/1 red Goblin creature tokens, where X is the number of Goblins you control.",
    "colors": [
     "R"
    ],
    "power": "3",
    "toughness": "3"
   }
  ],
  "cmc": 4,
  "colorIdentity": [
   "R"
  ],
  "types": [
   "creature"
  ],
  "subtypes": [
   "Goblin",
   "Warrior"
  ],
  "legendary": true,
  "legal": {
   "commander": "legal",
   "duelCommander": "legal"
  },
  "canBeCommander": true,
  "maxCopies": 1,
  "gameChanger": false,
  "bracketFlags": {
   "massLandDenial": false,
   "extraTurn": false,
   "chainedExtraTurn": false
  },
  "image": {
   "scryfallSet": "fdn",
   "collectorNumber": "204"
  },
  "releaseDate": "2024-11-15",
  "rarity": "rare"
 },
 {
  "id": "forest",
  "name": "Forest",
  "layout": "normal",
  "faces": [
   {
    "name": "Forest",
    "manaCost": null,
    "typeLine": "Basic Land — Forest",
    "oracle": "({T}: Add {G}.)",
    "colors": []
   }
  ],
  "cmc": 0,
  "colorIdentity": [
   "G"
  ],
  "types": [
   "land"
  ],
  "subtypes": [
   "Forest"
  ],
  "legendary": false,
  "legal": {
   "commander": "legal",
   "duelCommander": "legal"
  },
  "canBeCommander": false,
  "maxCopies": 999,
  "gameChanger": false,
  "bracketFlags": {
   "massLandDenial": false,
   "extraTurn": false,
   "chainedExtraTurn": false
  },
  "image": {
   "scryfallSet": "trk",
   "collectorNumber": "311"
  },
  "releaseDate": "2026-11-13",
  "rarity": "common"
 },
 {
  "id": "island",
  "name": "Island",
  "layout": "normal",
  "faces": [
   {
    "name": "Island",
    "manaCost": null,
    "typeLine": "Basic Land — Island",
    "oracle": "({T}: Add {U}.)",
    "colors": []
   }
  ],
  "cmc": 0,
  "colorIdentity": [
   "U"
  ],
  "types": [
   "land"
  ],
  "subtypes": [
   "Island"
  ],
  "legendary": false,
  "legal": {
   "commander": "legal",
   "duelCommander": "legal"
  },
  "canBeCommander": false,
  "maxCopies": 999,
  "gameChanger": false,
  "bracketFlags": {
   "massLandDenial": false,
   "extraTurn": false,
   "chainedExtraTurn": false
  },
  "image": {
   "scryfallSet": "trk",
   "collectorNumber": "308"
  },
  "releaseDate": "2026-11-13",
  "rarity": "common"
 },
 {
  "id": "plains",
  "name": "Plains",
  "layout": "normal",
  "faces": [
   {
    "name": "Plains",
    "manaCost": null,
    "typeLine": "Basic Land — Plains",
    "oracle": "({T}: Add {W}.)",
    "colors": []
   }
  ],
  "cmc": 0,
  "colorIdentity": [
   "W"
  ],
  "types": [
   "land"
  ],
  "subtypes": [
   "Plains"
  ],
  "legendary": false,
  "legal": {
   "commander": "legal",
   "duelCommander": "legal"
  },
  "canBeCommander": false,
  "maxCopies": 999,
  "gameChanger": false,
  "bracketFlags": {
   "massLandDenial": false,
   "extraTurn": false,
   "chainedExtraTurn": false
  },
  "image": {
   "scryfallSet": "trk",
   "collectorNumber": "307"
  },
  "releaseDate": "2026-11-13",
  "rarity": "common"
 },
 {
  "id": "swamp",
  "name": "Swamp",
  "layout": "normal",
  "faces": [
   {
    "name": "Swamp",
    "manaCost": null,
    "typeLine": "Basic Land — Swamp",
    "oracle": "({T}: Add {B}.)",
    "colors": []
   }
  ],
  "cmc": 0,
  "colorIdentity": [
   "B"
  ],
  "types": [
   "land"
  ],
  "subtypes": [
   "Swamp"
  ],
  "legendary": false,
  "legal": {
   "commander": "legal",
   "duelCommander": "legal"
  },
  "canBeCommander": false,
  "maxCopies": 999,
  "gameChanger": false,
  "bracketFlags": {
   "massLandDenial": false,
   "extraTurn": false,
   "chainedExtraTurn": false
  },
  "image": {
   "scryfallSet": "trk",
   "collectorNumber": "309"
  },
  "releaseDate": "2026-11-13",
  "rarity": "common"
 },
 {
  "id": "mountain",
  "name": "Mountain",
  "layout": "normal",
  "faces": [
   {
    "name": "Mountain",
    "manaCost": null,
    "typeLine": "Basic Land — Mountain",
    "oracle": "({T}: Add {R}.)",
    "colors": []
   }
  ],
  "cmc": 0,
  "colorIdentity": [
   "R"
  ],
  "types": [
   "land"
  ],
  "subtypes": [
   "Mountain"
  ],
  "legendary": false,
  "legal": {
   "commander": "legal",
   "duelCommander": "legal"
  },
  "canBeCommander": false,
  "maxCopies": 999,
  "gameChanger": false,
  "bracketFlags": {
   "massLandDenial": false,
   "extraTurn": false,
   "chainedExtraTurn": false
  },
  "image": {
   "scryfallSet": "trk",
   "collectorNumber": "310"
  },
  "releaseDate": "2026-11-13",
  "rarity": "common"
 },
 {
  "id": "command-tower",
  "name": "Command Tower",
  "layout": "normal",
  "faces": [
   {
    "name": "Command Tower",
    "manaCost": null,
    "typeLine": "Land",
    "oracle": "{T}: Add one mana of any color in your commander's color identity.",
    "colors": []
   }
  ],
  "cmc": 0,
  "colorIdentity": [],
  "types": [
   "land"
  ],
  "subtypes": [],
  "legendary": false,
  "legal": {
   "commander": "legal",
   "duelCommander": "legal"
  },
  "canBeCommander": false,
  "maxCopies": 1,
  "gameChanger": false,
  "bracketFlags": {
   "massLandDenial": false,
   "extraTurn": false,
   "chainedExtraTurn": false
  },
  "image": {
   "scryfallSet": "trc",
   "collectorNumber": "521"
  },
  "releaseDate": "2026-11-13",
  "rarity": "common"
 },
 {
  "id": "arcane-signet",
  "name": "Arcane Signet",
  "layout": "normal",
  "faces": [
   {
    "name": "Arcane Signet",
    "manaCost": "{2}",
    "typeLine": "Artifact",
    "oracle": "{T}: Add one mana of any color in your commander's color identity.",
    "colors": []
   }
  ],
  "cmc": 2,
  "colorIdentity": [],
  "types": [
   "artifact"
  ],
  "subtypes": [],
  "legendary": false,
  "legal": {
   "commander": "legal",
   "duelCommander": "legal"
  },
  "canBeCommander": false,
  "maxCopies": 1,
  "gameChanger": false,
  "bracketFlags": {
   "massLandDenial": false,
   "extraTurn": false,
   "chainedExtraTurn": false
  },
  "image": {
   "scryfallSet": "trc",
   "collectorNumber": "485"
  },
  "releaseDate": "2026-11-13",
  "rarity": "uncommon"
 },
 {
  "id": "counterspell",
  "name": "Counterspell",
  "layout": "normal",
  "faces": [
   {
    "name": "Counterspell",
    "manaCost": "{U}{U}",
    "typeLine": "Instant",
    "oracle": "Counter target spell.",
    "colors": [
     "U"
    ]
   }
  ],
  "cmc": 2,
  "colorIdentity": [
   "U"
  ],
  "types": [
   "instant"
  ],
  "subtypes": [],
  "legendary": false,
  "legal": {
   "commander": "legal",
   "duelCommander": "legal"
  },
  "canBeCommander": false,
  "maxCopies": 1,
  "gameChanger": false,
  "bracketFlags": {
   "massLandDenial": false,
   "extraTurn": false,
   "chainedExtraTurn": false
  },
  "image": {
   "scryfallSet": "fdc",
   "collectorNumber": "61"
  },
  "releaseDate": "2026-01-01",
  "rarity": "uncommon"
 },
 {
  "id": "swords-to-plowshares",
  "name": "Swords to Plowshares",
  "layout": "normal",
  "faces": [
   {
    "name": "Swords to Plowshares",
    "manaCost": "{W}",
    "typeLine": "Instant",
    "oracle": "Exile target creature. Its controller gains life equal to its power.",
    "colors": [
     "W"
    ]
   }
  ],
  "cmc": 1,
  "colorIdentity": [
   "W"
  ],
  "types": [
   "instant"
  ],
  "subtypes": [],
  "legendary": false,
  "legal": {
   "commander": "legal",
   "duelCommander": "legal"
  },
  "canBeCommander": false,
  "maxCopies": 1,
  "gameChanger": false,
  "bracketFlags": {
   "massLandDenial": false,
   "extraTurn": false,
   "chainedExtraTurn": false
  },
  "image": {
   "scryfallSet": "trc",
   "collectorNumber": "429"
  },
  "releaseDate": "2026-11-13",
  "rarity": "uncommon"
 },
 {
  "id": "rhystic-study",
  "name": "Rhystic Study",
  "layout": "normal",
  "faces": [
   {
    "name": "Rhystic Study",
    "manaCost": "{2}{U}",
    "typeLine": "Enchantment",
    "oracle": "Whenever an opponent casts a spell, you may draw a card unless that player pays {1}.",
    "colors": [
     "U"
    ]
   }
  ],
  "cmc": 3,
  "colorIdentity": [
   "U"
  ],
  "types": [
   "enchantment"
  ],
  "subtypes": [],
  "legendary": false,
  "legal": {
   "commander": "legal",
   "duelCommander": "legal"
  },
  "canBeCommander": false,
  "maxCopies": 1,
  "gameChanger": true,
  "bracketFlags": {
   "massLandDenial": false,
   "extraTurn": false,
   "chainedExtraTurn": false
  },
  "image": {
   "scryfallSet": "j22",
   "collectorNumber": "114"
  },
  "releaseDate": "2025-06-13",
  "rarity": "rare"
 },
 {
  "id": "cyclonic-rift",
  "name": "Cyclonic Rift",
  "layout": "normal",
  "faces": [
   {
    "name": "Cyclonic Rift",
    "manaCost": "{1}{U}",
    "typeLine": "Instant",
    "oracle": "Return target nonland permanent you don't control to its owner's hand.\nOverload {6}{U} (You may cast this spell for its overload cost. If you do, change \"target\" in its text to \"each.\")",
    "colors": [
     "U"
    ]
   }
  ],
  "cmc": 2,
  "colorIdentity": [
   "U"
  ],
  "types": [
   "instant"
  ],
  "subtypes": [],
  "legendary": false,
  "legal": {
   "commander": "legal",
   "duelCommander": "legal"
  },
  "canBeCommander": false,
  "maxCopies": 1,
  "gameChanger": true,
  "bracketFlags": {
   "massLandDenial": false,
   "extraTurn": false,
   "chainedExtraTurn": false
  },
  "image": {
   "scryfallSet": "rvr",
   "collectorNumber": "40"
  },
  "releaseDate": "2026-04-24",
  "rarity": "mythic"
 },
 {
  "id": "delver-of-secrets",
  "name": "Delver of Secrets",
  "layout": "transform",
  "faces": [
   {
    "name": "Delver of Secrets",
    "manaCost": "{U}",
    "typeLine": "Creature — Human Wizard",
    "oracle": "At the beginning of your upkeep, look at the top card of your library. You may reveal that card. If an instant or sorcery card is revealed this way, transform Delver of Secrets.",
    "colors": [
     "U"
    ],
    "power": "1",
    "toughness": "1"
   },
   {
    "name": "Insectile Aberration",
    "manaCost": null,
    "typeLine": "Creature — Human Insect",
    "oracle": "Flying",
    "colors": [
     "U"
    ],
    "power": "3",
    "toughness": "2"
   }
  ],
  "cmc": 1,
  "colorIdentity": [
   "U"
  ],
  "types": [
   "creature"
  ],
  "subtypes": [
   "Human",
   "Wizard"
  ],
  "legendary": false,
  "legal": {
   "commander": "legal",
   "duelCommander": "legal"
  },
  "canBeCommander": false,
  "maxCopies": 1,
  "gameChanger": false,
  "bracketFlags": {
   "massLandDenial": false,
   "extraTurn": false,
   "chainedExtraTurn": false
  },
  "image": {
   "scryfallSet": "inr",
   "collectorNumber": "60"
  },
  "releaseDate": "2025-01-24",
  "rarity": "common"
 },
 {
  "id": "fire-ice",
  "name": "Fire // Ice",
  "layout": "split",
  "faces": [
   {
    "name": "Fire",
    "manaCost": "{1}{R}",
    "typeLine": "Instant",
    "oracle": "Fire deals 2 damage divided as you choose among one or two targets.",
    "colors": [
     "R"
    ]
   },
   {
    "name": "Ice",
    "manaCost": "{1}{U}",
    "typeLine": "Instant",
    "oracle": "Tap target permanent.\nDraw a card.",
    "colors": [
     "U"
    ]
   }
  ],
  "cmc": 4,
  "colorIdentity": [
   "U",
   "R"
  ],
  "types": [
   "instant"
  ],
  "subtypes": [],
  "legendary": false,
  "legal": {
   "commander": "legal",
   "duelCommander": "legal"
  },
  "canBeCommander": false,
  "maxCopies": 1,
  "gameChanger": false,
  "bracketFlags": {
   "massLandDenial": false,
   "extraTurn": false,
   "chainedExtraTurn": false
  },
  "image": {
   "scryfallSet": "dmr",
   "collectorNumber": "215"
  },
  "releaseDate": "2023-01-13",
  "rarity": "uncommon"
 },
 {
  "id": "bonecrusher-giant",
  "name": "Bonecrusher Giant",
  "layout": "adventure",
  "faces": [
   {
    "name": "Bonecrusher Giant",
    "manaCost": "{2}{R}",
    "typeLine": "Creature — Giant",
    "oracle": "Whenever Bonecrusher Giant becomes the target of a spell, Bonecrusher Giant deals 2 damage to that spell's controller.",
    "colors": [
     "R"
    ],
    "power": "4",
    "toughness": "3"
   },
   {
    "name": "Stomp",
    "manaCost": "{1}{R}",
    "typeLine": "Instant — Adventure",
    "oracle": "Damage can't be prevented this turn. Stomp deals 2 damage to any target.",
    "colors": [
     "R"
    ]
   }
  ],
  "cmc": 3,
  "colorIdentity": [
   "R"
  ],
  "types": [
   "creature"
  ],
  "subtypes": [
   "Giant"
  ],
  "legendary": false,
  "legal": {
   "commander": "legal",
   "duelCommander": "legal"
  },
  "canBeCommander": false,
  "maxCopies": 1,
  "gameChanger": false,
  "bracketFlags": {
   "massLandDenial": false,
   "extraTurn": false,
   "chainedExtraTurn": false
  },
  "image": {
   "scryfallSet": "eld",
   "collectorNumber": "115"
  },
  "releaseDate": "2022-06-10",
  "rarity": "rare"
 },
 {
  "id": "sacred-foundry",
  "name": "Sacred Foundry",
  "layout": "normal",
  "faces": [
   {
    "name": "Sacred Foundry",
    "manaCost": null,
    "typeLine": "Land — Mountain Plains",
    "oracle": "({T}: Add {R} or {W}.)\nAs Sacred Foundry enters, you may pay 2 life. If you don't, it enters tapped.",
    "colors": []
   }
  ],
  "cmc": 0,
  "colorIdentity": [
   "W",
   "R"
  ],
  "types": [
   "land"
  ],
  "subtypes": [
   "Mountain",
   "Plains"
  ],
  "legendary": false,
  "legal": {
   "commander": "legal",
   "duelCommander": "legal"
  },
  "canBeCommander": false,
  "maxCopies": 1,
  "gameChanger": false,
  "bracketFlags": {
   "massLandDenial": false,
   "extraTurn": false,
   "chainedExtraTurn": false
  },
  "image": {
   "scryfallSet": "trk",
   "collectorNumber": "295"
  },
  "releaseDate": "2026-11-13",
  "rarity": "rare"
 },
 {
  "id": "thassa-deep-dwelling",
  "name": "Thassa, Deep-Dwelling",
  "layout": "normal",
  "faces": [
   {
    "name": "Thassa, Deep-Dwelling",
    "manaCost": "{3}{U}",
    "typeLine": "Legendary Enchantment Creature — God",
    "oracle": "Indestructible\nAs long as your devotion to blue is less than five, Thassa isn't a creature.\nAt the beginning of your end step, exile up to one other target creature you control, then return that card to the battlefield under your control.\n{3}{U}: Tap another target creature.",
    "colors": [
     "U"
    ],
    "power": "6",
    "toughness": "5"
   }
  ],
  "cmc": 4,
  "colorIdentity": [
   "U"
  ],
  "types": [
   "enchantment",
   "creature"
  ],
  "subtypes": [
   "God"
  ],
  "legendary": true,
  "legal": {
   "commander": "legal",
   "duelCommander": "legal"
  },
  "canBeCommander": true,
  "maxCopies": 1,
  "gameChanger": false,
  "bracketFlags": {
   "massLandDenial": false,
   "extraTurn": false,
   "chainedExtraTurn": false
  },
  "image": {
   "scryfallSet": "thb",
   "collectorNumber": "71"
  },
  "releaseDate": "2020-09-26",
  "rarity": "mythic"
 },
 {
  "id": "edgar-markov",
  "name": "Edgar Markov",
  "layout": "normal",
  "faces": [
   {
    "name": "Edgar Markov",
    "manaCost": "{3}{R}{W}{B}",
    "typeLine": "Legendary Creature — Vampire Knight",
    "oracle": "Eminence — Whenever you cast another Vampire spell, if Edgar Markov is in the command zone or on the battlefield, create a 1/1 black Vampire creature token.\nFirst strike, haste\nWhenever Edgar Markov attacks, put a +1/+1 counter on each Vampire you control.",
    "colors": [
     "W",
     "B",
     "R"
    ],
    "power": "4",
    "toughness": "4"
   }
  ],
  "cmc": 6,
  "colorIdentity": [
   "W",
   "B",
   "R"
  ],
  "types": [
   "creature"
  ],
  "subtypes": [
   "Vampire",
   "Knight"
  ],
  "legendary": true,
  "legal": {
   "commander": "legal",
   "duelCommander": "legal"
  },
  "canBeCommander": true,
  "maxCopies": 1,
  "gameChanger": false,
  "bracketFlags": {
   "massLandDenial": false,
   "extraTurn": false,
   "chainedExtraTurn": false
  },
  "image": {
   "scryfallSet": "inr",
   "collectorNumber": "234"
  },
  "releaseDate": "2025-01-24",
  "rarity": "mythic",
  "bannedAsCommander": {
   "duelCommander": true
  }
 },
 {
  "id": "muldrotha-the-gravetide",
  "name": "Muldrotha, the Gravetide",
  "layout": "normal",
  "faces": [
   {
    "name": "Muldrotha, the Gravetide",
    "manaCost": "{3}{B}{G}{U}",
    "typeLine": "Legendary Creature — Elemental Avatar",
    "oracle": "During each of your turns, you may play a land and cast a permanent spell of each permanent type from your graveyard. (If a card has multiple permanent types, choose one as you play it.)",
    "colors": [
     "U",
     "B",
     "G"
    ],
    "power": "6",
    "toughness": "6"
   }
  ],
  "cmc": 6,
  "colorIdentity": [
   "U",
   "B",
   "G"
  ],
  "types": [
   "creature"
  ],
  "subtypes": [
   "Elemental",
   "Avatar"
  ],
  "legendary": true,
  "legal": {
   "commander": "legal",
   "duelCommander": "legal"
  },
  "canBeCommander": true,
  "maxCopies": 1,
  "gameChanger": false,
  "bracketFlags": {
   "massLandDenial": false,
   "extraTurn": false,
   "chainedExtraTurn": false
  },
  "image": {
   "scryfallSet": "ecc",
   "collectorNumber": "128"
  },
  "releaseDate": "2026-01-23",
  "rarity": "mythic"
 },
 {
  "id": "korvold-fae-cursed-king",
  "name": "Korvold, Fae-Cursed King",
  "layout": "normal",
  "faces": [
   {
    "name": "Korvold, Fae-Cursed King",
    "manaCost": "{2}{B}{R}{G}",
    "typeLine": "Legendary Creature — Dragon Noble",
    "oracle": "Flying\nWhenever Korvold, Fae-Cursed King enters or attacks, sacrifice another permanent.\nWhenever you sacrifice a permanent, put a +1/+1 counter on Korvold and draw a card.",
    "colors": [
     "B",
     "R",
     "G"
    ],
    "power": "4",
    "toughness": "4"
   }
  ],
  "cmc": 5,
  "colorIdentity": [
   "B",
   "R",
   "G"
  ],
  "types": [
   "creature"
  ],
  "subtypes": [
   "Dragon",
   "Noble"
  ],
  "legendary": true,
  "legal": {
   "commander": "legal",
   "duelCommander": "legal"
  },
  "canBeCommander": true,
  "maxCopies": 1,
  "gameChanger": false,
  "bracketFlags": {
   "massLandDenial": false,
   "extraTurn": false,
   "chainedExtraTurn": false
  },
  "image": {
   "scryfallSet": "eoc",
   "collectorNumber": "120"
  },
  "releaseDate": "2025-08-01",
  "rarity": "mythic"
 },
 {
  "id": "tymna-the-weaver",
  "name": "Tymna the Weaver",
  "layout": "normal",
  "faces": [
   {
    "name": "Tymna the Weaver",
    "manaCost": "{1}{W}{B}",
    "typeLine": "Legendary Creature — Human Cleric",
    "oracle": "Lifelink\nAt the beginning of each of your postcombat main phases, you may pay X life, where X is the number of opponents that were dealt combat damage this turn. If you do, draw X cards.\nPartner (You can have two commanders if both have partner.)",
    "colors": [
     "W",
     "B"
    ],
    "power": "2",
    "toughness": "2"
   }
  ],
  "cmc": 3,
  "colorIdentity": [
   "W",
   "B"
  ],
  "types": [
   "creature"
  ],
  "subtypes": [
   "Human",
   "Cleric"
  ],
  "legendary": true,
  "legal": {
   "commander": "legal",
   "duelCommander": "legal"
  },
  "canBeCommander": true,
  "maxCopies": 1,
  "gameChanger": false,
  "bracketFlags": {
   "massLandDenial": false,
   "extraTurn": false,
   "chainedExtraTurn": false
  },
  "partner": {
   "kind": "partner"
  },
  "image": {
   "scryfallSet": "c16",
   "collectorNumber": "48"
  },
  "releaseDate": "2026-01-01",
  "rarity": "rare"
 },
 {
  "id": "thrasios-triton-hero",
  "name": "Thrasios, Triton Hero",
  "layout": "normal",
  "faces": [
   {
    "name": "Thrasios, Triton Hero",
    "manaCost": "{G}{U}",
    "typeLine": "Legendary Creature — Merfolk Wizard",
    "oracle": "{4}: Scry 1, then reveal the top card of your library. If it's a land card, put it onto the battlefield tapped. Otherwise, draw a card.\nPartner (You can have two commanders if both have partner.)",
    "colors": [
     "U",
     "G"
    ],
    "power": "1",
    "toughness": "3"
   }
  ],
  "cmc": 2,
  "colorIdentity": [
   "U",
   "G"
  ],
  "types": [
   "creature"
  ],
  "subtypes": [
   "Merfolk",
   "Wizard"
  ],
  "legendary": true,
  "legal": {
   "commander": "legal",
   "duelCommander": "legal"
  },
  "canBeCommander": true,
  "maxCopies": 1,
  "gameChanger": false,
  "bracketFlags": {
   "massLandDenial": false,
   "extraTurn": false,
   "chainedExtraTurn": false
  },
  "partner": {
   "kind": "partner"
  },
  "image": {
   "scryfallSet": "c16",
   "collectorNumber": "46"
  },
  "releaseDate": "2025-06-13",
  "rarity": "rare"
 },
 {
  "id": "kraum-ludevic-s-opus",
  "name": "Kraum, Ludevic's Opus",
  "layout": "normal",
  "faces": [
   {
    "name": "Kraum, Ludevic's Opus",
    "manaCost": "{3}{U}{R}",
    "typeLine": "Legendary Creature — Zombie Horror",
    "oracle": "Flying, haste\nWhenever an opponent casts their second spell each turn, draw a card.\nPartner (You can have two commanders if both have partner.)",
    "colors": [
     "U",
     "R"
    ],
    "power": "4",
    "toughness": "4"
   }
  ],
  "cmc": 5,
  "colorIdentity": [
   "U",
   "R"
  ],
  "types": [
   "creature"
  ],
  "subtypes": [
   "Zombie",
   "Horror"
  ],
  "legendary": true,
  "legal": {
   "commander": "legal",
   "duelCommander": "legal"
  },
  "canBeCommander": true,
  "maxCopies": 1,
  "gameChanger": false,
  "bracketFlags": {
   "massLandDenial": false,
   "extraTurn": false,
   "chainedExtraTurn": false
  },
  "partner": {
   "kind": "partner"
  },
  "image": {
   "scryfallSet": "c16",
   "collectorNumber": "34"
  },
  "releaseDate": "2025-06-13",
  "rarity": "rare"
 },
 {
  "id": "kenrith-the-returned-king",
  "name": "Kenrith, the Returned King",
  "layout": "normal",
  "faces": [
   {
    "name": "Kenrith, the Returned King",
    "manaCost": "{4}{W}",
    "typeLine": "Legendary Creature — Human Noble",
    "oracle": "{R}: All creatures gain trample and haste until end of turn.\n{1}{G}: Put a +1/+1 counter on target creature.\n{2}{W}: Target player gains 5 life.\n{3}{U}: Target player draws a card.\n{4}{B}: Put target creature card from a graveyard onto the battlefield under its owner's control.",
    "colors": [
     "W"
    ],
    "power": "5",
    "toughness": "5"
   }
  ],
  "cmc": 5,
  "colorIdentity": [
   "W",
   "U",
   "B",
   "R",
   "G"
  ],
  "types": [
   "creature"
  ],
  "subtypes": [
   "Human",
   "Noble"
  ],
  "legendary": true,
  "legal": {
   "commander": "legal",
   "duelCommander": "legal"
  },
  "canBeCommander": true,
  "maxCopies": 1,
  "gameChanger": false,
  "bracketFlags": {
   "massLandDenial": false,
   "extraTurn": false,
   "chainedExtraTurn": false
  },
  "image": {
   "scryfallSet": "ltc",
   "collectorNumber": "515"
  },
  "releaseDate": "2026-11-13",
  "rarity": "mythic"
 },
 {
  "id": "yuriko-the-tiger-s-shadow",
  "name": "Yuriko, the Tiger's Shadow",
  "layout": "normal",
  "faces": [
   {
    "name": "Yuriko, the Tiger's Shadow",
    "manaCost": "{1}{U}{B}",
    "typeLine": "Legendary Creature — Human Ninja",
    "oracle": "Commander ninjutsu {U}{B} ({U}{B}, Return an unblocked attacker you control to hand: Put this card onto the battlefield from your hand or the command zone tapped and attacking.)\nWhenever a Ninja you control deals combat damage to a player, reveal the top card of your library and put that card into your hand. Each opponent loses life equal to that card's mana value.",
    "colors": [
     "U",
     "B"
    ],
    "power": "1",
    "toughness": "3"
   }
  ],
  "cmc": 3,
  "colorIdentity": [
   "U",
   "B"
  ],
  "types": [
   "creature"
  ],
  "subtypes": [
   "Human",
   "Ninja"
  ],
  "legendary": true,
  "legal": {
   "commander": "legal",
   "duelCommander": "legal"
  },
  "canBeCommander": true,
  "maxCopies": 1,
  "gameChanger": false,
  "bracketFlags": {
   "massLandDenial": false,
   "extraTurn": false,
   "chainedExtraTurn": false
  },
  "image": {
   "scryfallSet": "cmm",
   "collectorNumber": "364"
  },
  "releaseDate": "2025-06-13",
  "rarity": "rare",
  "bannedAsCommander": {
   "duelCommander": true
  }
 },
 {
  "id": "mana-crypt",
  "name": "Mana Crypt",
  "layout": "normal",
  "faces": [
   {
    "name": "Mana Crypt",
    "manaCost": "{0}",
    "typeLine": "Artifact",
    "oracle": "At the beginning of your upkeep, flip a coin. If you lose the flip, Mana Crypt deals 3 damage to you.\n{T}: Add {C}{C}.",
    "colors": []
   }
  ],
  "cmc": 0,
  "colorIdentity": [],
  "types": [
   "artifact"
  ],
  "subtypes": [],
  "legendary": false,
  "legal": {
   "commander": "banned",
   "duelCommander": "banned"
  },
  "canBeCommander": false,
  "maxCopies": 1,
  "gameChanger": false,
  "bracketFlags": {
   "massLandDenial": false,
   "extraTurn": false,
   "chainedExtraTurn": false
  },
  "image": {
   "scryfallSet": "2xm",
   "collectorNumber": "270"
  },
  "releaseDate": "2023-11-17",
  "rarity": "mythic"
 },
 {
  "id": "demonic-tutor",
  "name": "Demonic Tutor",
  "layout": "normal",
  "faces": [
   {
    "name": "Demonic Tutor",
    "manaCost": "{1}{B}",
    "typeLine": "Sorcery",
    "oracle": "Search your library for a card, put that card into your hand, then shuffle.",
    "colors": [
     "B"
    ]
   }
  ],
  "cmc": 2,
  "colorIdentity": [
   "B"
  ],
  "types": [
   "sorcery"
  ],
  "subtypes": [],
  "legendary": false,
  "legal": {
   "commander": "legal",
   "duelCommander": "legal"
  },
  "canBeCommander": false,
  "maxCopies": 1,
  "gameChanger": true,
  "bracketFlags": {
   "massLandDenial": false,
   "extraTurn": false,
   "chainedExtraTurn": false
  },
  "image": {
   "scryfallSet": "cmm",
   "collectorNumber": "150"
  },
  "releaseDate": "2023-08-04",
  "rarity": "mythic"
 },
 {
  "id": "birds-of-paradise",
  "name": "Birds of Paradise",
  "layout": "normal",
  "faces": [
   {
    "name": "Birds of Paradise",
    "manaCost": "{G}",
    "typeLine": "Creature — Bird",
    "oracle": "Flying\n{T}: Add one mana of any color.",
    "colors": [
     "G"
    ],
    "power": "0",
    "toughness": "1"
   }
  ],
  "cmc": 1,
  "colorIdentity": [
   "G"
  ],
  "types": [
   "creature"
  ],
  "subtypes": [
   "Bird"
  ],
  "legendary": false,
  "legal": {
   "commander": "legal",
   "duelCommander": "legal"
  },
  "canBeCommander": false,
  "maxCopies": 1,
  "gameChanger": false,
  "bracketFlags": {
   "massLandDenial": false,
   "extraTurn": false,
   "chainedExtraTurn": false
  },
  "image": {
   "scryfallSet": "msc",
   "collectorNumber": "170"
  },
  "releaseDate": "2026-09-02",
  "rarity": "rare"
 },
 {
  "id": "eternal-witness",
  "name": "Eternal Witness",
  "layout": "normal",
  "faces": [
   {
    "name": "Eternal Witness",
    "manaCost": "{1}{G}{G}",
    "typeLine": "Creature — Human Shaman",
    "oracle": "When Eternal Witness enters, you may return target card from your graveyard to your hand.",
    "colors": [
     "G"
    ],
    "power": "2",
    "toughness": "1"
   }
  ],
  "cmc": 3,
  "colorIdentity": [
   "G"
  ],
  "types": [
   "creature"
  ],
  "subtypes": [
   "Human",
   "Shaman"
  ],
  "legendary": false,
  "legal": {
   "commander": "legal",
   "duelCommander": "legal"
  },
  "canBeCommander": false,
  "maxCopies": 1,
  "gameChanger": false,
  "bracketFlags": {
   "massLandDenial": false,
   "extraTurn": false,
   "chainedExtraTurn": false
  },
  "image": {
   "scryfallSet": "m3c",
   "collectorNumber": "227"
  },
  "releaseDate": "2024-06-14",
  "rarity": "uncommon"
 },
 {
  "id": "wrath-of-god",
  "name": "Wrath of God",
  "layout": "normal",
  "faces": [
   {
    "name": "Wrath of God",
    "manaCost": "{2}{W}{W}",
    "typeLine": "Sorcery",
    "oracle": "Destroy all creatures. They can't be regenerated.",
    "colors": [
     "W"
    ]
   }
  ],
  "cmc": 4,
  "colorIdentity": [
   "W"
  ],
  "types": [
   "sorcery"
  ],
  "subtypes": [],
  "legendary": false,
  "legal": {
   "commander": "legal",
   "duelCommander": "legal"
  },
  "canBeCommander": false,
  "maxCopies": 1,
  "gameChanger": false,
  "bracketFlags": {
   "massLandDenial": false,
   "extraTurn": false,
   "chainedExtraTurn": false
  },
  "image": {
   "scryfallSet": "trc",
   "collectorNumber": "246"
  },
  "releaseDate": "2026-11-13",
  "rarity": "rare"
 },
 {
  "id": "doom-blade",
  "name": "Doom Blade",
  "layout": "normal",
  "faces": [
   {
    "name": "Doom Blade",
    "manaCost": "{1}{B}",
    "typeLine": "Instant",
    "oracle": "Destroy target nonblack creature.",
    "colors": [
     "B"
    ]
   }
  ],
  "cmc": 2,
  "colorIdentity": [
   "B"
  ],
  "types": [
   "instant"
  ],
  "subtypes": [],
  "legendary": false,
  "legal": {
   "commander": "legal",
   "duelCommander": "legal"
  },
  "canBeCommander": false,
  "maxCopies": 1,
  "gameChanger": false,
  "bracketFlags": {
   "massLandDenial": false,
   "extraTurn": false,
   "chainedExtraTurn": false
  },
  "image": {
   "scryfallSet": "msc",
   "collectorNumber": "576"
  },
  "releaseDate": "2026-06-26",
  "rarity": "uncommon"
 },
 {
  "id": "rampant-growth",
  "name": "Rampant Growth",
  "layout": "normal",
  "faces": [
   {
    "name": "Rampant Growth",
    "manaCost": "{1}{G}",
    "typeLine": "Sorcery",
    "oracle": "Search your library for a basic land card, put that card onto the battlefield tapped, then shuffle.",
    "colors": [
     "G"
    ]
   }
  ],
  "cmc": 2,
  "colorIdentity": [
   "G"
  ],
  "types": [
   "sorcery"
  ],
  "subtypes": [],
  "legendary": false,
  "legal": {
   "commander": "legal",
   "duelCommander": "legal"
  },
  "canBeCommander": false,
  "maxCopies": 1,
  "gameChanger": false,
  "bracketFlags": {
   "massLandDenial": false,
   "extraTurn": false,
   "chainedExtraTurn": false
  },
  "image": {
   "scryfallSet": "trc",
   "collectorNumber": "468"
  },
  "releaseDate": "2026-11-13",
  "rarity": "common"
 },
 {
  "id": "kodama-s-reach",
  "name": "Kodama's Reach",
  "layout": "normal",
  "faces": [
   {
    "name": "Kodama's Reach",
    "manaCost": "{2}{G}",
    "typeLine": "Sorcery — Arcane",
    "oracle": "Search your library for up to two basic land cards, reveal those cards, put one onto the battlefield tapped and the other into your hand, then shuffle.",
    "colors": [
     "G"
    ]
   }
  ],
  "cmc": 3,
  "colorIdentity": [
   "G"
  ],
  "types": [
   "sorcery"
  ],
  "subtypes": [
   "Arcane"
  ],
  "legendary": false,
  "legal": {
   "commander": "legal",
   "duelCommander": "legal"
  },
  "canBeCommander": false,
  "maxCopies": 1,
  "gameChanger": false,
  "bracketFlags": {
   "massLandDenial": false,
   "extraTurn": false,
   "chainedExtraTurn": false
  },
  "image": {
   "scryfallSet": "ecc",
   "collectorNumber": "113"
  },
  "releaseDate": "2026-01-23",
  "rarity": "common"
 },
 {
  "id": "lightning-greaves",
  "name": "Lightning Greaves",
  "layout": "normal",
  "faces": [
   {
    "name": "Lightning Greaves",
    "manaCost": "{2}",
    "typeLine": "Artifact — Equipment",
    "oracle": "Equipped creature has haste and shroud. (It can't be the target of spells or abilities.)\nEquip {0}",
    "colors": []
   }
  ],
  "cmc": 2,
  "colorIdentity": [],
  "types": [
   "artifact"
  ],
  "subtypes": [
   "Equipment"
  ],
  "legendary": false,
  "legal": {
   "commander": "legal",
   "duelCommander": "legal"
  },
  "canBeCommander": false,
  "maxCopies": 1,
  "gameChanger": false,
  "bracketFlags": {
   "massLandDenial": false,
   "extraTurn": false,
   "chainedExtraTurn": false
  },
  "image": {
   "scryfallSet": "trc",
   "collectorNumber": "496"
  },
  "releaseDate": "2026-11-13",
  "rarity": "uncommon"
 },
 {
  "id": "swiftfoot-boots",
  "name": "Swiftfoot Boots",
  "layout": "normal",
  "faces": [
   {
    "name": "Swiftfoot Boots",
    "manaCost": "{2}",
    "typeLine": "Artifact — Equipment",
    "oracle": "Equipped creature has hexproof and haste.\nEquip {1}",
    "colors": []
   }
  ],
  "cmc": 2,
  "colorIdentity": [],
  "types": [
   "artifact"
  ],
  "subtypes": [
   "Equipment"
  ],
  "legendary": false,
  "legal": {
   "commander": "legal",
   "duelCommander": "legal"
  },
  "canBeCommander": false,
  "maxCopies": 1,
  "gameChanger": false,
  "bracketFlags": {
   "massLandDenial": false,
   "extraTurn": false,
   "chainedExtraTurn": false
  },
  "image": {
   "scryfallSet": "trc",
   "collectorNumber": "501"
  },
  "releaseDate": "2026-11-13",
  "rarity": "uncommon"
 },
 {
  "id": "heroic-intervention",
  "name": "Heroic Intervention",
  "layout": "normal",
  "faces": [
   {
    "name": "Heroic Intervention",
    "manaCost": "{1}{G}",
    "typeLine": "Instant",
    "oracle": "Permanents you control gain hexproof and indestructible until end of turn.",
    "colors": [
     "G"
    ]
   }
  ],
  "cmc": 2,
  "colorIdentity": [
   "G"
  ],
  "types": [
   "instant"
  ],
  "subtypes": [],
  "legendary": false,
  "legal": {
   "commander": "legal",
   "duelCommander": "legal"
  },
  "canBeCommander": false,
  "maxCopies": 1,
  "gameChanger": false,
  "bracketFlags": {
   "massLandDenial": false,
   "extraTurn": false,
   "chainedExtraTurn": false
  },
  "image": {
   "scryfallSet": "trc",
   "collectorNumber": "303"
  },
  "releaseDate": "2026-11-13",
  "rarity": "rare"
 },
 {
  "id": "farseek",
  "name": "Farseek",
  "layout": "normal",
  "faces": [
   {
    "name": "Farseek",
    "manaCost": "{1}{G}",
    "typeLine": "Sorcery",
    "oracle": "Search your library for a Plains, Island, Swamp, or Mountain card, put it onto the battlefield tapped, then shuffle.",
    "colors": [
     "G"
    ]
   }
  ],
  "cmc": 2,
  "colorIdentity": [
   "G"
  ],
  "types": [
   "sorcery"
  ],
  "subtypes": [],
  "legendary": false,
  "legal": {
   "commander": "legal",
   "duelCommander": "legal"
  },
  "canBeCommander": false,
  "maxCopies": 1,
  "gameChanger": false,
  "bracketFlags": {
   "massLandDenial": false,
   "extraTurn": false,
   "chainedExtraTurn": false
  },
  "image": {
   "scryfallSet": "trc",
   "collectorNumber": "462"
  },
  "releaseDate": "2026-11-13",
  "rarity": "common"
 },
 {
  "id": "beast-within",
  "name": "Beast Within",
  "layout": "normal",
  "faces": [
   {
    "name": "Beast Within",
    "manaCost": "{2}{G}",
    "typeLine": "Instant",
    "oracle": "Destroy target permanent. Its controller creates a 3/3 green Beast creature token.",
    "colors": [
     "G"
    ]
   }
  ],
  "cmc": 3,
  "colorIdentity": [
   "G"
  ],
  "types": [
   "instant"
  ],
  "subtypes": [],
  "legendary": false,
  "legal": {
   "commander": "legal",
   "duelCommander": "legal"
  },
  "canBeCommander": false,
  "maxCopies": 1,
  "gameChanger": false,
  "bracketFlags": {
   "massLandDenial": false,
   "extraTurn": false,
   "chainedExtraTurn": false
  },
  "image": {
   "scryfallSet": "trc",
   "collectorNumber": "459"
  },
  "releaseDate": "2026-11-13",
  "rarity": "uncommon"
 },
 {
  "id": "blasphemous-act",
  "name": "Blasphemous Act",
  "layout": "normal",
  "faces": [
   {
    "name": "Blasphemous Act",
    "manaCost": "{8}{R}",
    "typeLine": "Sorcery",
    "oracle": "This spell costs {1} less to cast for each creature on the battlefield.\nBlasphemous Act deals 13 damage to each creature.",
    "colors": [
     "R"
    ]
   }
  ],
  "cmc": 9,
  "colorIdentity": [
   "R"
  ],
  "types": [
   "sorcery"
  ],
  "subtypes": [],
  "legendary": false,
  "legal": {
   "commander": "legal",
   "duelCommander": "legal"
  },
  "canBeCommander": false,
  "maxCopies": 1,
  "gameChanger": false,
  "bracketFlags": {
   "massLandDenial": false,
   "extraTurn": false,
   "chainedExtraTurn": false
  },
  "image": {
   "scryfallSet": "msc",
   "collectorNumber": "163"
  },
  "releaseDate": "2026-06-26",
  "rarity": "rare"
 },
 {
  "id": "harmonize",
  "name": "Harmonize",
  "layout": "normal",
  "faces": [
   {
    "name": "Harmonize",
    "manaCost": "{2}{G}{G}",
    "typeLine": "Sorcery",
    "oracle": "Draw three cards.",
    "colors": [
     "G"
    ]
   }
  ],
  "cmc": 4,
  "colorIdentity": [
   "G"
  ],
  "types": [
   "sorcery"
  ],
  "subtypes": [],
  "legendary": false,
  "legal": {
   "commander": "legal",
   "duelCommander": "legal"
  },
  "canBeCommander": false,
  "maxCopies": 1,
  "gameChanger": false,
  "bracketFlags": {
   "massLandDenial": false,
   "extraTurn": false,
   "chainedExtraTurn": false
  },
  "image": {
   "scryfallSet": "trc",
   "collectorNumber": "464"
  },
  "releaseDate": "2026-11-13",
  "rarity": "uncommon"
 },
 {
  "id": "sylvan-library",
  "name": "Sylvan Library",
  "layout": "normal",
  "faces": [
   {
    "name": "Sylvan Library",
    "manaCost": "{1}{G}",
    "typeLine": "Enchantment",
    "oracle": "At the beginning of your draw step, you may draw two additional cards. If you do, choose two cards in your hand drawn this turn. For each of those cards, pay 4 life or put the card on top of your library.",
    "colors": [
     "G"
    ]
   }
  ],
  "cmc": 2,
  "colorIdentity": [
   "G"
  ],
  "types": [
   "enchantment"
  ],
  "subtypes": [],
  "legendary": false,
  "legal": {
   "commander": "legal",
   "duelCommander": "legal"
  },
  "canBeCommander": false,
  "maxCopies": 1,
  "gameChanger": false,
  "bracketFlags": {
   "massLandDenial": false,
   "extraTurn": false,
   "chainedExtraTurn": false
  },
  "image": {
   "scryfallSet": "dmr",
   "collectorNumber": "179"
  },
  "releaseDate": "2023-11-17",
  "rarity": "mythic"
 },
 {
  "id": "esper-sentinel",
  "name": "Esper Sentinel",
  "layout": "normal",
  "faces": [
   {
    "name": "Esper Sentinel",
    "manaCost": "{W}",
    "typeLine": "Artifact Creature — Human Soldier",
    "oracle": "Whenever an opponent casts their first noncreature spell each turn, draw a card unless that player pays {X}, where X is Esper Sentinel's power.",
    "colors": [
     "W"
    ],
    "power": "1",
    "toughness": "1"
   }
  ],
  "cmc": 1,
  "colorIdentity": [
   "W"
  ],
  "types": [
   "artifact",
   "creature"
  ],
  "subtypes": [
   "Human",
   "Soldier"
  ],
  "legendary": false,
  "legal": {
   "commander": "legal",
   "duelCommander": "legal"
  },
  "canBeCommander": false,
  "maxCopies": 1,
  "gameChanger": false,
  "bracketFlags": {
   "massLandDenial": false,
   "extraTurn": false,
   "chainedExtraTurn": false
  },
  "image": {
   "scryfallSet": "h2r",
   "collectorNumber": "2"
  },
  "releaseDate": "2024-06-14",
  "rarity": "rare"
 },
 {
  "id": "mulldrifter",
  "name": "Mulldrifter",
  "layout": "normal",
  "faces": [
   {
    "name": "Mulldrifter",
    "manaCost": "{4}{U}",
    "typeLine": "Creature — Elemental",
    "oracle": "Flying\nWhen Mulldrifter enters, draw two cards.\nEvoke {2}{U} (You may cast this spell for its evoke cost. If you do, it's sacrificed when it enters.)",
    "colors": [
     "U"
    ],
    "power": "2",
    "toughness": "2"
   }
  ],
  "cmc": 5,
  "colorIdentity": [
   "U"
  ],
  "types": [
   "creature"
  ],
  "subtypes": [
   "Elemental"
  ],
  "legendary": false,
  "legal": {
   "commander": "legal",
   "duelCommander": "legal"
  },
  "canBeCommander": false,
  "maxCopies": 1,
  "gameChanger": false,
  "bracketFlags": {
   "massLandDenial": false,
   "extraTurn": false,
   "chainedExtraTurn": false
  },
  "image": {
   "scryfallSet": "ecc",
   "collectorNumber": "67"
  },
  "releaseDate": "2026-09-02",
  "rarity": "uncommon"
 },
 {
  "id": "oracle-of-mul-daya",
  "name": "Oracle of Mul Daya",
  "layout": "normal",
  "faces": [
   {
    "name": "Oracle of Mul Daya",
    "manaCost": "{3}{G}",
    "typeLine": "Creature — Elf Shaman",
    "oracle": "You may play an additional land on each of your turns.\nPlay with the top card of your library revealed.\nYou may play lands from the top of your library.",
    "colors": [
     "G"
    ],
    "power": "2",
    "toughness": "2"
   }
  ],
  "cmc": 4,
  "colorIdentity": [
   "G"
  ],
  "types": [
   "creature"
  ],
  "subtypes": [
   "Elf",
   "Shaman"
  ],
  "legendary": false,
  "legal": {
   "commander": "legal",
   "duelCommander": "legal"
  },
  "canBeCommander": false,
  "maxCopies": 1,
  "gameChanger": false,
  "bracketFlags": {
   "massLandDenial": false,
   "extraTurn": false,
   "chainedExtraTurn": false
  },
  "image": {
   "scryfallSet": "eoc",
   "collectorNumber": "102"
  },
  "releaseDate": "2025-08-01",
  "rarity": "rare"
 },
 {
  "id": "dockside-extortionist",
  "name": "Dockside Extortionist",
  "layout": "normal",
  "faces": [
   {
    "name": "Dockside Extortionist",
    "manaCost": "{1}{R}",
    "typeLine": "Creature — Goblin Pirate",
    "oracle": "When Dockside Extortionist enters, create X Treasure tokens, where X is the number of artifacts and enchantments your opponents control. (Treasure tokens are artifacts with \"{T}, Sacrifice this token: Add one mana of any color.\")",
    "colors": [
     "R"
    ],
    "power": "1",
    "toughness": "2"
   }
  ],
  "cmc": 2,
  "colorIdentity": [
   "R"
  ],
  "types": [
   "creature"
  ],
  "subtypes": [
   "Goblin",
   "Pirate"
  ],
  "legendary": false,
  "legal": {
   "commander": "banned",
   "duelCommander": "legal"
  },
  "canBeCommander": false,
  "maxCopies": 1,
  "gameChanger": false,
  "bracketFlags": {
   "massLandDenial": false,
   "extraTurn": false,
   "chainedExtraTurn": false
  },
  "image": {
   "scryfallSet": "tle",
   "collectorNumber": "28"
  },
  "releaseDate": "2025-11-21",
  "rarity": "mythic"
 },
 {
  "id": "jason-bright-glowing-prophet",
  "name": "Jason Bright, Glowing Prophet",
  "layout": "normal",
  "faces": [
   {
    "name": "Jason Bright, Glowing Prophet",
    "manaCost": "{2}{U}",
    "typeLine": "Legendary Creature — Zombie Mutant Advisor",
    "oracle": "Whenever a Zombie or Mutant you control dies, if its power was different from its base power, draw a card.\nCome Fly With Me — {2}, Sacrifice a creature: Put a +1/+1 counter on target creature you control. It gains flying until end of turn.",
    "colors": [
     "U"
    ],
    "power": "2",
    "toughness": "3"
   }
  ],
  "cmc": 3,
  "colorIdentity": [
   "U"
  ],
  "types": [
   "creature"
  ],
  "subtypes": [
   "Zombie",
   "Mutant",
   "Advisor"
  ],
  "legendary": true,
  "legal": {
   "commander": "legal",
   "duelCommander": "legal"
  },
  "canBeCommander": true,
  "maxCopies": 1,
  "gameChanger": false,
  "bracketFlags": {
   "massLandDenial": false,
   "extraTurn": false,
   "chainedExtraTurn": false
  },
  "image": {
   "scryfallSet": "pip",
   "collectorNumber": "32"
  },
  "releaseDate": "2024-03-08",
  "rarity": "rare"
 },
 {
  "id": "wilson-refined-grizzly",
  "name": "Wilson, Refined Grizzly",
  "layout": "normal",
  "faces": [
   {
    "name": "Wilson, Refined Grizzly",
    "manaCost": "{1}{G}",
    "typeLine": "Legendary Creature — Bear Warrior",
    "oracle": "This spell can't be countered.\nVigilance, reach, trample\nWard {2} (Whenever this creature becomes the target of a spell or ability an opponent controls, counter it unless that player pays {2}.)\nChoose a Background (You can have a Background as a second commander.)",
    "colors": [
     "G"
    ],
    "power": "2",
    "toughness": "2"
   }
  ],
  "cmc": 2,
  "colorIdentity": [
   "G"
  ],
  "types": [
   "creature"
  ],
  "subtypes": [
   "Bear",
   "Warrior"
  ],
  "legendary": true,
  "legal": {
   "commander": "legal",
   "duelCommander": "legal"
  },
  "canBeCommander": true,
  "maxCopies": 1,
  "gameChanger": false,
  "bracketFlags": {
   "massLandDenial": false,
   "extraTurn": false,
   "chainedExtraTurn": false
  },
  "partner": {
   "kind": "chooseBackground"
  },
  "image": {
   "scryfallSet": "clb",
   "collectorNumber": "261"
  },
  "releaseDate": "2022-06-10",
  "rarity": "uncommon"
 },
 {
  "id": "faerie-guidemother",
  "name": "Faerie Guidemother",
  "layout": "adventure",
  "faces": [
   {
    "name": "Faerie Guidemother",
    "manaCost": "{W}",
    "typeLine": "Creature — Faerie",
    "oracle": "Flying",
    "colors": [
     "W"
    ],
    "power": "1",
    "toughness": "1"
   },
   {
    "name": "Gift of the Fae",
    "manaCost": "{1}{W}",
    "typeLine": "Sorcery — Adventure",
    "oracle": "Target creature gets +2/+1 and gains flying until end of turn. (Then exile this card. You may cast the creature later from exile.)",
    "colors": [
     "W"
    ]
   }
  ],
  "cmc": 1,
  "colorIdentity": [
   "W"
  ],
  "types": [
   "creature"
  ],
  "subtypes": [
   "Faerie"
  ],
  "legendary": false,
  "legal": {
   "commander": "legal",
   "duelCommander": "legal"
  },
  "canBeCommander": false,
  "maxCopies": 1,
  "gameChanger": false,
  "bracketFlags": {
   "massLandDenial": false,
   "extraTurn": false,
   "chainedExtraTurn": false
  },
  "image": {
   "scryfallSet": "eld",
   "collectorNumber": "11"
  },
  "releaseDate": "2020-09-26",
  "rarity": "common"
 },
 {
  "id": "rograkh-son-of-rohgahh",
  "name": "Rograkh, Son of Rohgahh",
  "layout": "normal",
  "faces": [
   {
    "name": "Rograkh, Son of Rohgahh",
    "manaCost": "{0}",
    "typeLine": "Legendary Creature — Kobold Warrior",
    "oracle": "First strike, menace, trample\nPartner (You can have two commanders if both have partner.)",
    "colors": [
     "R"
    ],
    "power": "0",
    "toughness": "1"
   }
  ],
  "cmc": 0,
  "colorIdentity": [
   "R"
  ],
  "types": [
   "creature"
  ],
  "subtypes": [
   "Kobold",
   "Warrior"
  ],
  "legendary": true,
  "legal": {
   "commander": "legal",
   "duelCommander": "legal"
  },
  "canBeCommander": true,
  "maxCopies": 1,
  "gameChanger": false,
  "bracketFlags": {
   "massLandDenial": false,
   "extraTurn": false,
   "chainedExtraTurn": false
  },
  "partner": {
   "kind": "partner"
  },
  "image": {
   "scryfallSet": "cmr",
   "collectorNumber": "197"
  },
  "releaseDate": "2025-01-01",
  "rarity": "uncommon",
  "bannedAsCommander": {
   "duelCommander": true
  }
 },
 {
  "id": "ghalta-primal-hunger",
  "name": "Ghalta, Primal Hunger",
  "layout": "normal",
  "faces": [
   {
    "name": "Ghalta, Primal Hunger",
    "manaCost": "{10}{G}{G}",
    "typeLine": "Legendary Creature — Elder Dinosaur",
    "oracle": "This spell costs {X} less to cast, where X is the total power of creatures you control.\nTrample",
    "colors": [
     "G"
    ],
    "power": "12",
    "toughness": "12"
   }
  ],
  "cmc": 12,
  "colorIdentity": [
   "G"
  ],
  "types": [
   "creature"
  ],
  "subtypes": [
   "Elder",
   "Dinosaur"
  ],
  "legendary": true,
  "legal": {
   "commander": "legal",
   "duelCommander": "legal"
  },
  "canBeCommander": true,
  "maxCopies": 1,
  "gameChanger": false,
  "bracketFlags": {
   "massLandDenial": false,
   "extraTurn": false,
   "chainedExtraTurn": false
  },
  "image": {
   "scryfallSet": "fdc",
   "collectorNumber": "8"
  },
  "releaseDate": "2024-11-15",
  "rarity": "mythic"
 },
 {
  "id": "avacyn-angel-of-hope",
  "name": "Avacyn, Angel of Hope",
  "layout": "normal",
  "faces": [
   {
    "name": "Avacyn, Angel of Hope",
    "manaCost": "{5}{W}{W}{W}",
    "typeLine": "Legendary Creature — Angel",
    "oracle": "Flying, vigilance, indestructible\nOther permanents you control have indestructible.",
    "colors": [
     "W"
    ],
    "power": "8",
    "toughness": "8"
   }
  ],
  "cmc": 8,
  "colorIdentity": [
   "W"
  ],
  "types": [
   "creature"
  ],
  "subtypes": [
   "Angel"
  ],
  "legendary": true,
  "legal": {
   "commander": "legal",
   "duelCommander": "legal"
  },
  "canBeCommander": true,
  "maxCopies": 1,
  "gameChanger": false,
  "bracketFlags": {
   "massLandDenial": false,
   "extraTurn": false,
   "chainedExtraTurn": false
  },
  "image": {
   "scryfallSet": "cmm",
   "collectorNumber": "14"
  },
  "releaseDate": "2025-01-24",
  "rarity": "mythic"
 },
 {
  "id": "brainstorm",
  "name": "Brainstorm",
  "layout": "normal",
  "faces": [
   {
    "name": "Brainstorm",
    "manaCost": "{U}",
    "typeLine": "Instant",
    "oracle": "Draw three cards, then put two cards from your hand on top of your library in any order.",
    "colors": [
     "U"
    ]
   }
  ],
  "cmc": 1,
  "colorIdentity": [
   "U"
  ],
  "types": [
   "instant"
  ],
  "subtypes": [],
  "legendary": false,
  "legal": {
   "commander": "legal",
   "duelCommander": "legal"
  },
  "canBeCommander": false,
  "maxCopies": 1,
  "gameChanger": false,
  "bracketFlags": {
   "massLandDenial": false,
   "extraTurn": false,
   "chainedExtraTurn": false
  },
  "image": {
   "scryfallSet": "trc",
   "collectorNumber": "434"
  },
  "releaseDate": "2026-11-13",
  "rarity": "common"
 },
 {
  "id": "gaea-s-cradle",
  "name": "Gaea's Cradle",
  "layout": "normal",
  "faces": [
   {
    "name": "Gaea's Cradle",
    "manaCost": null,
    "typeLine": "Legendary Land",
    "oracle": "{T}: Add {G} for each creature you control.",
    "colors": []
   }
  ],
  "cmc": 0,
  "colorIdentity": [
   "G"
  ],
  "types": [
   "land"
  ],
  "subtypes": [],
  "legendary": true,
  "legal": {
   "commander": "legal",
   "duelCommander": "banned"
  },
  "canBeCommander": false,
  "maxCopies": 1,
  "gameChanger": true,
  "bracketFlags": {
   "massLandDenial": false,
   "extraTurn": false,
   "chainedExtraTurn": false
  },
  "image": {
   "scryfallSet": "usg",
   "collectorNumber": "321"
  },
  "releaseDate": "2011-01-01",
  "rarity": "rare"
 },
 {
  "id": "mox-diamond",
  "name": "Mox Diamond",
  "layout": "normal",
  "faces": [
   {
    "name": "Mox Diamond",
    "manaCost": "{0}",
    "typeLine": "Artifact",
    "oracle": "If Mox Diamond would enter, you may discard a land card instead. If you do, put Mox Diamond onto the battlefield. If you don't, put it into its owner's graveyard.\n{T}: Add one mana of any color.",
    "colors": []
   }
  ],
  "cmc": 0,
  "colorIdentity": [],
  "types": [
   "artifact"
  ],
  "subtypes": [],
  "legendary": false,
  "legal": {
   "commander": "legal",
   "duelCommander": "banned"
  },
  "canBeCommander": false,
  "maxCopies": 1,
  "gameChanger": true,
  "bracketFlags": {
   "massLandDenial": false,
   "extraTurn": false,
   "chainedExtraTurn": false
  },
  "image": {
   "scryfallSet": "sth",
   "collectorNumber": "138"
  },
  "releaseDate": "2010-08-27",
  "rarity": "rare"
 },
 {
  "id": "atraxa-grand-unifier",
  "name": "Atraxa, Grand Unifier",
  "layout": "normal",
  "faces": [
   {
    "name": "Atraxa, Grand Unifier",
    "manaCost": "{3}{G}{W}{U}{B}",
    "typeLine": "Legendary Creature — Phyrexian Angel",
    "oracle": "Flying, vigilance, deathtouch, lifelink\nWhen Atraxa, Grand Unifier enters, reveal the top ten cards of your library. For each card type, you may put a card of that type from among the revealed cards into your hand. Put the rest on the bottom of your library in a random order. (Artifact, battle, creature, enchantment, instant, kindred, land, planeswalker, and sorcery are card types.)",
    "colors": [
     "W",
     "U",
     "B",
     "G"
    ],
    "power": "7",
    "toughness": "7"
   }
  ],
  "cmc": 7,
  "colorIdentity": [
   "W",
   "U",
   "B",
   "G"
  ],
  "types": [
   "creature"
  ],
  "subtypes": [
   "Phyrexian",
   "Angel"
  ],
  "legendary": true,
  "legal": {
   "commander": "legal",
   "duelCommander": "legal"
  },
  "canBeCommander": true,
  "maxCopies": 1,
  "gameChanger": false,
  "bracketFlags": {
   "massLandDenial": false,
   "extraTurn": false,
   "chainedExtraTurn": false
  },
  "image": {
   "scryfallSet": "one",
   "collectorNumber": "196"
  },
  "releaseDate": "2025-06-13",
  "rarity": "mythic"
 },
 {
  "id": "esika-god-of-the-tree",
  "name": "Esika, God of the Tree",
  "layout": "modal_dfc",
  "faces": [
   {
    "name": "Esika, God of the Tree",
    "manaCost": "{1}{G}{G}",
    "typeLine": "Legendary Creature — God",
    "oracle": "Vigilance\n{T}: Add one mana of any color.\nOther legendary creatures you control have vigilance and \"{T}: Add one mana of any color.\"",
    "colors": [
     "G"
    ],
    "power": "1",
    "toughness": "4"
   },
   {
    "name": "The Prismatic Bridge",
    "manaCost": "{W}{U}{B}{R}{G}",
    "typeLine": "Legendary Enchantment",
    "oracle": "At the beginning of your upkeep, reveal cards from the top of your library until you reveal a creature or planeswalker card. Put that card onto the battlefield and the rest on the bottom of your library in a random order.",
    "colors": [
     "W",
     "U",
     "B",
     "R",
     "G"
    ]
   }
  ],
  "cmc": 3,
  "colorIdentity": [
   "W",
   "U",
   "B",
   "R",
   "G"
  ],
  "types": [
   "creature"
  ],
  "subtypes": [
   "God"
  ],
  "legendary": true,
  "legal": {
   "commander": "legal",
   "duelCommander": "legal"
  },
  "canBeCommander": true,
  "maxCopies": 1,
  "gameChanger": false,
  "bracketFlags": {
   "massLandDenial": false,
   "extraTurn": false,
   "chainedExtraTurn": false
  },
  "image": {
   "scryfallSet": "khm",
   "collectorNumber": "168"
  },
  "releaseDate": "2021-02-05",
  "rarity": "mythic"
 },
 {
  "id": "gisela-the-broken-blade",
  "name": "Gisela, the Broken Blade",
  "layout": "meld",
  "faces": [
   {
    "name": "Gisela, the Broken Blade",
    "manaCost": "{2}{W}{W}",
    "typeLine": "Legendary Creature — Angel Horror",
    "oracle": "Flying, first strike, lifelink\nAt the beginning of your end step, if you both own and control Gisela, the Broken Blade and a creature named Bruna, the Fading Light, exile them, then meld them into Brisela, Voice of Nightmares.",
    "colors": [
     "W"
    ],
    "power": "4",
    "toughness": "3"
   },
   {
    "name": "Brisela, Voice of Nightmares",
    "manaCost": null,
    "typeLine": "Legendary Creature — Eldrazi Angel",
    "oracle": "Flying, first strike, vigilance, lifelink\nYour opponents can't cast spells with mana value 3 or less.",
    "colors": [],
    "power": "9",
    "toughness": "10"
   }
  ],
  "cmc": 4,
  "colorIdentity": [
   "W"
  ],
  "types": [
   "creature"
  ],
  "subtypes": [
   "Angel",
   "Horror"
  ],
  "legendary": true,
  "legal": {
   "commander": "legal",
   "duelCommander": "legal"
  },
  "canBeCommander": true,
  "maxCopies": 1,
  "gameChanger": false,
  "bracketFlags": {
   "massLandDenial": false,
   "extraTurn": false,
   "chainedExtraTurn": false
  },
  "image": {
   "scryfallSet": "inr",
   "collectorNumber": "24"
  },
  "releaseDate": "2025-01-24",
  "rarity": "mythic"
 },
 {
  "id": "a-alrund-god-of-the-cosmos",
  "name": "A-Alrund, God of the Cosmos",
  "layout": "modal_dfc",
  "faces": [
   {
    "name": "A-Alrund, God of the Cosmos",
    "manaCost": "{3}{U}{U}",
    "typeLine": "Legendary Creature — God",
    "oracle": "Alrund gets +1/+1 for each card in your hand and each foretold card you own in exile.\nAt the beginning of your end step, choose a card type, then reveal the top three cards of your library. Put all cards of the chosen type revealed this way into your hand and the rest on the bottom of your library in any order.",
    "colors": [
     "U"
    ],
    "power": "1",
    "toughness": "1"
   },
   {
    "name": "A-Hakka, Whispering Raven",
    "manaCost": "{1}{U}",
    "typeLine": "Legendary Creature — Bird",
    "oracle": "Flying\nWhenever Hakka, Whispering Raven deals combat damage to a player, return it to its owner's hand, then scry 2.",
    "colors": [
     "U"
    ],
    "power": "3",
    "toughness": "3"
   }
  ],
  "cmc": 5,
  "colorIdentity": [
   "U"
  ],
  "types": [
   "creature"
  ],
  "subtypes": [
   "God"
  ],
  "legendary": true,
  "legal": {
   "commander": "not_legal",
   "duelCommander": "not_legal"
  },
  "canBeCommander": true,
  "maxCopies": 1,
  "gameChanger": false,
  "bracketFlags": {
   "massLandDenial": false,
   "extraTurn": false,
   "chainedExtraTurn": false
  },
  "image": {
   "scryfallSet": "khm",
   "collectorNumber": "A-40"
  },
  "releaseDate": "2021-02-05",
  "rarity": "mythic"
 },
 {
  "id": "a-rowan-scholar-of-sparks",
  "name": "A-Rowan, Scholar of Sparks",
  "layout": "modal_dfc",
  "faces": [
   {
    "name": "A-Rowan, Scholar of Sparks",
    "manaCost": "{2}{R}",
    "typeLine": "Legendary Planeswalker — Rowan",
    "oracle": "Instant and sorcery spells you cast cost {1} less to cast.\n+1: Rowan, Scholar of Sparks deals 1 damage to each opponent. If you've drawn three or more cards this turn, she deals 3 damage to each opponent instead.\n−5: You get an emblem with \"Whenever you cast an instant or sorcery spell, you may pay {2}. If you do, copy that spell. You may choose new targets for the copy.\"",
    "colors": [
     "R"
    ],
    "loyalty": "3"
   },
   {
    "name": "A-Will, Scholar of Frost",
    "manaCost": "{4}{U}",
    "typeLine": "Legendary Planeswalker — Will",
    "oracle": "Instant and sorcery spells you cast cost {1} less to cast.\n+1: Up to one target creature has base power and toughness 0/2 until your next turn.\n−3: Draw two cards.\n−8: Exile up to five target permanents. For each permanent exiled this way, its controller creates a 4/4 blue and red Elemental creature token.",
    "colors": [
     "U"
    ],
    "loyalty": "5"
   }
  ],
  "cmc": 3,
  "colorIdentity": [
   "U",
   "R"
  ],
  "types": [
   "planeswalker"
  ],
  "subtypes": [
   "Rowan"
  ],
  "legendary": true,
  "legal": {
   "commander": "not_legal",
   "duelCommander": "not_legal"
  },
  "canBeCommander": false,
  "maxCopies": 1,
  "gameChanger": false,
  "bracketFlags": {
   "massLandDenial": false,
   "extraTurn": false,
   "chainedExtraTurn": false
  },
  "image": {
   "scryfallSet": "stx",
   "collectorNumber": "A-156"
  },
  "releaseDate": "2021-04-23",
  "rarity": "mythic"
 }
] as ClientCard[];
