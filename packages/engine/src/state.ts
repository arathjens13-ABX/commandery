import type {
  PlayerId, ObjectId, ZoneName, Step, ManaPool, TargetRef, CommanderKey, Color, StopSettings, LogEntry, RevealWindow, ManaSymbol,
  GameResult, FormatId, CardFace, ScriptAbility,
} from '@commandery/shared';
import type { RngState } from './rng.js';
import type { Chars } from './characteristics.js';

export interface TokenArt { cardId?: string; faceIndex?: number; script?: string }

export interface GameObject {
  id: ObjectId;
  cardId: string | null;
  variant?: 'plane' | 'scheme';
  token?: { script: string; face: CardFace; art?: TokenArt };
  /** Layer-1 copy */
  copyFace?: CardFace;
  textMods?: { from: string; to: string; eot?: boolean }[];
  /** Exchange of Words */
  textBox?: { source: ObjectId; face: CardFace };
  owner: PlayerId;
  controller: PlayerId;
  zone: ZoneName;
  zoneOwner: PlayerId;
  faceIndex: number;
  faceDown: boolean;
  tapped: boolean;
  phasedOut: boolean;
  /** CR 613.7 */
  ts: number;
  ctrlTs: number;
  damage: number;
  /** CR 704.5h */
  deathtouched: boolean;
  counters: Record<string, number>;
  attachedTo?: ObjectId;
  /** CR 603.10a */
  lastAttachedTo?: ObjectId;
  isToken: boolean;
  commanderKey?: CommanderKey;
  signatureKey?: CommanderKey;
  intensity?: number;
  chosen: { color?: Color; /** two chosen colors (Seal of the Guildpact) */ colors?: Color[]; type?: string; player?: PlayerId; card?: ObjectId; type2?: string; typeTurn?: number; modes?: string[]; /** several chosen cards (Cataclysm) */ cards?: ObjectId[]; name?: string; number?: number; mode?: string; /** Garth One-Eye */ names?: string[]; room?: string; /** Favored Enemy */ noted?: string[]; /** ChooseDirection */ direction?: 'left' | 'right' };
  remembered: string[]; // object ids or "p:<player>"
  imprinted: string[];
  cast?: { from: ZoneName; x: number; kicked: number; alt?: string; manaSpent: number; colorsSpent: Color[]; kinds?: Record<string, number>; byColor?: Partial<Record<Color, number>>; paid?: Record<string, number | string | boolean>; via?: ObjectId; copied?: boolean };
  /** Adventure */
  onAdventure?: boolean;
  /** CR 702.143 */
  foretoldTurn?: number;
  /** CR 702.62 */
  suspended?: boolean;
  /** CR 702.35 */
  madness?: boolean;
  /** Per-turn flags */
  flags: Record<string, number | string | boolean>;
  regenThen?: (RegenThen | null)[];
  /** Mulligan / draw bookkeeping */
  drawnTurn?: number;
  /** Jandor's Ring */
  drawnNo?: number;
  /** Foretold, plotted, suspended, etc. */
  special?: Record<string, number | string | boolean>;
  /** Space Beleren */
  sector?: string;
  /** Ertai's Meddling */
  heldSpell?: StackItem;
  /** Exiled-with / linked reference. */
  linked?: ObjectId[];
  /** CR 701.40 */
  manifested?: boolean;
  /** CR 701.58 */
  cloaked?: boolean;
  /** CR 702.30 */
  echoDone?: boolean;
  /** CR 702.84 */
  unearthed?: boolean;
  /** CR 702.140 */
  mergedParts?: { cardId: string | null; faceIndex: number; isToken: boolean }[];
}

/** CR 113.7a, 400.7 */
export interface LKI {
  obj: GameObject;
  chars: Chars;
  /** zone it left */
  from: ZoneName;
}


export interface PlayerState {
  epic?: { card: GameObject; name: string }[];
  id: PlayerId;
  name: string;
  seat: number;
  life: number;
  poison: number;
  counters: Record<string, number>;
  mana: ManaPool;
  /** Savage Ventmaw, Grand Warlord Radha */
  manaKinds?: Record<string, Partial<Record<string, number>>>;
  persistentMana?: { turn: number; pool: Partial<Record<string, number>> };
  combatMana?: { turn: number; pool: Partial<Record<string, number>> };
  landsPlayed: number;
  status: 'playing' | 'lost' | 'won' | 'conceded' | 'draw';
  lossReason?: string;
  /** Commander keys this player owns. */
  commanderKeys: CommanderKey[];
  /** CR 903.10a */
  cmdrDamage: Record<CommanderKey, number>;
  cmdrCasts: Record<CommanderKey, number>;
  /** Oathbreaker */
  signatures?: Record<CommanderKey, { of: CommanderKey; casts: number }>;
  stops: StopSettings;
  yieldUntil?: { kind: 'stackResolves' | 'groupResolves' | 'endOfTurn' | 'myTurn'; items?: string[]; turn: number };
  mulligans: number;
  mulliganDone: boolean;
  triedDrawEmpty: boolean;
  maxHandSize: number;
  /** Path of Ancestry, Pyromancer's Goggles */
  spentHooks?: { source: ObjectId; controller: PlayerId; svar: string; svars: Record<string, string>; syms: ManaSymbol[]; addsCounters?: string; noCounter?: string; /** AddsKeywords$ */ addsKeywords?: { kw: string; valid: string; eot: boolean } }[];
  // per-turn counters
  spellsCast: number;
  spellsCastGame?: number;
  cardsDrawn: number;
  lifeGained: number;
  lifeLost: number;
  landsPlayableExtra: number;
  eliminatedTurn?: number;
  /** Names of dungeons completed (309.7). */
  dungeonsCompleted?: string[];
  /** CR 702.131 */
  cityBlessing?: boolean;
  /** Storied */
  enduringStory?: boolean;
  /** Bookkeeping NoteCards$ */
  notes?: Record<string, ObjectId[]>;
  /** CR 701.54 */
  ringTempted?: number;
  extraTurnsTaken?: number;
  ringBearer?: ObjectId;
  /** CR 702.179 */
  speed?: number;
  /** SkipPhase */
  skipSteps?: { what: string; once: boolean; turn?: number; nextTurn?: boolean; since: number }[];
}

export interface ContEffect {
  name?: string;
  /** ForgetCounter$: Aquitect's Will */
  whileCounter?: string;
  /** Garland, Royal Kidnapper */
  whileMonarch?: PlayerId;
  id: number;
  ts: number;
  from?: string;
  controller: PlayerId;
  source?: ObjectId;
  duration: 'eot' | 'forever' | 'yourNextTurn' | 'whileSource' | 'whileControl' | 'endOfCombat' | 'untilLeaves'
    | 'yourNextUntap' | 'yourNextUpkeep' | 'nextEndStep' | 'nextTurnEnd' | 'endOfYourNextTurn' | 'atYourNextUpkeep' | 'atYourNextEndStep';
  /** GainControl LoseControl$ lists */
  ends?: { loseControl?: boolean; untap?: boolean; leaves?: boolean; faceDown?: boolean; unattach?: boolean;
    check?: { value: string; compare: string; svars: Record<string, string> } };
  /** The One Ring, Teferi's Protection */
  protectsPlayer?: PlayerId;
  /** Gilded Light, Blossoming Calm, Veil of Summer */
  playerKeywords?: { player: PlayerId; keywords: string[] };
  protectsFrom?: string[];
  /** Azor, the Lawbringer */
  onlyTurnOf?: PlayerId;
  untilPlayer?: PlayerId;
  turn: number;
  /** Fixed affected objects (Pump etc.) */
  objs?: ObjectId[];
  /** Or a filter evaluated live. */
  filter?: string;
  mods: Mods;
  playerFx?: { player: PlayerId; key: string; value: number | string | boolean }[];
  st?: { line: ScriptAbility; svars: Record<string, string>; remembered: string[]; sourceName: string };
  repl?: { line: ScriptAbility; svars: Record<string, string>; remembered: string[]; sourceName: string; imprinted?: string[]; left?: number; spent?: boolean };
  abilities?: { list: import('@commandery/shared').ScriptAbility[]; svars: Record<string, string>; remembered: string[]; sourceName: string; delayed?: number[]; forgetMoved?: 'exile' };
  shield?: { target: import('@commandery/shared').TargetRef; remaining: number; combatOnly?: boolean; sourceName: string; then?: { sub: string; svars: Record<string, string>; on: import('@commandery/shared').TargetRef } };
}

export interface Mods {
  /** Quicksilver Elemental */
  gainedAbilities?: { abilities: ScriptAbility[]; svars: Record<string, string> };
  addPower?: number;
  addToughness?: number;
  setPower?: number;
  setToughness?: number;
  addKeywords?: string[];
  removeKeywords?: string[];
  /** CantHaveKeyword$: Arcane Lighthouse */
  cantHaveKeywords?: string[];
  removeAllAbilities?: boolean;
  /** Blood Sun */
  removeNonMana?: boolean;
  setName?: string;
  /** Spy Kit */
  allCreatureNames?: boolean;
  removeAbilityRaw?: string[];
  /** Marks a Licid-style Animate */
  licid?: boolean;
  addTypes?: string[];
  removeTypes?: string[];
  removeSupertypes?: string[];
  addSubtypes?: string[];
  removeSubtypes?: string[];
  removeCreatureTypes?: boolean;
  /** Amoeboid Changeling, Mirror Entity */
  allCreatureTypes?: boolean;
  setColors?: Color[];
  addColors?: Color[];
  switchPT?: boolean;
  addScripts?: { kind: 'SP' | 'AB' | 'T' | 'S' | 'R'; ab: ScriptAbility; svars: Record<string, string> }[];
  control?: PlayerId;
  prevControl?: Record<ObjectId, PlayerId>;
  /** Copy effect (layer 1) */
  copyFace?: CardFace;
  cantAttack?: boolean;
  cantBlock?: boolean;
  mustAttack?: boolean;
  /** CR 701.15 */
  goadedBy?: PlayerId;
  landTypeSet?: boolean;
  addPowerExpr?: string;
  addToughnessExpr?: string;
}

export interface DelayedTrigger {
  id: number;
  controller: PlayerId;
  source?: ObjectId;
  sourceName: string;
  mode: string;
  params: Record<string, string>;
  execute: ScriptAbility;
  svars: Record<string, string>;
  remembered: string[];
  oneShot: boolean;
  turn: number;
  expireEndOfTurn?: boolean;
  /** Jace, Architect of Thought */
  lasts?: { duration: ContEffect['duration']; untilPlayer: PlayerId; untap?: boolean };
  lki?: LKI;
  imprinted?: ObjectId[];
}

export interface PendingTrigger {
  id: number;
  source: ObjectId;
  lki?: LKI;
  controller: PlayerId;
  ability: ScriptAbility;
  trigger: ScriptAbility;
  svars: Record<string, string>;
  event: GameEvent;
  isDelayed?: boolean;
  remembered?: string[];
  desc?: string;
  imprinted?: ObjectId[];
  extraFrom?: string;
}

export interface GameEvent {
  type: string;
  card?: ObjectId;
  oldId?: ObjectId;
  cardLki?: LKI;
  from?: ZoneName;
  to?: ZoneName;
  player?: PlayerId; // acting / affected player
  source?: ObjectId;
  sourceLki?: LKI;
  target?: TargetRef;
  amount?: number;
  isCombat?: boolean;
  phase?: string;
  attackers?: ObjectId[];
  defender?: TargetRef;
  blockers?: ObjectId[];
  extra?: Record<string, unknown>;
}

export interface CombatAttacker {
  id: ObjectId;
  target: TargetRef;
  defender: PlayerId;
  blockedBy: ObjectId[];
  blocked: boolean;
  forced?: boolean;
  /** CR 702.22 */
  band?: number;
  firstStrikeDone?: boolean;
  dealtFirstStrike?: boolean;
}

export interface CombatState {
  attackers: CombatAttacker[];
  /** attackers declared yet? */
  attackersDeclared: boolean;
  blockersDeclared: boolean;
  blocks: Record<ObjectId, ObjectId[]>;
  dealtFirstStrike: ObjectId[];
}

export interface StackItem {
  // March of Otherworldly Light
  announced?: Record<string, string>;
  id: ObjectId;
  kind: 'spell' | 'activated' | 'triggered';
  /** For spells */
  sourceId: ObjectId;
  sourceLki?: LKI;
  sourceName: string;
  controller: PlayerId;
  ability: ScriptAbility;
  svars: Record<string, string>;
  targets: Record<string, TargetRef[]>;
  x: number;
  modes: string[]; // chosen SVar names for Charm
  alt?: string;
  kicked: number;
  castFrom?: ZoneName;
  /** Return to Dust */
  castInOwnMain?: boolean;
  isCopy: boolean;
  exileAfter?: boolean;
  text: string;
  /** Event data for triggered abilities */
  event?: GameEvent;
  /** The trigger itself (for TriggeredCard etc.) */
  trigger?: ScriptAbility;
  remembered?: string[];
  manual?: boolean;
  manaSpent?: { kinds?: Record<string, number>; total: number; colors: Color[]; byColor?: Partial<Record<Color, number>> };
  /** Triggers */
  by?: string;
  extraFrom?: string;
  /** Spell-specific */
  faceIndex?: number;
  paid?: Record<string, number | string | boolean>;
  chosen?: Record<string, string>;
  abilityIndex?: number;
  scratch?: Record<string, unknown>;
}

export interface TurnInfo {
  mustBlock?: Record<ObjectId, ObjectId | ''>;
  /** Lost in Thought, Volrath's Curse */
  ignored?: ObjectId[];
  /** Guardian Archon */
  playerProt?: Record<PlayerId, PlayerId[]>;
  /** Lumbering Laundry */
  lookFaceDown?: PlayerId[];
  cast: Record<PlayerId, { id: ObjectId; cardId: string | null; types: string[]; cmc: number; colors: Color[] }[]>;
  diedCreatures: { id: ObjectId; owner: PlayerId; controller: PlayerId; cardId: string | null }[];
  entered: { id: ObjectId; oldId?: ObjectId; owner: PlayerId; controller: PlayerId; types: string[]; from: ZoneName; to: ZoneName; cardId: string | null; cause?: string }[];
  attacked: ObjectId[];
  landsPlayed: number;
  activations: Record<string, number>;
  damageDealtToPlayers: Record<PlayerId, number>;
  /** Knights of the Black Rose */
  monarchAtStart?: PlayerId;
  combatDamageDealtBy: ObjectId[];
  damageTo?: Record<ObjectId, ObjectId[]>;
  /** Blazing Effigy, Grothama, All-Devouring, Tangled Colony */
  damageRecv?: { to: ObjectId; src: ObjectId; amt: number }[];
  tally?: Record<string, number>;
  activatedLog?: { id: ObjectId; controller: PlayerId; loyalty: boolean; equip: boolean; exhaust?: boolean; cycling?: boolean }[];
  sacrificedIds?: { by: PlayerId; id: ObjectId }[];
}

export interface LastTurn {
  lifeLost: Record<PlayerId, number>;
  drew: Record<PlayerId, number>;
  nonCombatDamaged: PlayerId[];
  entered: TurnInfo['entered'];
}

export interface GameState {
  /** Space Beleren */
  chosenSector?: string;
  /** Karn Liberated */
  restart?: { by: PlayerId; cards: { cardId: string; owner: PlayerId }[] };
  /** Illusionary Mask */
  maskMana?: { total: number; byColor?: Partial<Record<string, number>> };
  /** First Response, Command the Stage */
  lastTurn?: LastTurn;
  /** Invasion of Fiora */
  cdmgSince?: Record<PlayerId, boolean>;
  gameId: string;
  format: FormatId;
  rated: boolean;
  status: 'mulligan' | 'playing' | 'finished';
  turn: number;
  activePlayer: PlayerId;
  step: Step;
  priority: PlayerId | null;
  startingPlayer: PlayerId;
  seatOrder: PlayerId[];
  players: PlayerState[];
  objects: Record<ObjectId, GameObject>;
  lists: Record<PlayerId, { library: ObjectId[]; hand: ObjectId[]; graveyard: ObjectId[]; exile: ObjectId[]; command: ObjectId[] }>;
  battlefield: ObjectId[];
  stack: StackItem[];
  combat: CombatState | null;
  effects: ContEffect[];
  delayed: DelayedTrigger[];
  nextSpellGrants?: { id: number; controller: PlayerId; filter: string; keywords: string[]; turn: number; source?: ObjectId; /** Yidris, Maelstrom Wielder */ every?: boolean; forever?: boolean; free?: string[] }[];
  playGrants?: PlayGrant[];
  pending: PendingTrigger[];
  lki: Record<ObjectId, LKI>;
  /** Left the stack with a trigger still waiting on it, CR 608.2h */
  left?: Record<string, { item: StackItem; obj?: GameObject }>;
  lkiOrder: ObjectId[];
  rng: RngState;
  nextObj: number;
  nextTs: number;
  nextDecision: number;
  nextSeq: number;
  nextMisc: number;
  log: LogEntry[];
  monarch?: PlayerId;
  initiative?: PlayerId;
  dayNight?: 'day' | 'night';
  /** Planechase / Archenemy (variant.ts). */
  variant?: import('./variant.js').VariantState;
  prevActive?: PlayerId;
  lastTurnSpells?: { total: number; max: number };
  revealed: RevealWindow[];
  nextReveal: number;
  /** CR 903.9a */
  cmdrZoneCheck: ObjectId[];
  /** CR 610.3, 800.4a */
  heldReturns?: { holds: string; counters: string; host: PlayerId }[];
  turnInfo: TurnInfo;
  turnStartTs: Record<PlayerId, number>;
  turnEndTs?: Record<PlayerId, number>;
  lastActive?: PlayerId;
  /** Extra turns queue (LIFO) */
  extraTurns: PlayerId[];
  extraTurnNoUntap?: number[];
  extraTurnNow?: number;
  noUntapTurn?: number;
  extraTurnHooks?: { at: number; dt: DelayedTrigger }[];
  /** Illusion of Choice */
  voteControl?: { by: PlayerId; turn: number };
  controlNext?: { player: PlayerId; by: PlayerId; combat?: boolean }[];
  controlled?: { player: PlayerId; by: PlayerId; combat?: boolean };
  skipTurn: Record<PlayerId, number>;
  result?: GameResult;
  turnsTaken: Record<PlayerId, number>;
  lastTurnAttacked?: Record<PlayerId, PlayerId[]>;
  firstTurnDone: boolean;
  turnAborted: boolean;
  /** Time Stop, Sundial, Dawn Tyrant, Mandate of Peace */
  endTurnNow?: boolean;
  endCombatNow?: boolean;
  /** turn order runs backwards (Aeon Engine) */
  reversed?: boolean;
  lastDirection?: 'left' | 'right';
  /** Odric, Master Tactician */
  blockDeciders?: { by: PlayerId; affected: string; turn: number }[];
  /** Master Warcraft */
  attackDeciders?: { by: PlayerId; turn: number }[];
  ver: number;
  /** Public version counter for `Game.version()` */
  version: number;
  /** Extra phases / combat requests */
  extraCombats: number;
  extraPhases?: { after: string; followedByMain: boolean; steps?: Step[]; delayed?: DelayedTrigger }[];
  /** Ability-use counters for ActivationLimit */
  abilityUses: Record<string, number>;
  /** Tracks per-turn "Spells cast count" for storm. */
  stormCount: number;
  /** Mulligan phase pointer */
  mulliganPhase?: boolean;
  /** Elimination order */
  elimGroups: PlayerId[][];
}

export const STEP_ORDER: Step[] = [
  'untap', 'upkeep', 'draw', 'main1', 'beginCombat', 'declareAttackers', 'declareBlockers', 'firstStrikeDamage',
  'combatDamage', 'endCombat', 'main2', 'end', 'cleanup',
];

export function newTurnInfo(monarch?: PlayerId): TurnInfo {
  return { cast: {}, diedCreatures: [], entered: [], attacked: [], landsPlayed: 0, activations: {}, damageDealtToPlayers: {}, combatDamageDealtBy: [], ...(monarch ? { monarchAtStart: monarch } : {}) };
}

export interface PlayGrant {
  /** Osteomancer Adept */
  raiseCost?: string;
  /** Chiss-Goria, Forge Tyrant */
  affinity?: string;
  /** "that spell has undaunted" (Durnan) */
  undaunted?: boolean;
  id: number;
  /** Condition$ PlayerTurn: Hama, the Bloodbender */
  ownTurn?: boolean;
  /** Xander's Pact */
  altCost?: string;
  anyMana?: 'color' | 'type';
  /** CheckSVar$ on the static */
  check?: { svar: string; cmp?: string; svars: Record<string, string> };
  player: PlayerId;
  objs: ObjectId[];
  free: boolean;
  limit?: number;
  until: 'eot' | 'yourNextTurn' | 'endOfYourNextTurn' | 'endOfCombatYourNextTurn' | 'forever' | 'whileSource';
  turn: number;
  taken: number;
  timer?: PlayerId;
  source?: ObjectId;
  sourceName: string;
}

export interface RegenThen { ability: ScriptAbility; svars: Record<string, string>; controller: PlayerId; source?: ObjectId; remembered: string[] }
