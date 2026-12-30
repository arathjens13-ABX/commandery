export const SOUND_SETS = ['table', 'spell', 'arcade'] as const;
export type SoundSet = (typeof SOUND_SETS)[number];
export const isSoundSet = (x: unknown): x is SoundSet => (SOUND_SETS as readonly unknown[]).includes(x);

export const SET_INFO: Record<SoundSet, { name: string; what: string }> = {
  table: { name: 'Tabletop', what: 'Cards, wood, dice and tokens, as if you sat around a real table.' },
  spell: { name: 'Spellbook', what: 'Drums, harp, bells and magic, with some echo.' },
  arcade: { name: 'Arcade', what: 'Short beeps and blips from an old game console.' },
};

export const SOUNDS = {
  draw: 'Draw a card', shuffle: 'Shuffle', land: 'Play a land', tap: 'Tap', untap: 'Untap everything',
  castW: 'Cast a white spell', castU: 'Cast a blue spell', castB: 'Cast a black spell', castR: 'Cast a red spell', castG: 'Cast a green spell', castM: 'Cast any other spell',
  place: 'A permanent arrives', trigger: 'An ability triggers', counter: 'A spell is countered',
  commander: 'A commander arrives', token: 'A token is made', equip: 'Equip', flip: 'A card transforms',
  attack: 'Attack', block: 'Block', hit: 'A hit', hitBig: 'A big hit', burn: 'Spell damage', die: 'A creature dies', wipe: 'Board wipe',
  exile: 'Exile', bounce: 'Back to hand', heal: 'Gain life', lose: 'Lose life', plus: 'Gets stronger', minus: 'Gets weaker', poison: 'Poison', crown: 'Monarch or initiative',
  roll: 'Roll dice', slam: 'The die lands', coin: 'Flip a coin', nat20: 'Natural 20',
  turn: 'Your turn', nudge: 'The game needs you', clock: 'Your time is running out', out: 'A player is out', win: 'You win', defeat: 'You lose',
} as const;
export type SoundName = keyof typeof SOUNDS;
export const SOUND_NAMES = Object.keys(SOUNDS) as SoundName[];

const TAKES: Partial<Record<SoundName, number>> = { draw: 3, tap: 3, place: 3, land: 2, hit: 3, die: 2, token: 2, block: 2, roll: 2 };
export const takes = (name: SoundName): number => TAKES[name] ?? 1;
