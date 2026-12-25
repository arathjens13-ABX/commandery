// ============================================================================
// MockGame — WS-0 stand-in that implements the Game contract with a scripted
// cycle through EVERY Decision kind. Lets the server and web client be built and
// tested end-to-end before the real engine is ready. Not used in production.
// ============================================================================
import type {
  CardView, Decision, DecisionResponse, GameResult, GameView, LogEntry, ManualOp, PlayerId, PlayerView,
  StopSettings, TargetRef, ObjectId,
} from '@commandery/shared';
import type { Game, GameConfig, InputResult, RecordedInput } from './api.js';

const EMPTY_POOL = { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 };

/** Order in which the mock asks for decisions (cycled). */
const SCRIPT: Decision['kind'][] = [
  'mulligan', 'arrange', 'priority', 'payMana', 'chooseTargets', 'priority', 'declareAttackers', 'declareBlockers',
  'distribute', 'chooseOption', 'chooseNumber', 'chooseCards', 'manualResolve', 'priority',
];

export function createMockGame(config: Pick<GameConfig, 'gameId' | 'format'> & { seats: { id: PlayerId; name: string; commanderName?: string }[] }): Game {
  return new MockGame(config);
}

class MockGame implements Game {
  readonly id: string;
  readonly format: GameConfig['format'];
  private seats: { id: PlayerId; name: string; commanderName?: string }[];
  private step = 0;
  private decisionId = 0;
  private ver = 1;
  private logs: LogEntry[] = [];
  private inputs: RecordedInput[] = [];
  private life: Record<PlayerId, number> = {};
  private status: Record<PlayerId, PlayerView['status']> = {};
  private turn = 1;
  private res: GameResult | null = null;
  private objects: Record<ObjectId, CardView> = {};
  private current: Decision | null = null;

  constructor(cfg: Pick<GameConfig, 'gameId' | 'format'> & { seats: { id: PlayerId; name: string; commanderName?: string }[] }) {
    this.id = cfg.gameId;
    this.format = cfg.format;
    this.seats = cfg.seats;
    let n = 0;
    for (const s of this.seats) {
      this.life[s.id] = 40;
      this.status[s.id] = 'playing';
      const mk = (name: string, zone: CardView['zone'], extra: Partial<CardView> = {}): ObjectId => {
        const id = `o${++n}`;
        this.objects[id] = {
          id, cardId: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), name, owner: s.id, controller: s.id, zone, faceIndex: 0,
          faceDown: false, tapped: false, summoningSick: false, isToken: false, isCommander: false, damage: 0, counters: {},
          keywords: [], attachments: [], support: 'full', ...extra,
        };
        return id;
      };
      mk(s.commanderName ?? 'Atraxa, Praetors\' Voice', 'command', { isCommander: true, typeLine: 'Legendary Creature — Phyrexian Angel Horror', power: 4, toughness: 4, types: ['creature'], keywords: ['Flying', 'Vigilance', 'Deathtouch', 'Lifelink'] });
      mk('Forest', 'battlefield', { typeLine: 'Basic Land — Forest', types: ['land'] });
      mk('Island', 'battlefield', { typeLine: 'Basic Land — Island', types: ['land'] });
      mk('Grizzly Bears', 'battlefield', { typeLine: 'Creature — Bear', types: ['creature'], power: 2, toughness: 2 });
      mk('Sol Ring', 'hand', { typeLine: 'Artifact', types: ['artifact'] });
      mk('Lightning Bolt', 'hand', { typeLine: 'Instant', types: ['instant'] });
      mk('Cultivate', 'hand', { typeLine: 'Sorcery', types: ['sorcery'] });
      mk('Llanowar Elves', 'graveyard', { typeLine: 'Creature — Elf Druid', types: ['creature'], power: 1, toughness: 1 });
    }
    this.addLog('Game started (MOCK ENGINE).', 'system');
    this.next();
  }

  private addLog(text: string, kind: LogEntry['kind'] = 'game', player?: PlayerId) {
    this.logs.push({ seq: this.logs.length + 1, turn: this.turn, text, kind, player });
  }

  private active(): PlayerId { return this.seats[(this.turn - 1) % this.seats.length]!.id; }
  private opp(p: PlayerId): PlayerId { return this.seats.find((s) => s.id !== p && this.status[s.id] === 'playing')?.id ?? p; }
  private own(p: PlayerId, zone: CardView['zone']): ObjectId[] {
    return Object.values(this.objects).filter((o) => o.owner === p && o.zone === zone).map((o) => o.id);
  }

  private next() {
    if (this.res) { this.current = null; return; }
    const kind = SCRIPT[this.step % SCRIPT.length]!;
    this.step++;
    const p = kind === 'declareBlockers' ? this.opp(this.active()) : this.active();
    const id = ++this.decisionId;
    const hand = this.own(p, 'hand');
    const bf = this.own(p, 'battlefield');
    const oppBf = this.own(this.opp(p), 'battlefield');
    const base = { id, player: p };
    let d: Decision;
    switch (kind) {
      case 'mulligan': d = { ...base, kind, prompt: 'Keep this hand?', mulligansTaken: 0, freeMulligan: true, hand }; break;
      case 'arrange': d = { ...base, kind, prompt: 'Scry 2', cards: hand.slice(0, 2), piles: [{ id: 'top', label: 'Top', min: 0, max: 2, ordered: true }, { id: 'bottom', label: 'Bottom', min: 0, max: 2, ordered: true }] }; break;
      case 'priority': d = { ...base, kind, prompt: 'You have priority', manualAllowed: true, actions: [
        { id: 'pass', type: 'pass', label: 'Pass' },
        { id: 'pass-eot', type: 'pass', label: 'Pass until end of turn', until: 'endOfTurn' },
        ...hand.map((c, i) => ({ id: `cast-${c}`, type: 'cast' as const, card: c, label: `Cast ${this.objects[c]!.name}`, costText: i === 0 ? '{1}' : '{R}' })),
        ...bf.filter((c) => this.objects[c]!.types?.includes('land')).map((c) => ({ id: `mana-${c}`, type: 'activate' as const, card: c, ability: 0, label: 'Add mana', costText: '{T}', isManaAbility: true })),
        ...this.own(p, 'command').map((c) => ({ id: `cmd-${c}`, type: 'cast' as const, card: c, alt: 'commander', label: 'Cast commander', costText: '{G}{W}{U}{B} (+{0} tax)' })),
      ] }; break;
      case 'payMana': d = { ...base, kind, prompt: 'Pay {1}{G}', cost: '{1}{G}', pool: { ...EMPTY_POOL }, phyrexian: 0, canAutoPay: true, cancellable: true,
        sources: bf.filter((c) => this.objects[c]!.types?.includes('land')).map((c) => ({ id: c, ability: 0, options: this.objects[c]!.name === 'Forest' ? [['G']] : [['U']] })) as any }; break;
      case 'chooseTargets': d = { ...base, kind, prompt: 'Lightning Bolt: choose any target', cancellable: true, specs: [{ id: 't0', prompt: 'Any target', min: 1, max: 1, legal: [
        ...this.seats.map((s) => ({ kind: 'player', id: s.id }) as TargetRef), ...oppBf.map((o) => ({ kind: 'object', id: o }) as TargetRef)] }] }; break;
      case 'declareAttackers': d = { ...base, kind, prompt: 'Declare attackers', attackers: bf.filter((c) => this.objects[c]!.types?.includes('creature')).map((c) => ({ id: c,
        canAttack: this.seats.filter((s) => s.id !== p && this.status[s.id] === 'playing').map((s) => ({ kind: 'player', id: s.id }) as TargetRef) })) }; break;
      case 'declareBlockers': {
        const atk = this.own(this.active(), 'battlefield').filter((c) => this.objects[c]!.types?.includes('creature'));
        d = { ...base, kind, prompt: 'Declare blockers', attackers: atk, blockers: bf.filter((c) => this.objects[c]!.types?.includes('creature')).map((c) => ({ id: c, canBlock: atk, maxBlocks: 1 })) };
        break;
      }
      case 'distribute': d = { ...base, kind, prompt: 'Divide 3 damage', total: 3, targets: oppBf.slice(0, 2).map((o) => ({ ref: { kind: 'object', id: o } as TargetRef, min: 0 })) }; break;
      case 'chooseOption': d = { ...base, kind, purpose: 'mode', prompt: 'Choose one —', min: 1, max: 1, cancellable: false, options: [{ id: 'a', label: 'Draw a card' }, { id: 'b', label: 'Gain 3 life' }, { id: 'c', label: 'Destroy target artifact', disabled: true }] }; break;
      case 'chooseNumber': d = { ...base, kind, purpose: 'x', prompt: 'Choose X', min: 0, max: 5, cancellable: true }; break;
      case 'chooseCards': d = { ...base, kind, purpose: 'other', prompt: 'Choose a card to discard', from: hand, min: 1, max: 1, cancellable: false }; break;
      case 'manualResolve': d = { ...base, kind, prompt: 'Resolve manually', text: 'Roll a d20. If you roll 20, you win the game. (Not automated — use table tools, then press Done.)' }; break;
      default: throw new Error('unreachable');
    }
    this.current = d;
    this.ver++;
  }

  view(viewer: PlayerId | null): GameView {
    const zones: GameView['zones'] = {};
    const objects: GameView['objects'] = {};
    for (const s of this.seats) {
      const z = (zone: CardView['zone']) => this.own(s.id, zone);
      const hand = viewer === s.id ? z('hand') : [];
      zones[s.id] = { hand, libraryCount: 80, graveyard: z('graveyard'), exile: z('exile'), command: z('command'), battlefield: z('battlefield') };
      for (const id of [...hand, ...z('graveyard'), ...z('exile'), ...z('command'), ...z('battlefield')]) objects[id] = this.objects[id]!;
    }
    const d = this.current;
    return {
      gameId: this.id, format: this.format, you: viewer, status: this.res ? 'finished' : this.step <= 2 ? 'mulligan' : 'playing',
      turn: this.turn, activePlayer: this.active(), step: 'main1', priorityPlayer: d?.kind === 'priority' ? d.player : null,
      players: this.seats.map((s, i) => ({
        id: s.id, name: s.name, seat: i, life: this.life[s.id]!, poison: 0, commanderDamageTaken: {}, counters: {},
        handCount: this.own(s.id, 'hand').length, libraryCount: 80, manaPool: { ...EMPTY_POOL },
        commanders: [{ key: `${s.id}:atraxa-praetors-voice`, cardId: 'atraxa-praetors-voice', name: s.commanderName ?? "Atraxa, Praetors' Voice", zone: 'command', timesCastFromCommandZone: 0, tax: 0, objectId: this.own(s.id, 'command')[0] }],
        landsPlayedThisTurn: 0, status: this.status[s.id]!,
      })),
      objects, zones, stack: [], combat: null, revealed: [],
      pending: d ? (d.player === viewer ? { player: d.player, mine: true, decision: d } : { player: d.player, mine: false, kind: d.kind, prompt: `${this.seats.find((s) => s.id === d.player)?.name} is deciding (${d.kind})` }) : null,
      log: this.logs.slice(-200), version: this.ver, result: this.res ?? undefined,
    };
  }

  pending() { return this.current ? { player: this.current.player, decision: this.current } : null; }

  respond(player: PlayerId, decisionId: number, response: DecisionResponse): InputResult {
    const d = this.current;
    if (!d) return { ok: false, error: 'Game over' };
    if (d.player !== player) return { ok: false, error: 'Not your decision' };
    if (d.id !== decisionId) return { ok: false, error: 'Stale decision' };
    if (response.kind === 'cancel' && !('cancellable' in d && d.cancellable)) return { ok: false, error: 'Cannot cancel' };
    this.inputs.push({ player, type: 'respond', decisionId, response });
    this.addLog(`[[p:${player}]] answered ${d.kind}: ${JSON.stringify(response).slice(0, 80)}`, 'action', player);
    if (d.kind === 'chooseTargets' && response.kind === 'targets') {
      const t = Object.values(response.targets)[0]?.[0];
      if (t?.kind === 'player') { this.life[t.id] = (this.life[t.id] ?? 0) - 3; this.addLog(`Lightning Bolt deals 3 damage to [[p:${t.id}]].`); }
    }
    if (d.kind === 'priority' && this.step % SCRIPT.length === 0) this.turn++;
    this.next();
    return { ok: true };
  }

  manual(player: PlayerId, op: ManualOp): InputResult {
    if (this.current?.player !== player) return { ok: false, error: 'You need priority to use table tools' };
    this.inputs.push({ player, type: 'manual', op });
    if (op.op === 'life') this.life[op.player] = (this.life[op.player] ?? 0) + op.delta;
    this.addLog(`[[p:${player}]] (manual) ${op.op}`, 'manual', player);
    this.ver++;
    return { ok: true };
  }

  setStops(player: PlayerId, stops: StopSettings): InputResult { this.inputs.push({ player, type: 'setStops', stops }); return { ok: true }; }

  concede(player: PlayerId): InputResult {
    if (this.status[player] !== 'playing') return { ok: false, error: 'Not playing' };
    this.inputs.push({ player, type: 'concede' });
    this.status[player] = 'conceded';
    this.addLog(`[[p:${player}]] conceded.`, 'system');
    const alive = this.seats.filter((s) => this.status[s.id] === 'playing');
    if (alive.length <= 1) {
      const w = alive[0]?.id ?? null;
      if (w) this.status[w] = 'won';
      this.res = { winner: w, placements: [w ? [w] : [], ...this.seats.filter((s) => s.id !== w).map((s) => [s.id])].filter((g) => g.length), turns: this.turn, reason: 'All opponents conceded' };
      this.current = null;
    } else if (this.current?.player === player) this.next();
    this.ver++;
    return { ok: true };
  }

  timeoutDefault(): InputResult {
    const d = this.current;
    if (!d) return { ok: false, error: 'Nothing pending' };
    this.inputs.push({ player: d.player, type: 'timeout', decisionId: d.id });
    this.next();
    return { ok: true };
  }

  isOver() { return this.res !== null; }
  result() { return this.res; }
  log() { return this.logs; }
  inputLog() { return this.inputs; }
  version() { return this.ver; }
  digest() { return `m:${this.step}-${this.turn}-${this.seats.map((s) => `${this.life[s.id]}${this.status[s.id]}`).join('-')}`; }
}

/** A legal response for any mock decision (used by mock "bots" and tests). */
export function mockRespond(d: Decision): DecisionResponse {
  switch (d.kind) {
    case 'mulligan': return { kind: 'mulligan', keep: true };
    case 'priority': return { kind: 'action', actionId: 'pass' };
    case 'declareAttackers': return { kind: 'attackers', attacks: d.attackers.slice(0, 1).map((a) => ({ attacker: a.id, target: a.canAttack[0]! })).filter((a) => a.target) };
    case 'declareBlockers': return { kind: 'blockers', blocks: [] };
    case 'chooseTargets': return { kind: 'targets', targets: Object.fromEntries(d.specs.map((s) => [s.id, s.legal.slice(0, s.min)])) };
    case 'chooseCards': return { kind: 'cards', cards: d.from.slice(0, d.min) };
    case 'arrange': return { kind: 'arrange', piles: { [d.piles[0]!.id]: d.cards } };
    case 'chooseOption': return { kind: 'options', ids: d.options.filter((o) => !o.disabled).slice(0, d.min).map((o) => o.id) };
    case 'chooseNumber': return { kind: 'number', value: d.min };
    case 'chooseMana': return { kind: 'mana', mana: Array(d.amount).fill(d.colors[0]) };
    case 'payMana': return { kind: 'payMana', auto: true };
    case 'manualResolve': return { kind: 'done' };
    case 'distribute': return { kind: 'distribute', amounts: d.targets.length ? [{ ref: d.targets[0]!.ref, amount: d.total }] : [] };
  }
}
