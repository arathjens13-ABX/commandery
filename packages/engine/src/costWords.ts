// Costs in words
const ARTICLE = /^(an?|another|other|this|that|the|target|any|select|untapped|your)\b/i;
const TYPES = new Set(['Card', 'Creature', 'Artifact', 'Land', 'Enchantment', 'Planeswalker', 'Permanent', 'Instant', 'Sorcery', 'Battle', 'Spell', 'Token']);
const COLORS = new Set(['White', 'Blue', 'Black', 'Red', 'Green', 'Colorless']);
const FEW = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];

export function counterWord(kind: string): string {
  const m = /^([PM])(\d)([PM])(\d)$/.exec(kind);
  if (m) return `${m[1] === 'P' ? '+' : '-'}${m[2]}/${m[3] === 'P' ? '+' : '-'}${m[4]}`;
  return kind === 'Any' ? '' : kind.toLowerCase().replace(/_/g, ' ');
}

function oneType(spec: string): string {
  const named = /\bnamed(.+)$/.exec(spec)?.[1];
  const [base, ...props] = spec.replace(/\+?\bnamed.+$/, '').split(/[.+]/);
  const pre: string[] = [];
  for (const p of props) {
    if (p === 'Other') pre.unshift('other');
    else if (COLORS.has(p) || TYPES.has(p) || p === 'Legendary' || p === 'Snow' || p === 'tapped') pre.push(p.toLowerCase());
    else if (/^non[A-Z]/.test(p)) pre.push(p.toLowerCase());
    else if (p === '!token') pre.push('nontoken');
  }
  const token = props.includes('token');
  const main = base === 'Permanent' && token ? 'token' : TYPES.has(base) ? base.toLowerCase() : base;
  return [...pre, main, token && main !== 'token' ? 'token' : '', named ? `named ${named.trim()}` : ''].filter(Boolean).join(' ');
}

const SAME = /^(Merfolk|Kithkin|Myr|Eldrazi|Samurai|Treefolk)$/;
const plural = (w: string): string => (/s\)?$/.test(w) || SAME.test(w) ? w : w.replace(/(?:(El|Wol)f|(Dwar)f|(\w*[^aeiou])y|(\w*(?:x|ch|sh)))$/, (_m, a, b, y, x) => (a ? `${a}ves` : b ? `${b}ves` : y ? `${y}ies` : `${x}es`)).replace(/([^s])$/, '$1s'));

function things(n: string, words: string): string {
  if (/^enchanted /i.test(words)) return `the ${words.toLowerCase()}`;
  if (n === '1') return ARTICLE.test(words) && !/^(other|untapped)\b/.test(words) ? words : words.startsWith('other ') ? `an${words}` : `${/^[aeiou]/i.test(words) && !/^(uni|one)/i.test(words) ? 'an' : 'a'} ${words}`;
  const many = / (and\/or|or|you|with|named|from|exiled|that|attached) /.test(` ${words} `) ? words : words.replace(/\S+$/, plural);
  if (n === 'X1+' || n === '1+') return `one or more ${many}`;
  if (n === 'All') return `all ${many}`;
  if (n === 'Any') return `any number of ${many}`;
  return `${FEW[+n] ?? n} ${many}`;
}

export function costWords(raw: string, self = 'CARDNAME'): string {
  const m = /^([A-Za-z]+)<(.*)>$/.exec(raw.trim());
  if (!m) return raw === 'Forage' ? 'Forage' : raw;
  const args = m[2].replace('and/or', 'and\u0001or').split('/').map((a) => a.replace('\u0001', '/'));
  const [n, type = '', desc0, at] = args;
  const isSelf = (t: string | undefined) => !!t && /^(CARDNAME|NICKNAME|OriginalHost|Card\.Self)$/.test(t);
  const desc = desc0?.replace(/^select /, '').replace(/\b(CARDNAME|NICKNAME)\b/g, self);
  const what = (adj = '', card = false): string => {
    if (isSelf(type)) return self;
    let said = desc || type.split(';').map(oneType).join(' or ');
    if (card && !/\bcards?\b/.test(said)) said += ' card';
    if (adj && !said.startsWith(adj) && !/^enchanted /i.test(said)) said = /^(an)?other /.test(said) ? said.replace('other ', `other ${adj} `) : `${adj} ${said}`;
    return things(n, said);
  };
  const cards = (k: string) => things(k, 'card');
  const counters = (kind: string) => things(n, `${counterWord(kind)} counter`.trim());
  switch (m[1]) {
    case 'Sac': return `Sacrifice ${what()}`;
    case 'Discard': return type === 'Hand' ? 'Discard your hand' : type === 'Random' ? `Discard ${cards(n)} at random` : type === 'LastDrawn' ? 'Discard the last card you drew' : `Discard ${what('', true)}`;
    case 'PayLife': return `Pay ${n} life`;
    case 'PayEnergy': return `Pay ${n} energy`;
    case 'SubCounter': case 'RemoveAnyCounter': {
      if (type === 'LOYALTY' && !desc0) return n === '0' ? '0' : `-${n}`;
      const from = !desc0 || isSelf(desc0) ? self : ARTICLE.test(desc!) || /s$/.test(desc!) ? desc! : things('1', oneType(desc0.split(';')[0]));
      return n === 'All' ? `Remove all ${plural(`${counterWord(type)} counter`.trim())} from ${from}` : `Remove ${counters(type)} from ${at && !isSelf(desc0) ? (ARTICLE.test(at) || /s$/.test(at) ? at : things('1', at)) : from}`;
    }
    case 'AddCounter': {
      if (type === 'LOYALTY') return n === '0' ? '0' : `+${n}`;
      return `Put ${counters(type)} on ${at ?? self}`;
    }
    case 'ExileFromGrave': return `Exile ${what('', true)} from your graveyard`;
    case 'ExileAnyGrave': return `Exile ${what('', true)} from a graveyard`;
    case 'ExileSameGrave': return `Exile ${what('', true)} from one graveyard`;
    case 'ExileFromHand': return `Exile ${what('', true)} from your hand`;
    case 'ExileFromTop': return `Exile the top ${n === '1' ? 'card' : `${FEW[+n] ?? n} cards`} of your library`;
    case 'Exile': return `Exile ${what()}`;
    case 'tapXType': return `Tap ${what('untapped')}`;
    case 'untapYType': return `Untap ${what('tapped')}`;
    case 'Return': return `Return ${what()} to ${n === '1' ? 'its' : 'their'} owner's hand`;
    case 'Reveal': return isSelf(type) ? `Reveal ${self}` : type === 'Hand' ? 'Reveal your hand' : type === 'SameColor' ? `Reveal ${cards(n)} that share a color` : `Reveal ${what('', true)}`;
    case 'Mill': return `Mill ${cards(n)}`;
    case 'Draw': return /^that:/.test(type) ? `Have that player draw ${cards(n)}` : /^its:/.test(type) ? `Have its controller draw ${cards(n)}` : `Draw ${cards(n)}`;
    case 'DamageYou': return `Take ${n} damage`;
    case 'GainLife': return `An opponent gains ${n} life`;
    case 'Exert': return `Exert ${self}`;
    case 'Blight': return `Blight ${n}`;
    case 'CollectEvidence': return `Collect evidence ${n}`;
    case 'Waterbend': return `Waterbend {${n}}`;
    case 'Unattach': return `Unattach ${isSelf(n) ? self : type}`.replace(/NICKNAME|CARDNAME/, self);
    case 'RevealChosen': return `Reveal the chosen ${n === 'Player' ? 'player' : 'type'}`;
    case 'ExiledMoveToGrave': return `Put ${what()} into its owner's graveyard`;
    case 'PutCardToLibFromBattlefield': return `Put ${self} ${type === '-1' ? 'on the bottom' : 'on top'} of its owner's library`;
    case 'PutCardToLibFromHand': return `Put ${cards(n)} from your hand on top of your library`;
    case 'PutCardToLibFromGrave': case 'PutCardToLibFromSameGrave': return `Put ${isSelf(desc0) ? self : cards(n)} from your graveyard on the bottom of your library`;
    case 'ExileFromStack': return `Exile ${what()}`;
    case 'RollDice': return 'Roll a die';
    case 'FlipCoin': return 'Flip a coin';
    case 'tapPower': return `Tap creatures with total power ${n}`;
    case 'GainControl': return `Gain control of ${what()}`;
    default: return `${m[1].replace(/([a-z])([A-Z])/g, '$1 $2')} ${desc ?? n}`.trim();
  }
}
