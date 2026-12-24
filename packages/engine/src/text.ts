// Turn Forge filter specs ("Creature.OppCtrl+nonToken,Planeswalker") into readable English for prompts.
// Purely cosmetic: never used for rules decisions. Unknown props are dropped rather than shown raw.

const TYPE_WORDS: Record<string, string> = {
  Card: 'card', Permanent: 'permanent', Creature: 'creature', Land: 'land', Artifact: 'artifact', Enchantment: 'enchantment',
  Planeswalker: 'planeswalker', Instant: 'instant', Sorcery: 'sorcery', Battle: 'battle', Spell: 'spell', Player: 'player',
  Any: 'any target', Opponent: 'opponent', Emblem: 'emblem', Aura: 'Aura', Equipment: 'Equipment', Vehicle: 'Vehicle',
};

const PRE: Record<string, string> = {
  nonLand: 'nonland', nonCreature: 'noncreature', nonArtifact: 'nonartifact', nonToken: 'nontoken', nonBasic: 'nonbasic',
  nonLegendary: 'nonlegendary', nonEnchantment: 'nonenchantment', Basic: 'basic', Legendary: 'legendary', token: 'token',
  tapped: 'tapped', untapped: 'untapped', attacking: 'attacking', blocking: 'blocking', Other: 'other', White: 'white', Blue: 'blue',
  Black: 'black', Red: 'red', Green: 'green', Colorless: 'colorless', multicolor: 'multicolored', MultiColor: 'multicolored',
  nonWhite: 'nonwhite', nonBlue: 'nonblue', nonBlack: 'nonblack', nonRed: 'nonred', nonGreen: 'nongreen', Snow: 'snow',
};

const POST: Record<string, string> = {
  YouCtrl: 'you control', OppCtrl: 'an opponent controls', YouOwn: 'you own', OppOwn: 'an opponent owns',
  YouDontCtrl: "you don't control", withFlying: 'with flying', withoutFlying: 'without flying', IsCommander: '(commander)',
  attackingYou: 'attacking you', blockedBy: 'blocking', powerGE4: 'with power 4 or greater',
};

function propPhrase(prop: string): { pre?: string; post?: string } {
  if (PRE[prop]) return { pre: PRE[prop] };
  if (POST[prop]) return { post: POST[prop] };
  let m = /^(power|toughness|cmc)(LE|LT|GE|GT|EQ)(\d+|X)$/.exec(prop);
  if (m) {
    const what = m[1] === 'cmc' ? 'mana value' : m[1];
    const rel = { LE: 'or less', LT: 'less than', GE: 'or greater', GT: 'greater than', EQ: '' }[m[2] as 'LE'];
    return { post: m[2] === 'LT' || m[2] === 'GT' ? `with ${what} ${rel} ${m[3]}` : `with ${what} ${m[3]}${rel ? ' ' + rel : ''}` };
  }
  m = /^counters_(GE|EQ)(\d+)_(\w+)$/.exec(prop);
  if (m) return { post: `with a ${m[3] === 'P1P1' ? '+1/+1' : m[3] === 'M1M1' ? '-1/-1' : m[3].toLowerCase()} counter on it` };
  if (/^named/.test(prop)) return { post: `named ${prop.slice(5)}` };
  if (/^non[A-Z]/.test(prop)) return { pre: 'non' + prop.slice(3).toLowerCase() };
  return {};
}

function one(spec: string, onField = true): string {
  const [head, ...rest] = spec.trim().split('.');
  const props = rest.join('.').split('+').filter(Boolean);
  const pre: string[] = [];
  const post: string[] = [];
  for (const p of props) {
    const ph = propPhrase(p);
    if (ph.pre) pre.push(ph.pre);
    if (ph.post && (onField || !/ctrl$/i.test(p))) post.push(ph.post);
  }
  const noun = TYPE_WORDS[head] ?? (/^[A-Z][a-z]+$/.test(head) ? head : 'card');
  return [...pre, noun, ...post].join(' ');
}

/** `onField` false drops "you control", which means nothing for a card in a hand or library. */
/** "Creature.OppCtrl,Planeswalker.OppCtrl" -> "creature an opponent controls or planeswalker an opponent controls" */
export function describeFilter(spec: string | undefined, fallback = 'card', onField = true): string {
  if (!spec) return fallback;
  const parts = spec.split(/[,;]/).map((s) => one(s, onField)).filter(Boolean);
  const uniq = [...new Set(parts)];
  return uniq.length ? uniq.join(' or ') : fallback;
}

/** "Choose a card" / "Choose up to 2 cards (creature you control)": the parenthesis is dropped when it would only repeat "card". */
export function chooseCardsPrompt(maxN: number, desc: string | undefined): string {
  const d = (desc ?? '').trim();
  const suffix = d && !/^cards?$/i.test(d) ? ` (${d})` : '';
  return `Choose ${maxN > 1 ? 'up to ' + maxN + ' ' : 'a '}card${maxN > 1 ? 's' : ''}${suffix}`;
}
