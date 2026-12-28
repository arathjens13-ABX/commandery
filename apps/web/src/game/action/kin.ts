import type { CardView } from '@commandery/shared';
import { elementOf, type Element } from './fx';

export const WAYS = ['breath', 'arrows', 'shots', 'spell', 'light', 'shade', 'venom', 'claws', 'quake', 'wave', 'roots', 'mob', 'swarm', 'blades'] as const;
export type Way = (typeof WAYS)[number];

// First match wins.
const KINDS: [Way, string][] = [
  ['breath', 'Dragon Drake Hydra Phoenix Hellion Salamander Chimera Manticore'],
  ['light', 'Angel God Archon Demigod Unicorn Pegasus Kirin Lammasu Praetor'],
  ['wave', 'Kraken Leviathan Octopus Whale Serpent Fish Shark Crab Turtle Jellyfish Squid Homarid Starfish Nautilus Trilobite Lobster Frog Otter Siren Seal Sponge'],
  ['venom', 'Snake Spider Scorpion Basilisk Gorgon Leech Cockatrice Lamia Pest Slug Ooze Worm Licid'],
  ['quake', 'Giant Golem Ogre Troll Cyclops Elephant Rhino Wurm Wall Juggernaut Minotaur Ox Boar Horse Hippo Orgg Mammoth Camel Yeti Beholder Gargoyle Lhurgoyf Atog Bison Aurochs Goat Mount Dreadnought'],
  ['roots', 'Treefolk Plant Dryad Fungus Saproling Ouphe Nymph Brushwagg Food'],
  ['mob', 'Goblin Kobold Gremlin Kithkin Halfling Monkey Imp Toy'],
  ['swarm', 'Insect Bat Sliver Drone Thrull Tyranid Mite Myr'],
  ['shade', 'Demon Zombie Horror Skeleton Nightmare Shade Specter Wraith Devil Eldrazi Spirit Vampire Nightstalker Dauthi Phyrexian Avatar Hag Scarecrow Nephilim Aetherborn'],
  ['claws', 'Rat Squirrel Mouse Rabbit Raccoon Cat Wolf Dog Bear Beast Dinosaur Werewolf Fox Lizard Bird Griffin Hippogriff Hyena Crocodile Jackal Ape Kavu Badger Wolverine Elk Antelope Gnoll Harpy Mutant Pangolin Mongoose Sphinx'],
  ['shots', 'Thopter Robot Pilot Officer Borg Necron Astartes Dalek Cyberman Klingon Romulan Construct Gnome Alien Pirate Rigger Killbot Android Synth Servo Vehicle Assembly-Worker'],
  ['arrows', 'Archer Ranger Scout'],
  ['spell', 'Faerie Wizard Shaman Warlock Sorcerer Spellshaper Djinn Efreet Illusion Homunculus Vedalken Moonfolk Doctor Scientist Artificer Advisor Bard Weird'],
  ['roots', 'Druid'],
  ['light', 'Cleric Monk Kor'],
  ['blades', 'Human Warrior Soldier Knight Rogue Ninja Samurai Berserker Barbarian Assassin Mercenary Dwarf Orc Minion Rebel Hero Villain Noble Citizen Merfolk Centaur Satyr'],
  ['arrows', 'Elf'],
];
const OF = new Map<string, [number, Way]>();
KINDS.forEach(([way, all], i) => { for (const t of all.split(' ')) if (!OF.has(t)) OF.set(t, [i, way]); });
const ELEMENTAL: Record<Element, Way> = { R: 'breath', U: 'wave', G: 'roots', B: 'shade', W: 'light', M: 'quake' };

export function wayOf(o: CardView | undefined): Way {
  const types = o?.subtypes ?? [];
  const best = types.flatMap((t) => { const k = OF.get(t); return k ? [k] : []; }).sort((a, b) => a[0] - b[0])[0];
  const merfolk = types.includes('Merfolk') && (!best || best[1] === 'blades');
  if (merfolk) return 'wave';
  if (types.some((t) => t === 'Elemental' || t === 'Incarnation') && (!best || best[0] > 8)) return ELEMENTAL[elementOf(o)];
  if (best) return best[1];
  if (o?.keywords.includes('Reach')) return 'arrows';
  return (o?.power ?? 0) >= 5 ? 'quake' : 'claws';
}

const MELEE: readonly Way[] = ['claws', 'blades', 'venom', 'quake'];
export const isRanged = (o: CardView | undefined): boolean => !MELEE.includes(wayOf(o));

export const SPECIAL: Record<Way, string> = {
  breath: 'Breath', arrows: 'Arrow storm', shots: 'Rapid fire', spell: 'Spell burst', light: 'Holy light', shade: 'Dark grasp', venom: 'Venom bite',
  claws: 'Claw swipe', quake: 'Ground slam', wave: 'Tidal wave', roots: 'Strangling vines', mob: 'Torch barrage', swarm: 'Swarm', blades: 'Blade cross',
};
export const NOISE: Record<Exclude<Way, 'breath'>, readonly string[]> = {
  arrows: ['Thwip!', 'Twang!'], shots: ['Blam!', 'Zap!'], spell: ['Fzzt!', 'Zzap!'], light: ['Shiing!', 'Fwaash!'], shade: ['Skrrk!', 'Shlorp!'], venom: ['Chomp!', 'Hisss!'],
  claws: ['Slash!', 'Rrrip!'], quake: ['Krakoom!', 'Thoom!'], wave: ['Splash!', 'Whoosh!'], roots: ['Snap!', 'Creak!'], mob: ['Kaboom!', 'Bonk!'], swarm: ['Bzzzt!', 'Skitter!'], blades: ['Shing!', 'Klang!'],
};
