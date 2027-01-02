import type { ArtCode } from './art.js';
import type { PickRule } from './pickRule.js';
import type { CardFormat, Color } from './cards.js';

export type PlayerId = string;
/** CR 400.7 */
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

export type CommanderKey = string;

// ---------------------------------------------------------------- views ----

export type PlayWait = 'timing' | 'step' | 'landUsed' | 'mana' | 'cost' | 'targets' | 'stopped' | 'splitSecond';

export interface PlayState {
  cost?: string;
  wait?: PlayWait;
  /** Missing mana, as symbols */
  short?: string;
}

export interface CardView {
  id: ObjectId;
  cardId?: string;
  name?: string;
  owner: PlayerId;
  controller: PlayerId;
  zone: ZoneName;
  faceIndex: number;
  faceDown: boolean;
  tapped: boolean;
  summoningSick: boolean;
  phasedOut?: boolean;
  isToken: boolean;
  isCommander: boolean;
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
  /** CR 701.60 */
  suspected?: boolean;
  /** Prepared */
  prepared?: { name: string; manaCost: string; typeLine: string; text: string };
  keywords: string[];
  text?: string;
  attachedTo?: ObjectId;
  attachments: ObjectId[];
  attacking?: TargetRef;
  blocking?: ObjectId[]; // attackers this creature blocks
  blockedBy?: ObjectId[];
  /** Token script id for token art lookup. */
  tokenScript?: string;
  /** Token copies of a card */
  artCardId?: string;
  artFace?: number;
  support?: 'full' | 'partial' | 'manual';
  chosenTypes?: string[];
  /** Arcane Bombardment: cards in exile */
  exiledWith?: string[];
  /** Space Beleren */
  sector?: string;
  revealed?: boolean;
  /** Only for the player who may play it */
  play?: PlayState;
}

export interface CommanderState {
  key: CommanderKey;
  cardId: string;
  name: string;
  objectId?: ObjectId;
  zone: ZoneName;
  timesCastFromCommandZone: number;
  tax: number; // 2 × timesCastFromCommandZone
  cost?: string;
  castWait?: 'timing' | 'mana' | 'other' | 'oathbreaker';
  locked?: boolean;
  signatureOf?: CommanderKey;
}

export interface PlayerView {
  id: PlayerId;
  name: string;
  seat: number;
  life: number;
  poison: number;
  commanderDamageTaken: Record<CommanderKey, number>;
  counters: Record<string, number>; // energy, experience, rad, ...
  handCount: number;
  libraryCount: number;
  manaPool: ManaPool;
  commanders: CommanderState[];
  landsPlayedThisTurn: number;
  deckList?: { name: string; count: number; types: string[]; cmc: number }[];
  turnStats?: { spellsCast: number; cardsDrawn: number; lifeGained: number; lifeLost: number };
  turnsTaken?: number;
  status: 'playing' | 'lost' | 'won' | 'conceded' | 'draw';
  lossReason?: string;
  isMonarch?: boolean;
  hasInitiative?: boolean;
  /** Completed dungeon names (309.7). */
  dungeonsCompleted?: string[];
  hasCityBlessing?: boolean;
  ringLevel?: number;
  /** Speed (Aetherdrift), 1 to 4. */
  speed?: number;
}

export interface StackItemView {
  id: ObjectId;
  sourceId?: ObjectId;
  cardId?: string;
  controller: PlayerId;
  kind: 'spell' | 'activated' | 'triggered';
  name: string;
  text: string;
  targets: TargetRef[];
  x?: number;
  modes?: string[]; // chosen mode labels
  alt?: string;
  kicked?: number; // times kicked
  castFrom?: ZoneName;
  isCopy?: boolean;
  manual?: boolean;
  /** Triggered abilities */
  by?: { id: ObjectId; name: string };
  /** Panharmonicon */
  extraFrom?: string;
}

export interface LingeringEffect {
  id: string;
  kind: 'soon' | 'lasting' | 'always';
  controller: PlayerId;
  /** The card it comes from. */
  name: string;
  sourceId?: ObjectId;
  text: string;
  until?: 'turn' | 'combat' | 'nextTurn' | 'endOfNextTurn' | 'duringTurn' | 'card' | 'control' | 'tapped' | 'counter' | 'game';
  untilPlayer?: PlayerId;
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
  text: string;
  kind: 'game' | 'action' | 'manual' | 'chat' | 'system' | 'private';
  player?: PlayerId;
  refs?: Record<ObjectId, LogRef>;
  choice?: { player: PlayerId; type: string; source?: string };
  by?: string;
  extraFrom?: string;
  visibleTo?: PlayerId[];
}

/** Whose turn each turn was */
export function turnOwners(log: readonly LogEntry[]): Map<number, PlayerId> {
  return new Map(log.filter((e) => e.player && /^Turn \d+:/.test(e.text)).map((e) => [e.turn, e.player!]));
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
  you: PlayerId | null;
  status: 'mulligan' | 'playing' | 'finished';
  dayNight?: 'day' | 'night';
  variant?: VariantView;
  turn: number;
  activePlayer: PlayerId;
  step: Step;
  priorityPlayer: PlayerId | null;
  /** In seat / turn order. */
  players: PlayerView[];
  objects: Record<ObjectId, CardView>;
  zones: Record<
    PlayerId,
    {
      hand: ObjectId[];
      libraryCount: number;
      libraryTopKnown?: ObjectId;
      graveyard: ObjectId[];
      exile: ObjectId[];
      command: ObjectId[];
      battlefield: ObjectId[];
    }
  >;
  stack: StackItemView[];
  /** CR 608 */
  resolving?: StackItemView;
  /** Absent in replays recorded before it existed. */
  lingering?: LingeringEffect[];
  combat: { attackers: { id: ObjectId; target: TargetRef; blockedBy: ObjectId[] }[] } | null;
  revealed: RevealWindow[];
  pending: PendingView | null;
  log: LogEntry[];
  version: number;
  result?: GameResult;
  dealt?: Record<PlayerId, string>;
  /** Chosen art: owner, then card id */
  art?: Record<PlayerId, Record<string, ArtCode>>;
  /** Guided first game: the coach is on and there is no clock */
  guided?: boolean;
}

export type PendingView =
  | { player: PlayerId; mine: true; decision: Decision }
  | { player: PlayerId; mine: false; kind: Decision['kind']; prompt: string };

export interface GameResult {
  winner: PlayerId | null; // null = draw
  placements: PlayerId[][];
  turns: number;
  reason: string;
  abandoned?: boolean;
}

// ------------------------------------------------------------ decisions ----

export type LegalAction =
  | {
      id: string;
      type: 'pass';
      label: string;
      until?: 'stackResolves' | 'groupResolves' | 'endOfTurn' | 'myTurn';
      count?: number;
    }
  | { id: string; type: 'playLand'; card: ObjectId; faceIndex?: number; label: string }
  | {
      id: string;
      type: 'cast';
      card: ObjectId;
      faceIndex?: number; // MDFC back / adventure / split half
      alt?: string;
      label: string;
      costText: string;
      affordable?: boolean;
    }
  | {
      id: string;
      type: 'activate';
      card: ObjectId;
      ability: number;
      label: string;
      costText: string;
      isManaAbility: boolean;
      affordable?: boolean;
    }
  | {
      id: string;
      type: 'special';
      card: ObjectId;
      special: 'turnFaceUp' | 'foretell' | 'suspend' | 'plot' | 'planarDie' | 'repeat' | 'other';
      label: string;
      costText: string;
    };

export interface TargetSpec {
  id: string;
  prompt: string;
  does?: string;
  says?: string;
  min: number;
  max: number;
  legal: TargetRef[];
}

export interface ChoiceOption {
  id: string;
  label: string;
  hint?: string;
  disabled?: boolean;
  botSkip?: boolean;
  ref?: TargetRef;
}

export interface ManaPick {
  amount: number;
  /** allowed symbols, in WUBRGC order */
  colors: ManaSymbol[];
  /** Gilded Lotus */
  oneColor?: boolean;
  /** Firemind Vessel, Guild Globe */
  different?: boolean;
  note?: string;
}

export function validManaPick(pick: ManaPick, mana: readonly ManaSymbol[]): boolean {
  if (mana.length !== pick.amount) return false;
  if (!mana.every((sy) => pick.colors.includes(sy))) return false;
  if (pick.oneColor && mana.some((sy) => sy !== mana[0])) return false;
  if (pick.different && new Set(mana).size !== mana.length) return false;
  return true;
}

/** A sensible colour split */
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
    const need = new Map<ManaSymbol, number>(cols.map((c) => [c, want(c)]));
    while (left > 0) {
      let best: ManaSymbol | null = null;
      for (const c of order) if (need.get(c)! > 0 && (!best || need.get(c)! > need.get(best)!)) best = c;
      if (!best) break;
      need.set(best, need.get(best)! - 1);
      counts.set(best, counts.get(best)! + 1);
      left--;
    }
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
  | 'optional'
  | 'optionalTrigger'
  | 'replacement'
  | 'commanderZone' // move commander to command zone?
  | 'color'
  | 'type'
  | 'name'
  | 'player'
  | 'manualRequest' // consent to an opponent's manual op (unrated)
  | 'storeCounter'
  | 'turnDraw'
  | 'repeat'
  | 'other';

/** Ghostly Prison, Archangel of Tithes */
export interface CombatCost {
  doing: 'attack' | 'block';
  creatures: { id: ObjectId; state: 'now' | 'waiting' | 'paid' | 'unpaid' }[];
  by: string[];
}

export type AskStage = 'casting' | 'using' | 'trigger' | 'resolving' | 'entering' | 'replacing' | 'other';
/** Reason for a choice */
export interface AskWhy {
  name: string;
  stage: AskStage;
  kind?: StackItemView['kind'];
  by?: PlayerId;
  card?: CardView;
  text?: string;
  /** Rite of Replication making a Clone */
  because?: string;
}

/** What happens to what you pick */
export interface PickFate {
  /** "put into your hand", "exile", "deal 3 damage to" */
  does?: string;
  rest?: string;
}

export type Decision = { id: number; player: PlayerId; prompt: string; sourceId?: ObjectId; combatCost?: CombatCost; why?: AskWhy; pick?: PickFate } & (
  | { kind: 'mulligan'; mulligansTaken: number; freeMulligan: boolean; hand: ObjectId[] }
  | {
      kind: 'priority';
      actions: LegalAction[];
      manualAllowed: boolean;
    }
  | { kind: 'declareAttackers'; attackers: { id: ObjectId; canAttack: TargetRef[]; mustAttack?: boolean }[] }
  | {
      kind: 'declareBlockers';
      attackers: ObjectId[];
      blockers: { id: ObjectId; canBlock: ObjectId[]; maxBlocks: number }[];
      minBlockers?: Record<ObjectId, number>;
    }
  | {
      kind: 'chooseTargets';
      specs: TargetSpec[];
      cancellable: boolean;
      /** Deflecting Swat: what the cancel button says */
      decline?: string;
      /** Blood Artist: several triggers of one card at once */
      repeat?: { index: number; of: number };
    }
  | {
      kind: 'chooseCards';
      purpose?: ChoicePurpose;
      from: ObjectId[];
      min: number;
      max: number;
      rule?: PickRule;
      suggested?: ObjectId[];
      cancellable: boolean;
    }
  | {
      /** Split cards into ordered piles */
      kind: 'arrange';
      cards: ObjectId[];
      piles: { id: string; label: string; min: number; max: number; ordered: boolean }[];
    }
  | { kind: 'chooseOption'; purpose: ChoicePurpose; options: ChoiceOption[]; min: number; max: number; cancellable: boolean }
  | { kind: 'chooseNumber'; purpose: ChoicePurpose; min: number; max: number; cancellable: boolean; /** Repeating a combo: useful places to stop */ stops?: { label: string; value: number }[] }
  | {
      kind: 'payMana';
      cost: string;
      pool: ManaPool;
      sources: {
        id: ObjectId;
        ability: number;
        options: ManaSymbol[][];
        activationCostText?: string;
        units?: number;
        pick?: ManaPick;
      }[];
      phyrexian: number;
      canAutoPay: boolean;
      autoPlan?: { id: ObjectId; ability: number; option: number }[];
      cancellable: boolean;
    }
  | {
      kind: 'manualResolve';
      text: string;
    }
  | {
      /** Manamorphose */
      kind: 'chooseMana';
      cancellable: boolean;
    } & ManaPick
  | {
      kind: 'distribute';
      total: number;
      targets: { ref: TargetRef; min: number; max?: number; lethal?: number }[];
      /** CR 702.19b */
      defender?: TargetRef;
    }
);

export type DecisionResponse =
  | { kind: 'mulligan'; keep: boolean }
  | { kind: 'action'; actionId: string }
  | { kind: 'attackers'; attacks: { attacker: ObjectId; target: TargetRef }[] }
  | { kind: 'blockers'; blocks: { blocker: ObjectId; attacker: ObjectId }[] }
  | { kind: 'targets'; targets: Record<string, TargetRef[]>; /** same targets for the rest of the triggers */ forRest?: boolean }
  | { kind: 'cards'; cards: ObjectId[] }
  | { kind: 'arrange'; piles: Record<string, ObjectId[]> }
  | { kind: 'options'; ids: string[] }
  | { kind: 'number'; value: number }
  | { kind: 'payMana'; auto: true }
  | {
      kind: 'payMana';
      auto: false;
      tap: { id: ObjectId; ability: number; option: number /* index into options */; mana?: ManaSymbol[] }[];
      usePool: Partial<ManaPool>;
      phyrexianLife: number; // how many phyrexian symbols paid with life
    }
  | { kind: 'distribute'; amounts: { ref: TargetRef; amount: number }[] }
  | { kind: 'mana'; mana: ManaSymbol[] }
  | { kind: 'done' }
  | { kind: 'cancel' };

// --------------------------------------------------------- manual tools ----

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
  | { op: 'lookAtTop'; count: number }
  | { op: 'searchLibrary' }
  | { op: 'transform'; card: ObjectId }
  | { op: 'turnFaceUp'; card: ObjectId }
  | { op: 'attach'; card: ObjectId; to: ObjectId | null }
  | { op: 'gainControl'; card: ObjectId; controller: PlayerId }
  | { op: 'addMana'; mana: Partial<ManaPool> }
  | { op: 'untapAll' }
  | { op: 'note'; text: string }
  | { op: 'roll'; sides: number }
  | { op: 'randomPlayer' }
  | { op: 'revealTop' }
  | { op: 'keyword'; card: ObjectId; keyword: string; until: 'eot' | 'permanent'; remove?: boolean };

export type GameInput =
  | { type: 'respond'; decisionId: number; response: DecisionResponse }
  | { type: 'manual'; op: ManualOp }
  | { type: 'setStops'; stops: StopSettings }
  | { type: 'concede' };

export interface StopSettings {
  myTurn: Step[];
  opponentsTurn: Step[];
  autoPassNoActions?: boolean;
  autoPay?: 'always' | 'whenUnambiguous' | 'never';
  autoPick?: boolean;
  manualDraw?: boolean;
  autoYield?: string[];
  watchFor?: string[];
  /** Crucible of the Spirit Dragon, Mercadian Bazaar */
  storeNudge?: boolean;
  autoStore?: string[];
}
/** Default stops */
export const DEFAULT_STOPS: StopSettings = {
  myTurn: ['main1', 'main2'],
  opponentsTurn: ['end'],
};
// Engine rule

// ---------------------------------------------------------------- decks ----

export interface DeckList {
  name: string;
  format: FormatId;
  commanders: string[];
  cards: { name: string; count: number }[]; // the 99 (excludes commanders)
  /** Chosen art by card id */
  art?: Record<string, ArtCode>;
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
  label: string;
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
  legality: CardFormat;
  commanderDamageLethal: number;
  /** CR 404.1 */
  oneCommanderFromZone?: boolean;
  leader: 'commander' | 'Oathbreaker';
  walkerCommanders?: boolean;
  /** CR 903.12e */
  colorlessBasics?: boolean;
  everyoneDraws?: boolean;
  brackets: boolean;
  variants: boolean;
  /** CR 103.5c */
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
    freeMulligan: 'always',
  },
  'duel-commander': {
    id: 'duel-commander',
    name: 'Duel Commander',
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
    freeMulligan: 'never', // CR 401.2
  },
  brawl: {
    id: 'brawl',
    name: 'Brawl',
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
    enabled: true,
    minPlayers: 2,
    maxPlayers: 4,
    startingLife: 20,
    deckSize: 60,
    legality: 'oathbreaker',
    leader: 'Oathbreaker',
    everyoneDraws: true, // FAQ
    commanderDamageLethal: 0,
    brackets: false,
    variants: false,
    freeMulligan: 'always',
  },
};

export interface VariantView {
  kind: 'planechase' | 'archenemy';
  deckCount: number;
  /** Planechase */
  plane?: ObjectId;
  /** Planechase */
  dieCost?: number;
  rollsThisTurn?: number;
  lastRoll?: 'chaos' | 'planeswalk' | 'blank';
  /** Archenemy */
  archenemy?: PlayerId;
  schemes: ObjectId[];
  lastScheme?: { cardId: string; name: string; text: string };
}
