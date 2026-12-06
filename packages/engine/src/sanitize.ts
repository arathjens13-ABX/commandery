// Turn oracle-derived Forge text (SpellDescription / StackDescription / TriggerDescription / Description / TgtPrompt ...) into plain
// English for logs, the stack and prompts. Purely cosmetic: never used for rules decisions.
//
// Forge descriptions contain template placeholders: CARDNAME / NICKNAME / EFFECTSOURCE / ORIGINALHOST (the source's name),
// `{c:Targeted}` / `{p:You}` / `{s:Targeted}` / `{n:Y}` (card / player / spell / number references), "REP a_b & c_d" (a word-replacement
// table applied to the SpellDescription), a bare ABILITY (the Execute ability's description) and `[optional text]` brackets.

export interface TextCtx {
  /** the source card's name (CARDNAME) */
  name?: string;
  /** the description of the triggered ability (replaces a bare ABILITY) */
  ability?: string;
  /** the description the "REP a_b & ..." table is applied to (normally the SpellDescription) */
  base?: string;
}

/** Forge's NICKNAME: the part of a legendary name before the comma ("Cloud, Ex-SOLDIER" -> "Cloud"); otherwise the full name. */
export function nicknameOf(name: string): string {
  const i = name.indexOf(',');
  return (i > 0 ? name.slice(0, i) : name).trim();
}

const C_REF: Record<string, string> = {
  Targeted: 'the target', TargetedCard: 'the target', ThisTargetedCard: 'the target', ParentTarget: 'the target', Remembered: 'that card',
  Imprinted: 'the imprinted card', Exiled: 'the exiled card', TargetedOwner: "the target's owner", TargetedController: "the target's controller",
  Equipped: 'the equipped creature', Enchanted: 'the enchanted permanent', Triggered: 'that permanent', TriggeredCard: 'that permanent',
};
const P_REF: Record<string, string> = {
  You: 'you', Targeted: 'the target player', TargetedPlayer: 'the target player', ThisTargetedPlayer: 'the target player',
  TargetedController: 'that player', TargetedOwner: "that card's owner", ParentTargetedController: 'that player', ChosenPlayer: 'the chosen player',
  ActivePlayer: 'the active player', Player: 'each player', Opponent: 'an opponent', NextPlayerToYourLeft: 'the next player to your left',
};
const S_REF: Record<string, string> = { Targeted: 'the target spell' };

/** "REP from_to & from2_to2": apply each replacement to the base text. */
function applyRep(rep: string, base: string): string {
  let out = base;
  for (const pair of rep.replace(/^\s*REP\s+/, '').split(/\s+&\s+/)) {
    const i = pair.indexOf('_');
    if (i <= 0) continue;
    const from = pair.slice(0, i).trim();
    const to = pair.slice(i + 1).trim();
    if (!from) continue;
    out = out.split(from).join(to);
  }
  return out;
}

/** Plain-English version of `text`. Idempotent; never throws; unknown references degrade to a generic phrase. */
export function cleanText(text: string | undefined, ctx: TextCtx = {}): string {
  if (!text) return '';
  const t = substitute(text, ctx);
  return t.replace(/\\n/g, '\n').replace(/[ \t]+/g, ' ').replace(/\s+([.,;:!?])/g, '$1').trim();
}

function substitute(text: string, ctx: TextCtx): string {
  const name = ctx.name ?? 'this permanent';
  const nick = ctx.name ? nicknameOf(ctx.name) : 'this permanent';
  let t = text;
  if (/^\s*REP\s/.test(t)) t = ctx.base ? applyRep(t, ctx.base) : ctx.base ?? t.replace(/^\s*REP\s+/, '').split(/\s+&\s+/).map((p) => p.slice(p.indexOf('_') + 1)).join(' ');
  t = t.replace(/\bABILITY\b/g, ctx.ability ? ctx.ability.replace(/[.\s]+$/, '') + '.' : 'do this.');
  t = t.replace(/\{c:Self\}|\{c:OriginalHost\}/g, name);
  t = t.replace(/\{c:([A-Za-z]+)\}/g, (_m, k: string) => C_REF[k] ?? 'that card');
  t = t.replace(/\{p:([A-Za-z]+)\}/g, (_m, k: string) => P_REF[k] ?? 'that player');
  t = t.replace(/\{s:([A-Za-z]+)\}/g, (_m, k: string) => S_REF[k] ?? 'that spell');
  t = t.replace(/\{n:[A-Za-z0-9]+\}/g, 'that many');
  t = t.replace(/\{(Targeted|Remembered|Self|Imprinted)\}/g, (_m, k: string) => (k === 'Self' ? name : C_REF[k] ?? 'that card'));
  t = t.replace(/\b(CARDNAME|EFFECTSOURCE|ORIGINALHOST)\b/g, name).replace(/\bNICKNAME\b/g, nick);
  // optional-text brackets: "[basic land]" -> "basic land" (loyalty costs like [+1], [-3], [0] and P/T like [5/4] stay)
  t = t.replace(/\[([^\]]*[A-Za-z][^\]]*)\]/g, (_m, inner: string) => inner);
  // leftover raw script: "Count$Valid ...", "SVar:Foo:Bar"
  t = t.replace(/\bSVar:\S*/g, '').replace(/\b[A-Za-z]+\$\S*/g, '').replace(/\$/g, '').replace(/\bSVar\b/g, '');
  // "Beast Token token" -> "Beast Token"
  t = t.replace(/\b(Token|token)\s+token\b/g, '$1');
  return t;
}

/** Last-resort scrub for log lines assembled from many parts (no card context): placeholders and engine jargon. */
export function scrubLogText(text: string): string {
  if (!/[{$]|NICKNAME|CARDNAME|EFFECTSOURCE|ORIGINALHOST|Effect static|Unsupported effect|Token token|\btoken token\b/.test(text)) return text;
  // [[oN]] / [[p:id]] log references must survive untouched
  const out = text.split(/(\[\[[^\]]+\]\])/).map((part) => (part.startsWith('[[') ? part : substitute(part, {}))).join('');
  return out.replace(/\s*\((?:Effect (?:static|trigger)[^)]*|Effect with [^)]*|Unsupported (?:effect|value expression)[^)]*)\)/g, '');
}

/** "Beast Token" -> "Beast Token", "Beast" -> "Beast token" (no doubled word). */
export function tokenLabel(name: string): string {
  return /\btoken$/i.test(name.trim()) ? name.trim() : `${name.trim()} token`;
}
