// The Oathbreaker banlist of https://oathbreakermtg.org/banned-list/ ("last updated 10/15/2024", read 2026-12-26; the committee's posts of
// July 2025 and February 2026 changed nothing). Kept here because Forge's copy still has cards that were unbanned since.
// To update: change the list and the date, run `npm run build:cards`, and check packages/carddb/test/formats.test.ts.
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

/** Banned for what they are: ante, and the cards Wizards removed as offensive. (Stickers, Attractions and conspiracies are banned too, but not legal in any format here.) */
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
