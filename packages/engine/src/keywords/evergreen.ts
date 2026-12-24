// Keywords whose rules are implemented directly by the engine core (combat, targeting, casting, damage...).
import { registerKeyword } from '../registry.js';

const PASSIVE = [
  'Flying', 'Reach', 'Trample', 'Vigilance', 'Haste', 'Defender', 'First Strike', 'Double Strike', 'Deathtouch', 'Lifelink', 'Menace', 'Indestructible', 'Hexproof', 'Shroud',
  'Flash', 'Protection', 'Infect', 'Wither', 'Fear', 'Intimidate', 'Shadow', 'Landwalk', 'Skulk', 'Horsemanship', 'Devoid', 'Changeling', 'Partner', 'Partner with',
  // a companion only matters for deck building; in the 99 (or as commander) it does nothing
  'Companion',
  'Friends forever', 'Starting intensity', 'Choose a Background', "Doctor's companion", 'Enchant', 'Kicker', 'Multikicker', 'Flashback', 'Toxic', 'Unblockable', 'Cumulative upkeep:no',
  'Daybound', 'Nightbound', 'Ascend', 'Storied',
  'Plainswalk', 'Islandwalk', 'Swampwalk', 'Mountainwalk', 'Forestwalk', 'Snow landwalk',
];
for (const k of PASSIVE) registerKeyword(k, { passive: true });
