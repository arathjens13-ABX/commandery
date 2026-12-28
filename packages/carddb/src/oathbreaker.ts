export const OATHBREAKER_BANLIST_DATE = '2024-10-15';

const lines = (s: string): string[] => s.trim().split('\n').map((x) => x.trim());

export const OATHBREAKER_BANNED = lines(`
Ad Nauseam
Ancestral Recall
Balance
Biorhythm
Black Lotus
Channel
Chaos Orb
Dark Ritual
Doomsday
Emrakul, the Aeons Torn
Expropriate
Falling Star
Fastbond
Griselbrand
High Tide
Jeweled Lotus
Library of Alexandria
Limited Resources
Lion's Eye Diamond
Mana Crypt
Mana Geyser
Mana Vault
Mox Emerald
Mox Jet
Mox Pearl
Mox Ruby
Mox Sapphire
Natural Order
Painter's Servant
Primal Surge
Saheeli, the Gifted
Shahrazad
Sol Ring
Sundering Titan
Sylvan Primordial
Time Vault
Time Walk
Tinker
Tolarian Academy
Tooth and Nail
Trade Secrets
Upheaval
Yawgmoth's Bargain
`);

export const OATHBREAKER_BANNED_OTHER = lines(`
Amulet of Quoz
Bronze Tablet
Cleanse
Contract from Below
Crusade
Darkpact
Demonic Attorney
Imprison
Invoke Prejudice
Jeweled Bird
Jihad
Pradesh Gypsies
Rebirth
Stone-Throwing Devils
Tempest Efreet
Timmerian Fiends
`);
