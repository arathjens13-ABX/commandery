// The Duel Commander banlist of https://www.duelcommander.org/banlist/ ("Last Updated: November 30, 2026", read 2026-12-26).
// Kept here because the Forge data is pinned to a commit and lags behind the announcements, which come about every two months.
// To update: change the two lists and the date, run `npm run build:cards`, and check the counts in packages/carddb/test/duel.test.ts.
// Conspiracies, attractions, stickers, silver-border and digital-only cards are not legal in any format here, so they need no entry.
export const DUEL_BANLIST_DATE = '2026-11-30';

const lines = (s: string): string[] => s.trim().split('\n').map((x) => x.trim());

export const DUEL_BANNED = lines(`
Ancestral Recall
Ancient Tomb
Back to Basics
Balance
Bazaar of Baghdad
Black Lotus
Blood Moon
Capture of Jingzhou
Cavern of Souls
Channel
Chrome Mox
Comet, Stellar Pup
Dark Ritual
Deadly Rollick
Deflecting Swat
Dig Through Time
Emrakul, the Aeons Torn
Entomb
Fastbond
Field of the Dead
Fierce Guardianship
Flawless Maneuver
Food Chain
Force of Will
Gaea's Cradle
Genesis Storm
Gifts Ungiven
Grim Monolith
Hermit Druid
Humility
Imperial Seal
Invert Polarity
Jeweled Lotus
Karakas
Library of Alexandria
Lion's Eye Diamond
Lotus Petal
Maddening Hex
Mana Crypt
Mana Drain
Mana Vault
Mishra's Workshop
Mox Amber
Mox Diamond
Mox Emerald
Mox Jet
Mox Opal
Mox Pearl
Mox Ruby
Mox Sapphire
Mystical Tutor
Nadu, Winged Wisdom
Natural Order
Oath of Druids
Price of Progress
Protean Hulk
Ragavan, Nimble Pilferer
Rain of Filth
Reanimate
Scapeshift
Sensei's Divining Top
Serra's Sanctum
Sol Ring
Strip Mine
Temporal Manipulation
Thassa's Oracle
The One Ring
The Tabernacle at Pendrell Vale
Time Vault
Time Walk
Time Warp
Timetwister
Tinker
Tolarian Academy
Treasure Cruise
Underworld Breach
Vampiric Tutor
Wasteland
White Plume Adventurer
`);

/** Banned for what they are (offensive cards, ante, dexterity, subgames), not for their strength. */
export const DUEL_BANNED_OTHER = lines(`
Amulet of Quoz
Bronze Tablet
Chaos Orb
Cleanse
Contract from Below
Crusade
Darkpact
Demonic Attorney
Falling Star
Imprison
Invoke Prejudice
Jeweled Bird
Jihad
Pradesh Gypsies
Rebirth
Shahrazad
Stone-Throwing Devils
Tempest Efreet
Timmerian Fiends
`);

/** Legal in the 99, but not as your commander. */
export const DUEL_BANNED_AS_COMMANDER = lines(`
Ajani, Nacatl Pariah
Arahbo, Roar of the World
Derevi, Empyrial Tactician
Dihada, Binder of Wills
Edgar Markov
Edric, Spymaster of Trest
Eris, Roar of the Storm
Ezio Auditore da Firenze
Hogaak, Arisen Necropolis
Inalla, Archmage Ritualist
Krark, the Thumbless
Lumra, Bellow of the Woods
Minsc & Boo, Timeless Heroes
Old Stickfingers
Oloro, Ageless Ascetic
Omnath, Locus of Creation
Prime Speaker Vannifar
Raffine, Scheming Seer
Rograkh, Son of Rohgahh
Shorikai, Genesis Engine
Spider-Man 2099
Tamiyo, Inquisitive Student
The Fantasticar
Urza, Lord High Artificer
Vial Smasher the Fierce
Yuriko, the Tiger's Shadow
`);
