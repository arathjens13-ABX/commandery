// What happens to what you pick
import type { PickFate, PlayerId, ScriptAbility } from '@commandery/shared';
import type { Ctx } from './registry.js';
import { CARD_SAYS, cardFate } from './cardFates.js';
import { chars } from './characteristics.js';
import { chainOf, svarAbility } from './abilities.js';
import { counterWord } from './costWords.js';
import { cleanText } from './sanitize.js';
import { describeFilter } from './text.js';

type P = Record<string, string | undefined>;

export interface FateOpts {
  many?: boolean;
  /** Who picks */
  who?: PlayerId;
  /** Whose cards they are */
  owner?: PlayerId;
  /** A player is picked */
  player?: boolean;
  target?: boolean;
}

function amount(ctx: Ctx, v: string | undefined, d = '1'): string {
  if (v === undefined) return d;
  const sign = /^[+-]/.exec(v)?.[0] ?? '';
  const raw = v.replace(/^[+-]/, '');
  if (/^\d+$/.test(raw)) return sign + raw;
  if (/^Count\$xPaid$/.test(ctx.svars[raw] ?? '') && ctx.x !== undefined) return sign + ctx.x;
  return sign + 'X';
}

const an = (w: string): string => `${/^[aeiou]/i.test(w) ? 'an' : 'a'} ${w}`;
const cards = (n: string, what = 'card'): string => (n === '1' ? an(what) : `${n} ${what.replace(/^\S+( card)?(?= or )|^(?:non)?\S+$/, '$&s')}${/ /.test(what) && !/s$/.test(what) ? 's' : ''}`);

function boost(ctx: Ctx, p: P): string {
  const signed = (v: string | undefined) => { const s = amount(ctx, v, '0'); return /^[+-]/.test(s) ? s : `+${s}`; };
  const a = signed(p.NumAtt), b = signed(p.NumDef);
  const pt = p.NumAtt === undefined && p.NumDef === undefined ? '' : a === '+0' && b.startsWith('-') ? `-0/${b}` : b === '+0' && a.startsWith('-') ? `${a}/-0` : `${a}/${b}`;
  const kws = (p.KW ?? p.Keywords ?? '').split(' & ').filter((k) => k && !/HIDDEN|[:$.]/.test(k) && k.length < 25).map((k) => k.toLowerCase());
  const all = [pt === '+0/+0' ? '' : pt, ...kws].filter(Boolean);
  return all.length ? `give ${all.length > 1 ? `${all.slice(0, -1).join(', ')} and ${all.at(-1)}` : all[0]} to` : '';
}

const LIMITS: [RegExp, string][] = [
  [/can't attack or block/, 'stop from attacking and blocking'],
  [/can't block/, 'stop from blocking'],
  [/can't attack/, 'stop from attacking'],
  [/doesn't untap/, 'stop from untapping'],
  [/are switched/, 'switch the power and toughness of'],
  [/^HIDDEN All creatures able to block/, 'force every able creature to block'],
  [/must be blocked/, 'force your opponents to block'],
  [/dealt to and dealt by/, 'prevent all damage to and from'],
  [/would be dealt by/, 'prevent all damage from'],
  [/would be dealt to/, 'prevent all damage to'],
  [/^Landwalk/, 'give landwalk to'],
  [/^Protection/, 'give protection to'],
];
const limit = (kw: string | undefined): string | undefined => LIMITS.find(([re]) => re.test(kw ?? ''))?.[1];

/** Effect with one rule about the remembered card */
function ruleOn(ctx: Ctx, p: P): string | undefined {
  const key = (p.StaticAbilities ?? p.ReplacementEffects ?? '').split(',')[0]!.trim();
  const line = ctx.svars[key];
  if (!line || !/IsRemembered/.test(line)) return undefined;
  const q = Object.fromEntries(line.split('|').map((x) => x.split('$').map((y) => y.trim())).map(([k, ...v]) => [k!, v.join('$')])) as P;
  const it = (v: string | undefined) => /IsRemembered/.test(v ?? '');
  if (q.MayPlay === 'True' && it(q.Affected)) return q.MayPlayWithoutManaCost === 'True' ? 'play without paying its mana cost' : 'play';
  if (q.Event === 'DamageDone' && q.Prevent === 'True') return it(q.ValidSource) ? `prevent all ${q.IsCombat === 'True' ? 'combat ' : ''}damage from` : it(q.ValidTarget) ? `prevent all ${q.IsCombat === 'True' ? 'combat ' : ''}damage to` : undefined;
  switch (q.Mode) {
    case 'CantBlockBy': return it(q.ValidAttacker) ? (q.ValidBlocker ? 'make harder to block' : 'make unblockable') : it(q.ValidBlocker) ? `stop from blocking ${ctx.sourceName}` : undefined;
    case 'MustAttack': return it(q.ValidCreature) ? 'force to attack' : undefined;
    case 'MustBlock': return it(q.ValidCreature) ? 'force to block' : undefined;
    case 'CantBlock': return it(q.ValidCard) ? 'stop from blocking' : undefined;
    case 'CantAttack': return it(q.ValidCard) ? 'stop from attacking' : undefined;
    case 'CantAttack,CantBlock': case 'CantAttack,CantBlock,CantBeActivated': return it(q.ValidCard) ? 'stop from attacking and blocking' : undefined;
    default: return undefined;
  }
}

function libraryPlace(at: string, whose: string): string {
  if (/^-\d+$/.test(at)) return `put on the bottom of ${whose} library`;
  return at === '0' ? `put on top of ${whose} library` : `put into ${whose} library`;
}

const shufflesNext = (ctx: Ctx, p: P): boolean => svarAbility(ctx.svars, p.SubAbility)?.api === 'Shuffle';

/** Where a card goes */
export function zoneFate(ctx: Ctx, p: P, o: FateOpts = {}): string | undefined {
  const from = (p.Origin ?? '').toLowerCase();
  const own = o.owner !== undefined && from !== 'battlefield' && from !== 'stack';
  const whose = own ? (o.owner === o.who ? 'your' : `${ctx.g.pn(o.owner!)}'s`) : /You(Own|Ctrl)/.test(p.ValidTgts ?? p.ChangeType ?? '') && from === 'graveyard' ? 'your' : o.many ? "their owner's" : "its owner's";
  const back = from === 'battlefield' || from === 'graveyard' || from === 'exile' || from === 'stack';
  switch ((p.Destination ?? 'Battlefield').toLowerCase()) {
    case 'hand': return `${back ? 'return to' : 'put into'} ${whose} hand${p.DestinationAlternative === 'Battlefield' ? ' or onto the battlefield' : ''}`;
    case 'battlefield': return `${from === 'graveyard' || from === 'exile' ? 'return to' : 'put onto'} the battlefield${p.Tapped === 'True' ? ' tapped' : ''}${p.Attacking ? `${p.Tapped === 'True' ? ' and' : ''} attacking` : ''}${p.FaceDown === 'True' ? ' face down' : ''}${p.GainControl === 'True' ? ' under your control' : ''}`;
    case 'graveyard': return `put into ${whose} graveyard`;
    case 'exile': return `exile${p.ExileFaceDown === 'True' || p.FaceDown === 'True' ? ' face down' : ''}${p.Duration === 'UntilHostLeavesPlay' ? ` until ${ctx.sourceName} leaves the battlefield` : ''}`;
    case 'library':
      if (p.Shuffle === 'True' && from !== 'library') return `shuffle into ${whose} library`;
      if (from !== 'library' && p.LibraryPosition === undefined && shufflesNext(ctx, p)) return `shuffle into ${whose} library`;
      if (p.LibraryPositionAlternative !== undefined || p.DestinationAlternative !== undefined) return `put on the top or bottom of ${whose} library`;
      return libraryPlace(p.LibraryPosition ?? '0', whose);
    case 'command': return 'put into the command zone';
    default: return undefined;
  }
}

/** What an ability does to the thing it acts on */
function actsOn(ctx: Ctx, ab: ScriptAbility, o: FateOpts): string | undefined {
  const p: P = ab.params;
  const player = /^(Player|Opponent)\b/.test(p.ValidTgts ?? '');
  switch (ab.api) {
    case '__Aura': return p.TgtZone === 'Graveyard' ? undefined : `enchant with ${ctx.sourceName}`;
    case 'ChangeZone': {
      if (player) {
        if (p.ChangeType === undefined) return undefined;
        if (p.Origin === 'Library') return 'search the library of';
        return p.Destination === 'Exile' && /^(Hand|Graveyard)$/.test(p.Origin ?? '') ? `exile from the ${p.Origin!.toLowerCase()} of` : undefined;
      }
      if (p.ValidTgts !== undefined && p.ChangeType !== undefined) return undefined;
      const z = zoneFate(ctx, p, o);
      // Cloudshift
      const next = chainOf(ctx.svars, ab)[1]?.ab;
      const blink = (p.Destination ?? '') === 'Exile' && next?.api === 'ChangeZone' && next.params.Destination === 'Battlefield' && /Remembered|Targeted|ParentTarget/.test(next.params.Defined ?? '') && /Exile|All/.test(next.params.Origin ?? '');
      return blink ? 'exile, then return to the battlefield' : z;
    }
    case 'ChangeZoneAll':
      if (player) return p.Origin === 'Graveyard' && p.Destination === 'Exile' ? 'exile the graveyard of' : undefined;
      return zoneFate(ctx, p, { ...o, many: true });
    case 'Destroy': case 'DestroyAll': return player ? undefined : 'destroy';
    case 'Sacrifice':
      if (player) return p.SacValid === undefined ? undefined : `sacrifice ${/^\d+$/.test(p.Amount ?? '1') ? cards(p.Amount ?? '1', describeFilter(p.SacValid, 'permanent', false)) : 'permanents'}`;
      return 'sacrifice';
    case 'SacrificeAll': return player ? undefined : 'sacrifice';
    case 'DealDamage': return p.NumDmg === undefined ? undefined : p.DividedAsYouChoose !== undefined ? `divide ${amount(ctx, p.NumDmg)} damage among` : `deal ${amount(ctx, p.NumDmg)} damage to`;
    case 'Counter': return p.UnlessCost && /^[\dX]+$/.test(p.UnlessCost) ? `counter unless {${amount(ctx, p.UnlessCost)}} is paid` : 'counter';
    case 'Tap': case 'TapAll': return player ? undefined : 'tap';
    case 'Untap': case 'UntapAll': return player ? undefined : 'untap';
    case 'TapOrUntap': return 'tap or untap';
    case 'Pump': case 'PumpAll': return player && ab.api === 'PumpAll' ? undefined : boost(ctx, p) || limit(p.KW);
    case 'Effect': return ruleOn(ctx, p);
    case 'Animate':
      if (/^\d+$/.test(p.Power ?? '') && /^\d+$/.test(p.Toughness ?? '')) return `turn into a ${p.Power}/${p.Toughness}`;
      if (boost(ctx, { Keywords: p.Keywords })) return boost(ctx, { Keywords: p.Keywords });
      if (p.HiddenKeywords) return limit(p.HiddenKeywords);
      if (p.RemoveAllAbilities === 'True') return 'take all abilities away from';
      if (p.Types) return /^[A-Z][a-z]+$/.test(p.Types) && p.Types !== 'ChosenType' ? `make ${an(/^(Artifact|Creature|Land|Enchantment)$/.test(p.Types) ? p.Types.toLowerCase() : p.Types)}` : 'change the type of';
      if (p.Colors) return 'change the color of';
      return p.Triggers || p.Abilities || p.staticAbilities ? 'give a new ability to' : undefined;
    case 'PutCounter': case 'PutCounterAll': {
      if (ab.api === 'PutCounterAll' && player) return undefined;
      const kind = /^[A-Za-z0-9_]+$/.test(p.CounterType ?? '') ? counterWord(p.CounterType!) : '';
      const n = amount(ctx, p.CounterNum);
      const of = `${kind ? `${kind} ` : ''}counter`;
      return p.DividedAsYouChoose !== undefined ? `divide ${n} ${of}s among` : n === '1' ? `put ${/^[aeiou]/.test(of) ? 'an' : 'a'} ${of} on` : `put ${n} ${of}s on`;
    }
    case 'RemoveCounter': return 'remove counters from';
    case 'MultiplyCounter': return 'double the counters on';
    case 'CopyPermanent': case 'CopySpellAbility': return player ? undefined : 'copy';
    case 'Clone': return 'copy';
    case 'GainControl': return p.NewController ? undefined : o.who !== undefined && o.who !== ctx.controller ? `give ${ctx.g.pn(ctx.controller)} control of` : 'gain control of';
    case 'ExchangeControl': return 'exchange control of';
    case 'Attach': return p.Object === undefined || p.Object === 'Self' ? `attach ${ctx.sourceName} to` : 'attach it to';
    case 'Fight': return 'fight';
    case 'Goad': return 'goad';
    case 'Detain': return 'detain';
    case 'Regenerate': return 'regenerate';
    case 'PreventDamage': return 'prevent damage to';
    case 'Protection': return 'give protection to';
    case 'Phases': return 'phase out';
    case 'Debuff': return 'take abilities away from';
    case 'MustBlock': return 'force to block';
    case 'RemoveFromCombat': return 'remove from combat';
    case 'ChangeTargets': return 'change the targets of';
    case 'SetState': return p.Mode === 'Transform' ? 'transform' : p.Mode === 'TurnFaceUp' ? 'turn face up' : p.Mode === 'TurnFaceDown' || p.NewState === 'FaceDown' ? 'turn face down' : p.Mode === 'Flip' ? 'flip' : undefined;
    case 'Play': return p.WithoutManaCost === 'True' ? 'cast without paying its mana cost' : 'cast';
    case 'Connive': return 'connive';
    case 'Explore': return 'explore';
    case 'Airbend': return 'airbend';
    case 'Earthbend': return 'earthbend';
    case 'Haunt': return 'haunt';
    case 'Discard': return p.DefinedCards || p.DiscardValid && !player ? 'discard' : p.Mode === 'Hand' ? 'discard their hand' : p.NumCards === undefined || /^\d+$/.test(p.NumCards) ? `discard ${cards(p.NumCards ?? '1')}` : 'discard cards';
    case 'Draw': return `draw ${cards(amount(ctx, p.NumCards))}`;
    case 'Mill': return `mill ${cards(amount(ctx, p.NumCards))}`;
    case 'LoseLife': return `lose ${amount(ctx, p.LifeAmount)} life`;
    case 'GainLife': return `gain ${amount(ctx, p.LifeAmount)} life`;
    case 'RevealHand': return p.Look === 'True' ? undefined : 'reveal their hand';
    case 'Poison': return `get ${cards(amount(ctx, p.Num), 'poison counter')}`;
    case 'AddTurn': return 'take an extra turn';
    default: return undefined;
  }
}

const SUBJECT = ['Defined', 'ValidCards', 'ChangeType', 'DefinedCards', 'Valid', 'SacValid', 'DiscardValid', 'AllValid', 'RepeatCards', 'RememberObjects'];
const TO_HOST = ['AttachedTo'];

const ON_PLAYERS = new Set(['Discard', 'Draw', 'Mill', 'LoseLife', 'GainLife', 'Sacrifice', 'DealDamage', 'Poison', 'AddTurn', 'RevealHand']);

const PASSIVE: Record<string, string> = { put: 'put', shuffle: 'shuffled', tap: 'tapped', phase: 'phased', destroy: 'destroyed' };
const isDone = (does: string): string => `is ${does.replace(/^\w+/, (v) => PASSIVE[v] ?? (v.endsWith('e') ? `${v}d` : `${v}ed`))}`;

const LOSES = /^(destroy|sacrifice|exile|discard|tap|phase out|return to .* hands?|put (into|on) .*|shuffle .*)$/;

/** Follows a pick to the later step that uses it */
function laterStep(ctx: Ctx, ab: ScriptAbility, mark: RegExp, o: FateOpts): PickFate | undefined {
  const not = new RegExp(`(?:!|[nN]on|Not)(?:Is|Defined)*(?:${mark.source.replaceAll('\\b', '')})`);
  let does: string | undefined;
  for (const { ab: s } of chainOf(ctx.svars, ab).slice(1, 8)) {
    const p: P = s.params;
    // Echoing Truth
    const named = (k: string) => o.target === true && /Targeted\.Self|^Targeted\b|sharesNameWith/.test(p[k] ?? '');
    const hit = (k: string) => mark.test(p[k] ?? '') && (named(k) || !not.test(p[k]!));
    const asked = Object.keys(p).some((k) => k.startsWith('Condition')) && !(mark.test(p.ConditionDefined ?? '') && p.ConditionPresent === 'Card' && /^((GE|EQ)1)?$/.test(p.ConditionCompare ?? ''));
    // Barrin's Spite, Divine Reckoning
    if (SUBJECT.some((k) => not.test(p[k] ?? '') && !named(k))) {
      if (o.target) return does ? { does } : undefined;
      if (asked) return does ? { does } : undefined;
      const others = actsOn(ctx, s, o);
      if (!others || !LOSES.test(others)) return does ? { does } : undefined;
      return { does: does ?? (/Graveyard|Exile|Library/.test(ab.params.ChoiceZone ?? '') ? 'leave where it is' : 'keep'), rest: `What you don't pick ${isDone(others)}.` };
    }
    if (does) continue;
    if (s.api === 'RepeatEach' && SUBJECT.some(hit)) {
      const each = p.RepeatSubAbility ? svarAbility(ctx.svars, p.RepeatSubAbility) : undefined;
      const act = each && actsOn(ctx, each, o);
      return act && /Remembered|Imprinted/.test(each!.params.Defined ?? '') ? { does: act } : undefined;
    }
    const subject = SUBJECT.find(hit);
    does = hit('AttachedTo') ? 'attach it to'
      : hit('DamageSource') ? 'deal damage with'
      : s.api === 'Clone' && hit('CloneTarget') ? 'turn into a copy'
      : s.api === 'Attach' && (hit('Object') || (p.Object === undefined && hit('Choices'))) ? 'attach'
      : subject && !(o.player && !ON_PLAYERS.has(s.api)) ? actsOn(ctx, s, o) : undefined;
    if (does && asked) return undefined;
    // Effect, Pump without numbers
    if (!does && subject && !o.player) return undefined;
  }
  return does ? { does } : undefined;
}

const nameOfDefined = (ctx: Ctx, d: string | undefined): string => (d === 'Self' || d === undefined ? ctx.sourceName : 'it');

/** A player target that the script uses for something else than its own step */
function playerStep(ctx: Ctx, ab: ScriptAbility): string | undefined {
  const p: P = ab.params;
  const aimed = (v: string | undefined) => /\bTargeted(Player)?\b|ThisTargetedPlayer|ParentTarget/.test(v ?? '');
  const from = p.Defined === undefined || aimed(p.Defined);
  switch (ab.api) {
    case 'Token': return p.TokenOwner !== undefined && aimed(p.TokenOwner) ? `create ${p.TokenAmount === undefined || p.TokenAmount === '1' ? 'a token' : 'tokens'}` : undefined;
    case 'Dig': {
      if (!from) return undefined;
      const n = amount(ctx, p.DigNum);
      return `${p.DestinationZone === 'Exile' && p.ChangeNum === 'All' ? 'exile' : p.Reveal === 'True' ? 'reveal' : 'look at'} the top ${n === '1' ? 'card' : `${n} cards`} of the library of`;
    }
    case 'GainControl':
      if (p.NewController && aimed(p.NewController)) return `gain control of ${nameOfDefined(ctx, p.Defined)}`;
      return aimed(p.AllValid) || /TargetedPlayerCtrl|ControlledBy Targeted/.test(p.AllValid ?? '') ? 'take permanents from' : undefined;
    case 'RevealHand': return from ? `${p.Look === 'True' ? 'look at' : 'reveal'} the hand of` : undefined;
    case 'Reveal': return from ? 'reveal cards from the hand of' : undefined;
    case 'DigUntil': case 'PeekAndReveal': return from ? 'reveal cards from the library of' : undefined;
    case 'RearrangeTopOfLibrary': return 'reorder the top cards of the library of';
    case 'TapAll': return 'tap permanents of';
    case 'UntapAll': return 'untap permanents of';
    case 'DestroyAll': return 'destroy permanents of';
    case 'DamageAll': return 'deal damage to the creatures of';
    case 'PutCounterAll': return 'put counters on the permanents of';
    case 'PumpAll': return boost(ctx, p) ? `${boost(ctx, p)} the creatures of` : 'affect the creatures of';
    case 'AnimateAll': return 'change the permanents of';
    case 'ControlPlayer': return 'control for a turn';
    case 'ExchangeLife': case 'ExchangeLifeVariant': return 'exchange life totals with';
    case 'SetLife': return from ? 'change the life total of' : undefined;
    case 'SkipPhase': return 'make skip a step';
    case 'BecomeMonarch': return 'become the monarch';
    case 'Radiation': return 'get rad counters';
    case 'Shuffle': return 'shuffle the library of';
    case 'Scry': return 'scry';
    case 'LosesGame': return 'lose the game';
    case 'Clash': return 'clash with';
    case 'Heist': return 'heist from';
    case 'Blight': return 'blight';
    default: return undefined;
  }
}

/** Object targets with a role of their own */
function objectStep(ctx: Ctx, ab: ScriptAbility): string | undefined {
  const p: P = ab.params;
  switch (ab.api) {
    case 'Token': return p.AttachedTo && /Targeted/.test(p.AttachedTo) ? 'attach the new token to' : undefined;
    case 'GainControl': return p.NewController ? 'give to another player' : undefined;
    case 'MoveCounter': return p.Source !== undefined ? 'move counters onto' : 'move counters from';
    case 'Attach': return p.Defined === 'Self' ? `attach to ${ctx.sourceName}` : undefined;
    case 'ExchangeControl': return p.Defined === 'Self' ? `exchange for ${ctx.sourceName}` : 'exchange control of';
    case 'AlterAttribute': {
      const a = p.Attributes ?? '';
      const words: Record<string, string> = { Suspected: 'suspect', Prepared: 'prepare', Saddled: 'saddle' };
      return p.Activate === 'False' ? undefined : words[a];
    }
    case 'Pump': return p.KWChoice ? `give ${p.KWChoice.toLowerCase().split(',').join(' or ')} to` : /^([A-Z][a-z]+( [a-z]+)?):/.test(p.KW ?? '') ? `give ${p.KW!.split(':')[0]!.toLowerCase()} to` : undefined;
    case 'Animate': return p.Power !== undefined && p.Toughness !== undefined ? 'change the power and toughness of' : p.Power !== undefined ? 'change the power of' : undefined;
    case 'AddOrRemoveCounter': return 'add or remove a counter on';
    case 'ChangeText': return 'change the text of';
    case 'ExchangeTextBox': return 'exchange text boxes with';
    case 'ExchangePower': return 'exchange power with';
    case 'BecomesBlocked': return 'make blocked';
    case 'ChangeCombatants': return 'make attack someone else';
    case 'Unattach': return 'unattach';
    case 'UnlockDoor': return 'unlock a door of';
    case 'Assimilate': return 'assimilate';
    case 'LookAt': return 'look at';
    case 'Manifest': return 'manifest';
    case 'Regenerate': return 'regenerate';
    default: return undefined;
  }
}

export function targetFate(ctx: Ctx, ab: ScriptAbility, many: boolean): string | undefined {
  const p: P = ab.params;
  const player = /^(Player|Opponent)\b/.test(p.ValidTgts ?? '') && !/[,]/.test(p.ValidTgts!);
  const o: FateOpts = { many, target: true, who: ctx.controller, player };
  const elsewhere = (p.Defined !== undefined && !/Target/.test(p.Defined) && ab.api !== 'Fight') || (ab.api === 'Effect' && !/Target/.test(p.RememberObjects ?? ''));
  return (elsewhere ? undefined : actsOn(ctx, ab, o)) ?? (player ? playerStep(ctx, ab) : objectStep(ctx, ab)) ?? laterStep(ctx, ab, /\b(Parent)?Target(ed)?\b/, o)?.does;
}

/** What the card does with a chosen color, type, player, number or name */
export function choiceSays(ctx: Ctx, ab: ScriptAbility): string | undefined {
  const known = CARD_SAYS[`${ctx.sourceName}|${ab.api}`];
  if (known) return known;
  const kind = { ChooseColor: 'color', ChooseType: 'type', ChoosePlayer: 'player', ChooseNumber: 'number', NameCard: 'name', ChooseDirection: 'direction', ChooseEvenOdd: 'quality' }[ab.api] ?? 'choice';
  const used = new RegExp(`\\b(chosen ([\\w ]+ )?${kind}s?|(that|the noted) ${kind}|${kind === 'player' ? 'that opponent|chosen opponent' : kind === 'name' ? 'chosen name|that name' : `last chosen ${kind}`})\\b`, 'i');
  return cardSays(ctx, ab, used, '') ?? cardSays(ctx, ab, /\b(choose|chosen|choice|name)\b/i, kind)
    ?? cardSays(ctx, ab, { player: /\b(opponent|player|fateseal)\b/i, number: /\b(any (amount|number)|number|amount|up to|pays?)\b/i }[kind] ?? new RegExp(kind, 'i'), kind);
}

/** What the card says about a target without words of its own */
export function targetSays(ctx: Ctx, ab: ScriptAbility, prompt: string): string | undefined {
  return cardSays(ctx, ab, /(?<!\b(that|the|could|can|would|new) )\btargets?\b/i, prompt);
}

/** Tragic Arrogance: the step after the whole loop */
function loopAround(ctx: Ctx, ab: ScriptAbility): ScriptAbility | undefined {
  const all = [ctx.item?.ability, ...Object.keys(ctx.svars).map((k) => svarAbility(ctx.svars, k))];
  return all.find((x) => x?.params?.RepeatSubAbility !== undefined && svarAbility(ctx.svars, x.params.RepeatSubAbility)?.raw === ab.raw);
}

/** The sentence on the card that holds the pick */
export function cardSays(ctx: Ctx, ab: ScriptAbility, about: RegExp, prompt: string): string | undefined {
  const obj = ctx.source ?? ctx.sourceLki?.obj;
  let oracle = '';
  try { oracle = obj ? chars(ctx.g, obj).text : ''; } catch {}
  const own = ctx.g.asking?.at(-1)?.text ?? '';
  const words = prompt.toLowerCase().match(/[a-z]{4,}/g)?.filter((w) => !/^(select|choose|target|card|cards|with|that|your|another|other)$/.test(w)) ?? [];
  let spare: string | undefined;
  for (const text of [cleanText(ab.params.SpellDescription ?? '', { name: ctx.sourceName }), own, oracle]) {
    const lines = text.replace(/\s*\([^()]*\)/g, '').split('\n').map((l) => l.match(/[^.]+(?:\.(?=\S)[^.]+)*\.?["”]?/g)?.map((x) => x.trim()).filter(Boolean) ?? []);
    const all = lines.flatMap((l) => l.map((x, i) => ({ x, next: l[i + 1] ?? '', after: l[i + 2] ?? '', score: words.filter((w) => x.toLowerCase().includes(w)).length }))).filter((y) => about.test(y.x) && !/—$/.test(y.x));
    const best = all.sort((a, b) => b.score - a.score)[0];
    if (!best) continue;
    const bare = /(^|[,—:] |• )(then |you |each player )?(chooses?|select)\b[^,]*$/i.test(best.x.replace(/\.$/, ''));
    if ((bare && !best.next) || /^[a-z]|[^."”!]$/.test(best.x)) { spare ??= best.x; continue; }
    const follows = (x: string) => /^(It|That|They|Those|He|She|If|For each|You|Then|Otherwise|Until)\b/.test(x);
    const more = bare || follows(best.next) ? ` ${best.next}${follows(best.after) ? ` ${best.after}` : ''}` : '';
    return (best.x + more).trim();
  }
  return spare;
}

export function chosenFate(ctx: Ctx, ab: ScriptAbility, who: PlayerId, many: boolean): PickFate | undefined {
  const marks = ['ChosenCard', ...(ab.params.RememberChosen === 'True' ? ['Remembered'] : []), ...(ab.params.ImprintChosen === 'True' ? ['Imprinted'] : [])];
  const mark = new RegExp(marks.join('|'));
  const loop = loopAround(ctx, ab);
  const title = ab.params.ChoiceTitle ?? '';
  const known = cardFate(ctx.sourceName, title) ?? laterStep(ctx, ab, mark, { many, who }) ?? (loop ? laterStep(ctx, loop, mark, { many, who }) : undefined);
  if (known) return known;
  const rest = cardSays(ctx, ab, /\b(choose|chosen|choice)/i, title);
  return rest ? { rest } : undefined;
}

/** Path to Exile: a yes or no question without words of its own */
export function mayWords(ctx: Ctx, ab: ScriptAbility, who: PlayerId): string | undefined {
  const p: P = ab.params;
  const it = (does: string | undefined) => (does ? (/ (on|to|of|with|from|among)$/.test(does) ? `${does} it` : does) : undefined);
  if (ab.api === 'ChooseCard') {
    const f = chosenFate(ctx, ab, who, false);
    return f?.does ? `${(p.ChoiceTitle ?? 'choose a card').replace(/^(You may )?[cC]hoose/, 'choose')} to ${f.does}` : undefined;
  }
  if (ab.api === 'ChangeZone' && p.ValidTgts === undefined && p.Defined === undefined && p.ChangeType !== undefined) {
    const f = searchFate(ctx, ab, who, who, false);
    const what = p.ChangeTypeDesc ?? describeFilter(p.ChangeType, 'card', false);
    const n = p.ChangeNum === undefined || p.ChangeNum === '1' ? an(what) : `up to ${amount(ctx, p.ChangeNum)} cards (${what})`;
    if (!f?.does || p.Origin === undefined || p.Origin.includes(',')) return undefined;
    const place = p.Origin.toLowerCase();
    return place === 'library' ? `search your library for ${n} to ${f.does}` : `choose ${n} ${place === 'battlefield' ? 'on the battlefield' : place === 'exile' ? 'in exile' : `in your ${place}`} to ${f.does}`;
  }
  if (ab.api === 'CopySpellAbility' && p.Defined === 'Parent') return `copy ${ctx.sourceName}`;
  if (ab.api === 'Attach') return 'attach it';
  return p.ValidTgts === undefined || ctx.targets.length ? it(actsOn(ctx, ab, { who })) : undefined;
}

/** One ability that acts on its own Choices$ */
export function choiceFate(ctx: Ctx, ab: ScriptAbility, who: PlayerId, many = false): PickFate | undefined {
  const known = cardFate(ctx.sourceName, ab.params.ChoiceTitle ?? '');
  if (known) return known;
  const does = actsOn(ctx, ab, { many, who });
  return does ? { does } : undefined;
}

function digFate(ctx: Ctx, p: P, o: FateOpts): string | undefined {
  return zoneFate(ctx, { ...p, Origin: 'Library', Destination: p.DestinationZone ?? 'Hand', Attacking: p.Attacking === 'True' ? 'True' : undefined, LibraryPosition: p.LibraryPosition ?? '-1' }, o);
}

/** Expressive Iteration */
export function digPick(ctx: Ctx, ab: ScriptAbility, who: PlayerId, owner: PlayerId, left: number): PickFate | undefined {
  const p: P = ab.params;
  const o: FateOpts = { who, owner };
  const does = digFate(ctx, p, o);
  if (!does) return cardFate(ctx.sourceName, '');
  if (left <= 0) return { does };
  const others = left === 1 ? 'The other card' : `The other ${left} cards`;
  const top = (p.DestinationZone2 ?? 'Library') === 'Library' && p.LibraryPosition2 === '0';
  const steps: string[] = [];
  if (top) for (const { ab: s } of chainOf(ctx.svars, ab).slice(1)) {
    if (s.api !== 'Dig' || s.params.ValidTgts) break;
    const next = digFate(ctx, s.params, o);
    const n = s.params.ChangeNum === 'All' ? '' : s.params.ChangeNum ?? '1';
    if (!next) break;
    steps.push(`${n ? `${n} ${n === '1' ? isDone(next) : isDone(next).replace(/^is/, 'are')}` : `the last ${isDone(next)}`}`);
  }
  if (steps.length) return { does, rest: left === 1 ? `${others} ${steps[0]!.replace(/^(\d+|the last) /, '')}.` : `${others}: ${steps.join(', then ')}.` };
  const whose = owner === who ? 'your' : `${ctx.g.pn(owner)}'s`;
  const zone = (p.DestinationZone2 ?? 'Library').toLowerCase();
  const verb = left === 1 ? 'goes' : 'go';
  const to = zone === 'library' ? `${top ? `${left === 1 ? 'stays' : 'stay'} on top` : `${verb} on the bottom`} of ${whose} library${p.RestRandomOrder === 'True' && !top ? ' in a random order' : ''}` : zone === 'exile' ? `${left === 1 ? 'is' : 'are'} exiled` : zone === 'battlefield' ? `${verb} onto the battlefield` : `${verb} into ${whose} ${zone}`;
  return { does, rest: `${others} ${to}.` };
}

export function searchFate(ctx: Ctx, ab: ScriptAbility, who: PlayerId, owner: PlayerId, many: boolean): PickFate | undefined {
  const p: P = ab.params;
  const o: FateOpts = { who, owner, many };
  // Gifts Ungiven
  if (p.Origin === 'Library' && p.Destination === 'Library' && p.LibraryPosition === undefined && p.SubAbility !== undefined) {
    const later = p.RememberChanged === 'True' ? laterStep(ctx, ab, /Remembered/, { ...o, owner: undefined }) : undefined;
    return cardFate(ctx.sourceName, p.SelectPrompt ?? '') ?? later ?? (p.Reveal === 'True' ? { does: 'reveal' } : undefined);
  }
  const does = zoneFate(ctx, p.Origin === 'Library' && p.Destination === 'Library' ? { ...p, LibraryPosition: p.LibraryPosition ?? '0' } : p, o);
  return does ? { does } : cardFate(ctx.sourceName, p.SelectPrompt ?? 'Choose a card');
}
