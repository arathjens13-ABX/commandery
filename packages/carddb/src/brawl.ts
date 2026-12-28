// Disruptor Flute, Eye of Ugin
export const BRAWL_BANLIST_DATE = '2026-09-29';

export const BRAWL_MAX_SWAPS = 25;

const lines = (s: string): string[] => s.trim().split('\n').map((x) => x.trim());

export const BRAWL_NOT_ON_ARENA = new Set(lines(`
Ajani's Chosen
All Good Things . . .
Ancestral Recall
Angelic Arbiter
Black Lotus
Blowfly Infestation
Brawler's Plate
Bridge from Below
Exhume
Fa'adiyah Seer
Goblin Lore
Mausoleum Turnkey
Mox Emerald
Mox Jet
Mox Pearl
Mox Ruby
Mox Sapphire
Muraganda Petroglyphs
Read the Runes
Rite of Flame
Scourge of Nel Toth
Scrounging Bandar
Sol Ring
Soul of New Phyrexia
Stonybrook Schoolmaster
Storm Crow
Thieving Magpie
Time Walk
Timetwister
Tropical Island
`));

export const BRAWL_ALSO_ON_ARENA = new Set(lines(`
Badgey, Malicious Glitch
Baloth Prime
Battle of Wolf 359
Benjamin Sisko, Besieged
Bio-Asset Allocator
Blightsteel Colossus
Borg Queen, Perfection Manifest
Boseiju, Who Shelters All
Breaking // Entering
Captain Janeway, Endgame
Captain Kirk, Boldly Going
Ceti Eel
Commander Spock
Commander William Riker
Cryogenic Stasis
Data, Exploring Humanity
Deceiver Exarch
Defense Force Aggressor
Direct Hit
Disruptor Pistol
Evasive Maneuvers
Exocomp
Fight for the Throne
Gin'tak Charge
Gorn Captain
Gravecrawler
Grilka, Widowed Warrior
Guardian Scalelord
Gumato
Head of Security
Heart-Shaped Herb
Hero of Bladehold
Hexdrinker
Jacked Rabbit
Jean-Luc Picard, Luminary
Kiki-Jiki, Mirror Breaker
King Solomon's Frogs
Kirk, Enterprising Captain
Klingon Strike Force
Kolinahr Priest
Kor, Cause of Vengeance
Kruge, Genesis Seeker
La Forge, Perceptive Engineer
Locutus of Borg
Lose Focus
M'Baku, Jabari Chieftain
McCoy, Not a Bricklayer
Mek'leth Berserker
Nakia, Wakandan Operative
Nature's Lore
Occult Epiphany
Okoye, Mighty and Adored
Operations Officer
Pelia, Immortal Innovator
Picard, Steadfast Captain
Qasali Pridemage
Queen Mother Ramonda
Scion of Draco
Shuttle Crew
Sickbay Orderly
Sorin Markov
Spirit of the Hearth
Spock, Logical Choice
Starfleet Crew
Starship Enterprise
T'Chaka, Venerable King
T'Pol, Vulcan Representative
Talarian Hook Spider
Tenacious Tosk
The Borg Queen
The Spear of Bashenga
Through the Breach
Tidehollow Sculler
Trelane, Squire of Gothos
Warship Flight Crew
Will Riker, Assuming Command
Worf, Chief Tactical Officer
Worf, Defiant Commander
`));
