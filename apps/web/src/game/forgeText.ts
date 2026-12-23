// Turns Forge script shorthand that reaches the table into plain English: keyword lists on cards
// ("ETBReplacement Other:ChooseCT" is engine plumbing, not something a player should read) and cost text in
// "you may pay ..." prompts ("Draw<1/You>" -> "draw 1 card").

/** Keywords that only carry engine plumbing; they never mean anything to a player. */
const HIDDEN = new Set(['ETBReplacement', 'etbCounter', 'AlternateAdditionalCost', 'StickerSheet', 'MayEffectFromOpeningHand', 'Chapter', 'Class', 'Hidden', 'Other', 'Ring-bearer']);
/** Keywords whose number is a count, not a mana cost ("Bushido 2", not "Bushido {2}"). */
const COUNT = new Set(['Bushido', 'Toxic', 'Crew', 'Rampage', 'Modular', 'Fading', 'Vanishing', 'Soulshift', 'Afflict', 'Annihilator', 'Absorb', 'Bloodthirst', 'Renown', 'Fabricate', 'Backup', 'Afterlife', 'Dredge', 'Devour', 'Tribute', 'Poisonous', 'Frenzy', 'Amplify', 'Graft', 'Ripple', 'Mobilize', 'Station', 'Saddle', 'Casualty', 'Hideaway', 'Mentor', 'Squad', 'Starting intensity', 'Cumulative upkeep', 'Myriad', 'Exalted', 'Flanking']);

const MANA_RUN = /^(?:\d+|[WUBRGCXS])(?:\s+(?:\d+|[WUBRGCXS]))*$/;

/** "1 G" or "1G" -> "{1}{G}" */
export function manaText(s: string): string {
  return (s.match(/\d+|[WUBRGCXS]/g) ?? []).map((t) => `{${t}}`).join('');
}

/** One Forge keyword ("Ward:2", "Kicker:1 G", "Protection from red", "CARDNAME can't block") as a player reads it, or null to hide it. */
export function readableKeyword(k: string): string | null {
  const [name0 = '', ...params] = k.split(':');
  const name = name0.trim();
  if (!name || HIDDEN.has(name) || /[$<>|]/.test(name)) return null;
  if (name.includes('CARDNAME')) return name.replace(/CARDNAME/g, 'this');
  const shown = params
    .map((p) => p.trim())
    .filter((p) => p && !/[$<>|=]/.test(p) && p.length <= 24)
    .map((p) => (MANA_RUN.test(p) && !COUNT.has(name) ? manaText(p) : p));
  return [name, ...shown.slice(0, 2)].join(' ');
}

export function readableKeywords(list: readonly string[]): string[] {
  const out: string[] = [];
  for (const k of list) {
    const r = readableKeyword(k);
    if (r && !out.includes(r)) out.push(r);
  }
  return out;
}

const plural = (n: string, word: string) => `${n === '1' ? 'a' : n} ${word}${n === '1' ? '' : 's'}`;
/** "Creature.Other+YouCtrl" -> "other creature"; a description given in the cost wins. */
function typeWord(type: string | undefined, desc: string | undefined): string {
  if (desc) return desc;
  if (!type) return 'card';
  const [base = 'card', ...props] = type.split(/[.+]/);
  const lower = base === 'Card' ? 'card' : base.toLowerCase();
  return props.includes('Other') ? `other ${lower}` : lower;
}

/** One Forge cost part ("Sac<1/Creature>", "PayLife<2>") in words. */
export function costPartText(name: string, args: string[]): string {
  const [n = '1', type, desc] = args;
  const what = (word: string) => (desc ? `${n === '1' ? '' : n + ' '}${desc}`.trim() : plural(n, word));
  switch (name) {
    case 'Sac': return `sacrifice ${what(typeWord(type, undefined))}`;
    case 'Discard': return type === 'Hand' ? 'discard your hand' : `discard ${what(typeWord(type, undefined))}`;
    case 'Draw': return `draw ${plural(n, 'card')}`;
    case 'PayLife': return `pay ${n} life`;
    case 'PayEnergy': return `pay ${n} energy`;
    case 'SubCounter': return `remove ${plural(n, `${(type ?? '').toLowerCase().replace(/_/g, ' ')} counter`.trim())}`;
    case 'AddCounter': return `put ${plural(n, `${(type ?? '').toLowerCase().replace(/_/g, ' ')} counter`.trim())}`;
    case 'ExileFromGrave': return `exile ${what(typeWord(type, undefined))} from your graveyard`;
    case 'ExileFromHand': return `exile ${what(typeWord(type, undefined))} from your hand`;
    case 'Exile': return `exile ${what(typeWord(type, undefined))}`;
    case 'tapXType': return `tap ${what(`untapped ${typeWord(type, undefined)}`)}`;
    case 'untapYType': return `untap ${what(typeWord(type, undefined))}`;
    case 'Return': return `return ${what(typeWord(type, undefined))} to its owner's hand`;
    case 'Reveal': return `reveal ${what(typeWord(type, undefined))}`;
    case 'Mill': return `mill ${plural(n, 'card')}`;
    case 'DamageYou': return `take ${n} damage`;
    case 'GainLife': return `have an opponent gain ${n} life`;
    case 'Exert': return 'exert it';
    default: return `${name.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()} ${args.filter((a) => !/[$<>|]/.test(a)).join(' ')}`.trim();
  }
}

/** A whole Forge cost string, spaces or not ("1GSac<1/Creature>", "Draw<X/You>") in words. */
export function costText(cost: string): string {
  const parts: string[] = [];
  let mana = '';
  for (const m of cost.matchAll(/([A-Z][a-z][A-Za-z]*|[a-z][A-Za-z]*)<([^>]*)>|(\d+|[WUBRGCXS])|(T|Q)\b/g)) {
    if (m[3]) { mana += `{${m[3]}}`; continue; }
    if (mana) { parts.push(mana); mana = ''; }
    if (m[1]) parts.push(costPartText(m[1], m[2]!.split('/')));
  }
  if (mana) parts.push(mana);
  return parts.length ? parts.join(' and ') : cost;
}

/** Prompts built from raw cost text ("X: you may pay Draw<X/You>?", "pay 1G?") get the cost in words and symbols. Anything else is untouched. */
export function readablePrompt(prompt: string): string {
  const m = /^(.*?: )?(you may pay|pay) (\S+)\?$/.exec(prompt);
  if (!m || !(m[3]!.includes('<') || /^[\dWUBRGCXS]+$/.test(m[3]!))) return prompt;
  return `${m[1] ?? ''}${m[2]} ${costText(m[3]!)}?`;
}
