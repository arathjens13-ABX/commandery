// ============================================================================
// Game contract between the rules engine, the server and the web client.
// The engine is the single source of truth; clients only ever see a GameView
// redacted for them and answer exactly the Decision addressed to them.
// (Revision 2 — after independent plan review.)
// ============================================================================
import type { PickRule } from './pickRule.js';
import type { CardFormat, Color } from './cards.js';

/** Player ids never contain ':' (server guarantees). */
export type PlayerId = string;
/** Engine object id, e.g. "o57". A card gets a NEW id whenever it changes zones (rule 400.7). */
export type ObjectId = string;
export type FormatId = 'commander' | 'duel-commander' | 'brawl' | 'oathbreaker';

export type ZoneName = 'library' | 'hand' | 'battlefield' | 'graveyard' | 'exile' | 'command' | 'stack';

export type Step =
  | 'untap'
  | 'upkeep'
  | 'draw'
  | 'main1'
  | 'beginCombat'
  | 'declareAttackers'
  | 'declareBlockers'
  | 'firstStrikeDamage'
  | 'combatDamage'
  | 'endCombat'
  | 'main2'
  | 'end'
  | 'cleanup';

export type ManaSymbol = Color | 'C';
export type ManaPool = Record<ManaSymbol, number>;

export type TargetRef = { kind: 'player'; id: PlayerId } | { kind: 'object'; id: ObjectId };

/** Commander identity used for tax and commander damage: `${ownerId}:${cardId}`. */
export type CommanderKey = string;

// ---------------------------------------------------------------- views ----

export interface CardView {
  id: ObjectId;
  /** CardDef id; omitted when the viewer may not know the card (face-down to them). */
  cardId?: string;
  /** Display name (tokens, copies, known cards). Omitted when unknown to the viewer. */
  name?: string;
  owner: PlayerId;
  controller: PlayerId;
  zone: ZoneName;
  /** Index into CardDef.faces currently shown (transformed / MDFC back / adventure). */
  faceIndex: number;
  faceDown: boolean;
  tapped: boolean;
  /** Creature that can't attack / use {T} this turn (no haste, not continuously controlled since turn start). */
  summoningSick: boolean;
  phasedOut?: boolean;
  isToken: boolean;
  isCommander: boolean;
  /** Current characteristics after continuous effects (present for objects the viewer knows). */
  typeLine?: string;
  types?: string[]; // lowercased card types
  subtypes?: string[];
  colors?: Color[];
  manaCost?: string | null;
  power?: number;
  toughness?: number;
  loyalty?: number;
  defense?: number;
  damage: number;
  counters: Record<string, number>;
  /** Suspected (701.60): has menace and can't block. */
  suspected?: boolean;
  /** Prepared: its controller may cast a copy of this spell, once. */
  prepared?: { name: string; manaCost: string; typeLine: string; text: string };
  keywords: string[]; // current keyword abilities, e.g. ["Flying","Deathtouch"]
  /** Current rules text (may differ from printed when animated / abilities removed). */
  text?: string;
  attachedTo?: ObjectId;
  attachments: ObjectId[];
  attacking?: TargetRef;
  blocking?: ObjectId[]; // attackers this creature blocks
  blockedBy?: ObjectId[];
  /** Token script id for token art lookup. */
  tokenScript?: string;
  /** Token copies of a card: the card (and which face) whose art they show. */
  artCardId?: string;
  artFace?: number;
  /** Rules automation level for this object's abilities. */
  support?: 'full' | 'partial' | 'manual';
  /** Types picked for this card ("choose a creature type"), as far as the viewer may know them. */
  chosenTypes?: string[];
  /** If this view exists only because the card is currently revealed to the viewer. */
  revealed?: boolean;
}

export interface CommanderState {
  key: CommanderKey;
  cardId: string;
  name: string;
  objectId?: ObjectId; // current object id if the viewer can see it
  zone: ZoneName;
  timesCastFromCommandZone: number;
  tax: number; // 2 × timesCastFromCommandZone
  /** While in the command zone: what casting it costs now, with the tax and every raise and reduction in effect, e.g. "{4}{G}{G}". */
  cost?: string;
  /** Only to its owner: what stands in the way of casting it now. Absent when nothing does (or when it can't be told). */
  castWait?: 'timing' | 'mana' | 'other' | 'oathbreaker';
  /** Your other commander was cast from the command zone first, so this one cannot be cast from there this game (Duel Commander). */
  locked?: boolean;
  /** A signature spell (Oathbreaker): not a commander, and castable only while this Oathbreaker (by its key) is on the battlefield under its owner's control. */
  signatureOf?: CommanderKey;
}

export interface PlayerView {
  id: PlayerId;
  name: string;
  seat: number;
  life: number;
  poison: number;
  /** Combat damage taken from each commander, keyed by CommanderKey. */
  commanderDamageTaken: Record<CommanderKey, number>;
  counters: Record<string, number>; // energy, experience, rad, ...
  handCount: number;
  libraryCount: number;
  manaPool: ManaPool;
  commanders: CommanderState[];
  landsPlayedThisTurn: number;
  /**
   * Only on your own player: the cards your deck started with (not counting commanders or tokens), as name counts
   * with front-face card types and mana value. The client subtracts what it can see to show what is left in the library.
   */
  deckList?: { name: string; count: number; types: string[]; cmc: number }[];
  /** This turn so far (reset when a turn starts): spells cast, cards drawn, life gained and lost. */
  turnStats?: { spellsCast: number; cardsDrawn: number; lifeGained: number; lifeLost: number };
  /** Turns this player has taken so far (their own turn count, including the current one). */
  turnsTaken?: number;
  status: 'playing' | 'lost' | 'won' | 'conceded' | 'draw';
  lossReason?: string;
  isMonarch?: boolean;
  hasInitiative?: boolean;
  /** Completed dungeon names (309.7). */
  dungeonsCompleted?: string[];
  hasCityBlessing?: boolean;
  /** How often the Ring has tempted them, up to 4: the abilities their Ring has. */
  ringLevel?: number;
  /** Speed (Aetherdrift), 1 to 4. */
  speed?: number;
}

export interface StackItemView {
  id: ObjectId;
  sourceId?: ObjectId; // card on stack for spells; source permanent for abilities
  cardId?: string;
  controller: PlayerId;
  kind: 'spell' | 'activated' | 'triggered';
  name: string;
  text: string;
  targets: TargetRef[];
  x?: number;
  modes?: string[]; // chosen mode labels
  alt?: string; // alternative cost used, e.g. "flashback"
  kicked?: number; // times kicked
  castFrom?: ZoneName;
  isCopy?: boolean;
  /** true if the engine can't automate this and the controller will resolve it manually */
  manual?: boolean;
  /** Triggered abilities: the card whose attack, damage, arrival or death set it off. */
  by?: { id: ObjectId; name: string };
  /** This is an additional trigger, and this card made it (Panharmonicon). */
  extraFrom?: string;
}

/** Something still going on that no stack item shows: an effect that lasts, an ability waiting for its moment, or what a card in play does to the rest of the table. */
export interface LingeringEffect {
  id: string;
  /** soon: will happen by itself; lasting: in force now, for a while; always: printed on a card in play */
  kind: 'soon' | 'lasting' | 'always';
  controller: PlayerId;
  /** The card it comes from. */
  name: string;
  sourceId?: ObjectId;
  text: string;
  /** When a lasting effect ends. `untilPlayer` is whose turn nextTurn, endOfNextTurn and duringTurn mean. */
  until?: 'turn' | 'combat' | 'nextTurn' | 'endOfNextTurn' | 'duringTurn' | 'card' | 'control' | 'tapped' | 'counter' | 'game';
  untilPlayer?: PlayerId;
  /** Cards it is about, as far as the viewer can see them. */
  on?: ObjectId[];
  /** Identical effects shown as this one line. */
  count?: number;
}

export interface LogRef {
  cardId?: string;
  name: string;
  tokenScript?: string;
  faceIndex?: number;
}

export interface LogEntry {
  seq: number;
  turn: number;
  /** Plain text with refs [[o12]] (object) / [[p:alice]] (player). Literal "[[" in user text is escaped as "[​[". */
  text: string;
  kind: 'game' | 'action' | 'manual' | 'chat' | 'system' | 'private';
  player?: PlayerId;
  /** Snapshot of referenced objects at log time, so refs stay hoverable after zone changes. */
  refs?: Record<ObjectId, LogRef>;
  /** A creature, land or card type someone just picked, and for which card. */
  choice?: { player: PlayerId; type: string; source?: string };
  /** On "X triggers: ..." lines, as refs like in `text`: the card that set it off, and for an additional trigger the card that made it one. */
  by?: string;
  extraFrom?: string;
  /** Omitted = public. Engine filters entries per viewer; spectators see only public. */
  visibleTo?: PlayerId[];
}

export interface RevealWindow {
  id: number;
  cards: ObjectId[];
  by: PlayerId;
  to: PlayerId[] | 'all';
  reason: string;
}

export interface GameView {
  gameId: string;
  format: FormatId;
  /** The viewer; null for spectators (spectators see no hidden information). */
  you: PlayerId | null;
  status: 'mulligan' | 'playing' | 'finished';
  /** Day / night (726); absent while it's neither. */
  dayNight?: 'day' | 'night';
  /** Casual variants (Planechase / Archenemy). Plane and scheme objects are in `objects` but not in any zone list. */
  variant?: VariantView;
  turn: number;
  activePlayer: PlayerId;
  step: Step;
  priorityPlayer: PlayerId | null;
  /** In seat / turn order. */
  players: PlayerView[];
  /** Every object the viewer can currently see. Hidden cards are not present at all. */
  objects: Record<ObjectId, CardView>;
  zones: Record<
    PlayerId,
    {
      hand: ObjectId[]; // the viewer's own hand, plus any of this player's hand cards revealed to the viewer
      libraryCount: number;
      libraryTopKnown?: ObjectId; // top card if revealed/known to the viewer
      graveyard: ObjectId[]; // bottom -> top
      exile: ObjectId[]; // face-down exiled objects appear with faceDown=true and no cardId unless the viewer may look
      command: ObjectId[];
      battlefield: ObjectId[];
    }
  >;
  /** Bottom -> top. */
  stack: StackItemView[];
  /** Absent in replays recorded before it existed. */
  lingering?: LingeringEffect[];
  combat: { attackers: { id: ObjectId; target: TargetRef; blockedBy: ObjectId[] }[] } | null;
  /** Active reveal windows relevant to the viewer (cleared when the effect that revealed finishes). */
  revealed: RevealWindow[];
  /** The decision currently awaited (full detail only if addressed to the viewer). */
  pending: PendingView | null;
  /** Last ≤200 log entries visible to the viewer. Client appends by seq (dedupe). */
  log: LogEntry[];
  version: number;
  result?: GameResult;
  /** Set by the server in a random battle: the name of the ready-made deck each player was dealt. */
  dealt?: Record<PlayerId, string>;
}

export type PendingView =
  | { player: PlayerId; mine: true; decision: Decision }
  /** `prompt` here is always public-safe (e.g. "Alice is choosing targets"). */
  | { player: PlayerId; mine: false; kind: Decision['kind']; prompt: string };

export interface GameResult {
  winner: PlayerId | null; // null = draw
  /** Groups of players, best first. Ties (simultaneous elimination) share a group. */
  placements: PlayerId[][];
  turns: number;
  reason: string;
  /** Set by the server when the game was ended without a real outcome (everyone left / internal abort). */
  abandoned?: boolean;
}

// ------------------------------------------------------------ decisions ----

/** Something a player can do at priority. Every action has a stable id within this decision.
 *  The client shows a clicked card's options as `actions.filter(a => 'card' in a && a.card === id)`. */
export type LegalAction =
  | {
      id: string;
      type: 'pass';
      label: string;
      /** yield until: 'groupResolves' = the run of identical items on top of the stack (`count` of them) has resolved */
      until?: 'stackResolves' | 'groupResolves' | 'endOfTurn' | 'myTurn';
      count?: number;
    }
  | { id: string; type: 'playLand'; card: ObjectId; faceIndex?: number; label: string }
  | {
      id: string;
      type: 'cast';
      card: ObjectId;
      faceIndex?: number; // MDFC back / adventure / split half
      /** alternative way of casting: 'flashback', 'foretell', 'madness', 'evoke', 'overload', 'dash', 'escape', 'disturb', 'commander' ... */
      alt?: string;
      label: string;
      /** cost shown on the button incl. commander tax, e.g. "{2}{G} (+{2} tax)" */
      costText: string;
      /** false when the engine's solver finds no way to pay right now (still listed: you may begin casting and cancel). */
      affordable?: boolean;
    }
  | {
      id: string;
      type: 'activate';
      card: ObjectId;
      ability: number; // index into the engine's activated-ability list for that object
      label: string;
      costText: string;
      isManaAbility: boolean;
      affordable?: boolean;
    }
  | {
      /** Special actions (rule 116): turn face up, foretell, suspend, companion, etc. */
      id: string;
      type: 'special';
      card: ObjectId;
      special: 'turnFaceUp' | 'foretell' | 'suspend' | 'plot' | 'planarDie' | 'other';
      label: string;
      costText: string;
    };

export interface TargetSpec {
  id: string; // e.g. "t0"
  prompt: string; // "Choose target creature"
  min: number;
  max: number;
  legal: TargetRef[];
}

export interface ChoiceOption {
  id: string;
  label: string;
  hint?: string;
  disabled?: boolean;
  /** A bot should not take this "you may" (it would cost it something for nothing). */
  botSkip?: boolean;
  /** When the option IS an object (choose a card by name/permanent). */
  ref?: TargetRef;
}

/** "Make `amount` mana from these colours": the shape of a colour-split choice (chooseMana, payMana source `pick`). */
export interface ManaPick {
  amount: number;
  /** allowed symbols, in WUBRGC order */
  colors: ManaSymbol[];
  /** "N mana of any ONE color" (Gilded Lotus): all `amount` symbols must be the same */
  oneColor?: boolean;
  /** "two mana of different colors" (Firemind Vessel, Guild Globe): each colour at most once */
  different?: boolean;
  /** spend rule / duration to show with the choice, e.g. "Spend this mana only to cast spells." */
  note?: string;
}

/** Is `mana` a legal answer to `pick`? */
export function validManaPick(pick: ManaPick, mana: readonly ManaSymbol[]): boolean {
  if (mana.length !== pick.amount) return false;
  if (!mana.every((sy) => pick.colors.includes(sy))) return false;
  if (pick.oneColor && mana.some((sy) => sy !== mana[0])) return false;
  if (pick.different && new Set(mana).size !== mana.length) return false;
  return true;
}

/**
 * A sensible colour split: give each colour its share of `demand` (coloured pips still wanted, e.g. from the cards in hand),
 * biggest demand first, then put what is left on the most-wanted colour (the first colour when nothing is wanted).
 * `oneColor` picks the single most-wanted colour.
 */
export function suggestManaSplit(pick: ManaPick, demand: Partial<Record<ManaSymbol, number>>): ManaSymbol[] {
  const cols = pick.colors;
  if (!cols.length || pick.amount <= 0) return [];
  const want = (c: ManaSymbol) => demand[c] ?? 0;
  const order = [...cols].sort((a, b) => want(b) - want(a) || cols.indexOf(a) - cols.indexOf(b));
  if (pick.oneColor) return Array(pick.amount).fill(order[0]) as ManaSymbol[];
  if (pick.different) return [...order.slice(0, pick.amount)].sort((a, b) => cols.indexOf(a) - cols.indexOf(b));
  const total = cols.reduce((a, c) => a + want(c), 0);
  const counts = new Map<ManaSymbol, number>(cols.map((c) => [c, 0]));
  let left = pick.amount;
  if (total > 0) {
    // cover the demand first, one mana at a time to the colour still missing the most (ties: the earlier colour)
    const need = new Map<ManaSymbol, number>(cols.map((c) => [c, want(c)]));
    while (left > 0) {
      let best: ManaSymbol | null = null;
      for (const c of order) if (need.get(c)! > 0 && (!best || need.get(c)! > need.get(best)!)) best = c;
      if (!best) break;
      need.set(best, need.get(best)! - 1);
      counts.set(best, counts.get(best)! + 1);
      left--;
    }
    // the rest in proportion to demand (generic costs are paid by anything, so keep it where colours are wanted most)
    if (left > 0) {
      const base = left;
      for (const c of order) {
        const share = Math.floor((base * want(c)) / total);
        counts.set(c, counts.get(c)! + share);
        left -= share;
      }
    }
  }
  counts.set(order[0], counts.get(order[0])! + left);
  const out: ManaSymbol[] = [];
  for (const c of cols) for (let i = 0; i < counts.get(c)!; i++) out.push(c);
  return out;
}

export type ChoicePurpose =
  | 'mode'
  | 'x'
  | 'kicker'
  | 'altCost'
  | 'additionalCost'
  | 'optional' // "you may"
  | 'optionalTrigger'
  | 'replacement'
  | 'commanderZone' // move commander to command zone?
  | 'color'
  | 'type'
  | 'name'
  | 'player'
  | 'manualRequest' // consent to an opponent's manual op (unrated)
  | 'storeCounter' // end-of-turn offer to put a storage counter on a storage land (StopSettings.storeNudge / autoStore)
  | 'turnDraw' // StopSettings.manualDraw: the draw step waits for the player to draw (click their library)
  | 'other';

/** What a payment for attacking or blocking is for (Ghostly Prison, Propaganda, Archangel of Tithes), so the player can see
 *  which creature each ask is about. */
export interface CombatCost {
  doing: 'attack' | 'block';
  /** Every creature that has to be paid for, in the order they are asked about. 'now': this payment is for it. */
  creatures: { id: ObjectId; state: 'now' | 'waiting' | 'paid' | 'unpaid' }[];
  /** The cards that ask for the payment. */
  by: string[];
}

/** Every decision has a unique `id` (monotonic per game). Responses must echo it. */
export type Decision = { id: number; player: PlayerId; prompt: string; sourceId?: ObjectId; combatCost?: CombatCost } & (
  | { kind: 'mulligan'; mulligansTaken: number; freeMulligan: boolean; hand: ObjectId[] }
  | {
      kind: 'priority';
      actions: LegalAction[];
      /** Manual table tools allowed now (see ManualOp rules). */
      manualAllowed: boolean;
    }
  | { kind: 'declareAttackers'; attackers: { id: ObjectId; canAttack: TargetRef[]; mustAttack?: boolean }[] }
  | {
      kind: 'declareBlockers';
      attackers: ObjectId[]; // attackers attacking this player or their permanents
      blockers: { id: ObjectId; canBlock: ObjectId[]; maxBlocks: number }[];
      /** attackers with menace etc. need at least this many blockers */
      minBlockers?: Record<ObjectId, number>;
    }
  | { kind: 'chooseTargets'; specs: TargetSpec[]; cancellable: boolean }
  | {
      kind: 'chooseCards';
      purpose?: ChoicePurpose;
      /** Candidates. Hidden candidates (library search) are added to THIS viewer's `objects` only while pending. */
      from: ObjectId[];
      min: number;
      max: number;
      /** What the picks must satisfy together (different names, a total, one of each kind). */
      rule?: PickRule;
      /** Picked for the player already: the one card on offer, when taking it is a gain. They can still take nothing. */
      suggested?: ObjectId[];
      cancellable: boolean;
    }
  | {
      /** Split cards into ordered piles: scry (top/bottom), surveil (top/graveyard), mulligan bottom,
       *  "one onto the battlefield, one to hand", trigger ordering ... First card of a pile = top. */
      kind: 'arrange';
      cards: ObjectId[];
      piles: { id: string; label: string; min: number; max: number; ordered: boolean }[];
    }
  | { kind: 'chooseOption'; purpose: ChoicePurpose; options: ChoiceOption[]; min: number; max: number; cancellable: boolean }
  | { kind: 'chooseNumber'; purpose: ChoicePurpose; min: number; max: number; cancellable: boolean }
  | {
      /** Pay a mana cost. Client answers auto (engine solver) or explicit taps + pool usage. */
      kind: 'payMana';
      cost: string; // remaining cost, e.g. "{2}{G}"
      pool: ManaPool;
      sources: {
        id: ObjectId;
        ability: number;
        /** each inner array is one possible output of a single activation, e.g. [["G"],["W"]] or [["G","G"]] */
        options: ManaSymbol[][];
        activationCostText?: string; // e.g. "{T}, Pay 1 life" or "{1}, {T}" for filter lands
        /** storage mana (one mana per counter removed): this entry may be tapped up to `units` times, each tap one mana */
        units?: number;
        /** "N mana in any combination of colors": the client may answer with a colour split (tap `mana`) instead of an option index */
        pick?: ManaPick;
      }[];
      /** Phyrexian symbols in the cost that may be paid with 2 life each. */
      phyrexian: number;
      canAutoPay: boolean;
      /** What auto-pay would tap (when it can pay), so the client can preview it. */
      autoPlan?: { id: ObjectId; ability: number; option: number }[];
      cancellable: boolean;
    }
  | {
      /** Engine can't automate this effect. Controller uses manual tools, then answers {kind:'done'}. */
      kind: 'manualResolve';
      text: string;
    }
  | {
      /** Make mana by choosing how many of each colour (Klauth "X mana in any combination of colors", Manamorphose,
       *  Crucible with X, "one mana of any color", "three mana of any one color"). The client shows a stepper per colour
       *  instead of a list of every combination. Answer {kind:'mana', mana}. */
      kind: 'chooseMana';
      cancellable: boolean;
    } & ManaPick
  | {
      /** Distribute `total` among targets (divided damage, counters, combat damage assignment). */
      kind: 'distribute';
      total: number;
      /** `lethal` (combat damage only): the least damage that is lethal to this creature. */
      targets: { ref: TargetRef; min: number; max?: number; lethal?: number }[];
      /** Trample: this target may get damage only once every other target has at least its `lethal` (702.19b). */
      defender?: TargetRef;
    }
);

export type DecisionResponse =
  | { kind: 'mulligan'; keep: boolean }
  | { kind: 'action'; actionId: string }
  | { kind: 'attackers'; attacks: { attacker: ObjectId; target: TargetRef }[] }
  | { kind: 'blockers'; blocks: { blocker: ObjectId; attacker: ObjectId }[] }
  | { kind: 'targets'; targets: Record<string, TargetRef[]> }
  | { kind: 'cards'; cards: ObjectId[] }
  | { kind: 'arrange'; piles: Record<string, ObjectId[]> }
  | { kind: 'options'; ids: string[] }
  | { kind: 'number'; value: number }
  | { kind: 'payMana'; auto: true }
  | {
      kind: 'payMana';
      auto: false;
      /** `mana`: a colour split for a source with `pick` (then `option` is ignored) */
      tap: { id: ObjectId; ability: number; option: number /* index into options */; mana?: ManaSymbol[] }[];
      usePool: Partial<ManaPool>;
      phyrexianLife: number; // how many phyrexian symbols paid with life
    }
  | { kind: 'distribute'; amounts: { ref: TargetRef; amount: number }[] }
  /** answer to chooseMana: exactly `amount` symbols, each one of `colors` (all the same when `oneColor`) */
  | { kind: 'mana'; mana: ManaSymbol[] }
  | { kind: 'done' }
  | { kind: 'cancel' };

// --------------------------------------------------------- manual tools ----
// Cockatrice-style table tools. Permission rules (enforced by the engine):
//  * Only the player holding priority or a manualResolve decision may use them.
//  * Self-scope ops (your own objects/zones/life/counters, your library, tokens for you) are always allowed then.
//  * Ops touching another player's objects, zones or life:
//      - during a manualResolve, allowed on the objects/players the resolving ability targets or names
//        ("affected"), otherwise
//      - rated games: refused;  unrated games: the affected player gets a chooseOption(purpose:'manualRequest')
//        consent decision first.
//  * Every op is logged publicly (kind:'manual') with the actor; hidden info stays hidden (e.g. 'lookAtTop' is private).

export type ManualOp =
  | { op: 'move'; card: ObjectId; to: ZoneName; position?: 'top' | 'bottom'; faceDown?: boolean; tapped?: boolean }
  | { op: 'tap'; card: ObjectId; tapped: boolean }
  | { op: 'counter'; target: TargetRef; counter: string; delta: number }
  | { op: 'life'; player: PlayerId; delta: number }
  | { op: 'commanderDamage'; player: PlayerId; commanderKey: CommanderKey; delta: number }
  | { op: 'createToken'; tokenScript: string; count: number; tapped?: boolean }
  | { op: 'createCopyToken'; of: ObjectId; count: number }
  | { op: 'draw'; count: number }
  | { op: 'mill'; count: number }
  | { op: 'shuffle' }
  | { op: 'reveal'; cards: ObjectId[]; to: PlayerId[] | 'all' }
  | { op: 'lookAtTop'; count: number } // opens an 'arrange' decision (top / bottom / graveyard piles) for the actor
  | { op: 'searchLibrary' } // opens a 'chooseCards' over the actor's library, chosen cards go to hand (move them after)
  | { op: 'transform'; card: ObjectId }
  | { op: 'turnFaceUp'; card: ObjectId }
  | { op: 'attach'; card: ObjectId; to: ObjectId | null }
  | { op: 'gainControl'; card: ObjectId; controller: PlayerId }
  | { op: 'addMana'; mana: Partial<ManaPool> }
  | { op: 'untapAll' }
  | { op: 'note'; text: string }
  /** Roll a die with `sides` sides (2 = flip a coin). The result is logged for everyone and uses the game's seeded RNG. */
  | { op: 'roll'; sides: number }
  /** Pick a player at random (all players still in the game). */
  | { op: 'randomPlayer' }
  /** Reveal the top card of your library to everyone. */
  | { op: 'revealTop' }
  /** Give a permanent a keyword (or take one away with remove), until end of turn or for as long as it stays on the battlefield. */
  | { op: 'keyword'; card: ObjectId; keyword: string; until: 'eot' | 'permanent'; remove?: boolean };

/** Anything a client can send for a game. */
export type GameInput =
  | { type: 'respond'; decisionId: number; response: DecisionResponse }
  | { type: 'manual'; op: ManualOp }
  | { type: 'setStops'; stops: StopSettings }
  | { type: 'concede' };

/** Steps where the player wants to receive priority even with an empty stack. Default = DEFAULT_STOPS. */
export interface StopSettings {
  myTurn: Step[];
  opponentsTurn: Step[];
  /**
   * Smart auto-pass (default true). When on, the engine does not offer priority to this player while their only legal
   * actions are passing and mana abilities (no castable spell, no activatable non-mana ability, no special action),
   * whether or not the stack is empty and regardless of `myTurn`/`opponentsTurn` stops (a stop only matters when there
   * is something to do). Derived from game state, never recorded as input. One exception: in your own main phases (steps
   * you listed in `myTurn`, empty stack) you still get priority while you control a permanent the engine only partly
   * automates, because the manual table tools are only usable while holding priority. Turn the setting off to always
   * receive priority at stops / when the stack is non-empty (e.g. to use the manual table tools at every step).
   */
  autoPassNoActions?: boolean;
  /**
   * Mana payment prompt policy (default 'whenUnambiguous'): 'always' = never show the pay panel when the solver can pay;
   * 'whenUnambiguous' = skip it when every solution taps the same set of (indistinguishable) sources; 'never' = always ask.
   */
  autoPay?: 'always' | 'whenUnambiguous' | 'never';
  /**
   * Auto-answer forced choices (default true): targets where every spec has exactly `min` legal targets, and card /
   * option choices with exactly one legal answer. A private log line "Auto-chose ..." is written for hidden-zone picks.
   */
  autoPick?: boolean;
  /**
   * Manual draw (default false): in your draw step the engine waits for you to draw (a chooseOption with purpose
   * 'turnDraw' and a single 'draw' option) instead of drawing for you. Purely a feel setting: the rules draw is the same.
   */
  manualDraw?: boolean;
  /**
   * Auto-yield (default none): names of cards whose triggered abilities you never want to stop for. While the top of the
   * stack is a trigger from a source with one of these names, you are not offered priority. Case-insensitive, max 50.
   */
  autoYield?: string[];
  /**
   * Watch list (default none): names of cards you always want to see coming. When an opponent casts one, you get
   * priority while it is on top of the stack even if you would auto-pass or have yielded. Case-insensitive, max 50.
   */
  watchFor?: string[];
  /**
   * Storage nudge (default true): at the last end step before your turn, offer to put a counter on each untapped storage land
   * you control (Crucible of the Spirit Dragon, Mercadian Bazaar ...), paying its cost with auto pay.
   */
  storeNudge?: boolean;
  /** Storage lands (card names) that always get their counter at that point, without asking. Case-insensitive, max 50. */
  autoStore?: string[];
}
/**
 * Default stops: your own two main phases, and the end step of opponents' turns. Upkeep / beginning of combat / your end step are
 * opt-in (Menu / Settings): with auto-pass on, a held instant otherwise cost one pass per step (upkeep, main 1, begin combat ...) every
 * turn. The declare-attackers decision is not a stop: it is asked whenever you have a creature that can attack, whatever the stops
 * or an active "pass until end of turn" yield say, so attacking never depends on stopping at beginning of combat.
 */
export const DEFAULT_STOPS: StopSettings = {
  myTurn: ['main1', 'main2'],
  opponentsTurn: ['end'],
};
// Engine rule: a player always gets priority when the stack is non-empty, or when something targets them or their
// permanents, or during declareBlockers when they are a defending player — stops only apply to empty-stack priority.

// ---------------------------------------------------------------- decks ----

export interface DeckList {
  name: string;
  format: FormatId;
  commanders: string[]; // card names (1, or 2 with partner/background)
  cards: { name: string; count: number }[]; // the 99 (excludes commanders)
}

export interface DeckValidation {
  ok: boolean;
  errors: string[];
  warnings: string[];
  size: number;
  colorIdentity: Color[];
  bracket: BracketEstimate;
}

export interface BracketEstimate {
  bracket: 1 | 2 | 3 | 4 | 5;
  label: string; // Exhibition / Core / Upgraded / Optimized / cEDH
  gameChangers: string[];
  massLandDenial: string[];
  extraTurns: string[];
  chainedExtraTurns: string[];
  earlyCombos: string[][];
  lateCombos: string[][];
  reasons: string[];
}

export const BRACKET_LABELS = ['', 'Exhibition', 'Core', 'Upgraded', 'Optimized', 'cEDH'] as const;

export interface FormatInfo {
  id: FormatId;
  name: string;
  enabled: boolean;
  minPlayers: number;
  maxPlayers: number;
  startingLife: number;
  deckSize: number; // including commanders
  /** Which entry of a card's `legal` counts here. */
  legality: CardFormat;
  /** Combat damage from one commander that loses the game; 0 = the format has no such rule. */
  commanderDamageLethal: number;
  /** Duel Commander 404.1: the first commander you cast from the command zone is the only one you can cast from there that game. */
  oneCommanderFromZone?: boolean;
  /** What leads a deck, and what it is called: a planeswalker with an instant or sorcery beside it, instead of a commander. */
  leader: 'commander' | 'Oathbreaker';
  /** Planeswalkers can lead a deck without saying so. */
  walkerCommanders?: boolean;
  /** CR 903.12e: a deck with a colorless commander may play basic lands of one basic land type. */
  colorlessBasics?: boolean;
  /** Nobody skips the draw of the first turn, not even with two players. */
  everyoneDraws?: boolean;
  /** Formats that sort decks into the five Commander brackets. */
  brackets: boolean;
  /** Planechase and Archenemy can be added to a game. */
  variants: boolean;
  /** CR 103.5c: free first mulligan in multiplayer games. */
  freeMulligan: 'always' | 'multiplayer' | 'never';
}

export const FORMATS: Record<FormatId, FormatInfo> = {
  commander: {
    id: 'commander',
    name: 'Commander',
    enabled: true,
    minPlayers: 2,
    maxPlayers: 4,
    startingLife: 40,
    deckSize: 100,
    legality: 'commander',
    leader: 'commander',
    commanderDamageLethal: 21,
    brackets: true,
    variants: true,
    freeMulligan: 'always', // casual Commander convention; all pods (incl. 1v1) get one free mulligan
  },
  'duel-commander': {
    id: 'duel-commander',
    name: 'Duel Commander',
    // https://www.duelcommander.org/rules/ (rules of 2025-09-29, read 2026-12-26). The banlist is in packages/carddb/src/duelCommander.ts.
    enabled: true,
    minPlayers: 2,
    maxPlayers: 2,
    startingLife: 20,
    deckSize: 100,
    legality: 'duelCommander',
    leader: 'commander',
    commanderDamageLethal: 0, // 403.1
    oneCommanderFromZone: true, // 404.1
    brackets: false,
    variants: false, // 302.3
    freeMulligan: 'never', // 401.2: London mulligan
  },
  brawl: {
    id: 'brawl',
    name: 'Brawl',
    // The format Wizards calls Brawl since December 2023 (https://magic.wizards.com/en/formats/brawl, read 2026-12-26): 100 cards, one
    // on one, cards that are on MTG Arena. Standard Brawl (60 cards) and Competitive Brawl are other formats. Cards: packages/carddb/src/brawl.ts.
    enabled: true,
    minPlayers: 2,
    maxPlayers: 2,
    startingLife: 25,
    deckSize: 100,
    legality: 'brawl',
    leader: 'commander',
    walkerCommanders: true,
    colorlessBasics: true,
    commanderDamageLethal: 0, // CR 903.12h
    brackets: false,
    variants: false,
    freeMulligan: 'always',
  },
  oathbreaker: {
    id: 'oathbreaker',
    name: 'Oathbreaker',
    // https://oathbreakermtg.org/rules/ and /faq/ (read 2026-12-26). The banlist is in packages/carddb/src/oathbreaker.ts.
    // Made for three or more players; two can play it here as well.
    enabled: true,
    minPlayers: 2,
    maxPlayers: 4,
    startingLife: 20,
    deckSize: 60,
    legality: 'oathbreaker',
    leader: 'Oathbreaker',
    everyoneDraws: true, // FAQ: mulligans and first-turn draws
    commanderDamageLethal: 0,
    brackets: false,
    variants: false,
    freeMulligan: 'always',
  },
};

export interface VariantView {
  kind: 'planechase' | 'archenemy';
  /** Cards left in the planar or scheme deck. */
  deckCount: number;
  /** Planechase: the face-up plane. */
  plane?: ObjectId;
  /** Planechase: what the next roll costs this turn (generic mana) and how many rolls were made. */
  dieCost?: number;
  rollsThisTurn?: number;
  lastRoll?: 'chaos' | 'planeswalk' | 'blank';
  /** Archenemy: who it is, and their face-up schemes (ongoing ones stay until abandoned). */
  archenemy?: PlayerId;
  schemes: ObjectId[];
  /** The scheme most recently set in motion (stays listed after a one-shot scheme goes back to the deck). */
  lastScheme?: { cardId: string; name: string; text: string };
}
