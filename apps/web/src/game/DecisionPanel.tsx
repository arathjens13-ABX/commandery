import { readablePrompt } from './forgeText';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { fateButton, fateTitle, pickMissing, pickProblem, pickTotal } from '@commandery/shared';
import { ExplainButton } from '../components/Explain';
import { HandAdvice } from '../components/HandAdvice';
import { useHandVerdict } from './handAdvice';
import type { TermId } from '../lib/glossary';
import type { CardView, CombatCost, DecisionResponse, GameView, LegalAction, ManaPick, ManaPool, ManaSymbol, ObjectId, TargetRef } from '@commandery/shared';
import { GameText, ManaCost, ManaSymbol as Pip, RichText } from '../components/ManaCost';
import { Modal } from '../components/Modal';
import { cx } from '../lib/util';
import { useSettings } from '../lib/settings';
import { parseManaCost, parseSymbol, symbolWords } from '../lib/mana';
import { CardTile } from './BFCard';
import { fullWhy } from './playWhy';
import { AttackerRead, BlockerTraits } from './BlockRead';
import { arrangeResponse, initArrange, mustPlaceAll, moveCard, shiftCard, validateArrange, type ArrangeDecision, type ArrangeState } from './arrange';
import { blocksAreIn } from './combatBeat';
import { distributeResponse, initDistribute, refKey, sameAmounts, setAmount, type Amounts, type DistributeDecision } from './distribute';
import { useGame } from './ctx';
import { WhyRow } from './WhyRow';
import { CardsByType } from './DeckStats';
import { ManaPicker } from './ManaPicker';
import { handChoice } from './handPick';
import { allOf, costDemand, countOf, countTotal, handDemand, pickIsInstant, pickReady, suggestFromHand, toCounts, toMana, type ManaCounts } from './manaPick';
import { flashProps } from './flash';
import { MANA_ORDER, activeSpec, attackAllTo, blocksToResponse, cardsSelectionOk, manaTotal, objName, cardsStillPlayable, passActions, playerName, producedMana, purposeTitle, specsSatisfied, pickTarget, validateBlocks, type DecisionOf } from './helpers';
import type { Interaction } from './interaction';
import { mapKey, type KeyIntent } from './keymap';
import { filterOptions, filterSortCards, groupByType, manaValue, prioritize, typeCounts, type CardSort, type PickCard } from './pickers';
import { describePerm, labelDuplicates } from './stack';
import { passOutcome } from './turnCues';
import { CardFrame } from '../components/CardFrame';
import { hoverProps, usePreview } from '../components/Preview';

type Respond = (r: DecisionResponse) => void;

interface KeyHandlers {
  onPrimary?: (() => void) | null;
  onCancel?: (() => void) | null;
  onAttackAll?: (() => void) | null;
  onPassEnd?: (() => void) | null;
  onPassStack?: (() => void) | null;
  onPassTurn?: (() => void) | null;
  /** Legacy names. */
  onEnter?: (() => void) | null;
  onEsc?: (() => void) | null;
  onSpace?: (() => void) | null;
  ownModal?: boolean;
  step?: boolean;
}

/** A fast Next, Next, Next must not answer the question that follows */
export const stepGuard = { until: 0 };

export function Keys(props: KeyHandlers) {
  const ref = useRef(props);
  ref.current = props;
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing = !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
      const intent = mapKey(e, null, typing);
      const p = ref.current;
      if (!p.ownModal && typeof document !== 'undefined' && document.querySelector('.modal-backdrop')) return;
      const intent2: KeyIntent | null = intent ?? (p.onAttackAll ? mapKey(e, 'declareAttackers', typing) : null);
      if (!intent2) return;
      const fn =
        intent2 === 'primary' ? (p.onPrimary ?? p.onEnter ?? p.onSpace)
        : intent2 === 'cancel' ? (p.onCancel ?? p.onEsc)
        : intent2 === 'attackAll' ? p.onAttackAll
        : intent2 === 'passEnd' ? p.onPassEnd
        : intent2 === 'passStack' ? p.onPassStack
        : p.onPassTurn;
      if (!fn) return;
      e.preventDefault();
      if (intent2 === 'primary' && (e.repeat || (!p.step && Date.now() < stepGuard.until))) return;
      if (t && t.tagName === 'BUTTON') (t as HTMLButtonElement).blur();
      fn();
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);
  return null;
}

/** Prompts whose key word gets a "?". */
const ABOUT: Partial<Record<string, TermId>> = { priority: 'priority', mulligan: 'mulligan', pay: 'autoPay' };

const SRC_SKIP = new Set(['priority', 'mulligan', 'attackers', 'blockers', 'unknown']);

const PAY_WORD = { now: 'Paying now', waiting: 'Next', paid: 'Paid', unpaid: 'Not paid' } as const;

/** Ghostly Prison */
function CombatCostRow({ cost }: { cost: CombatCost }) {
  const g = useGame();
  const at = cost.creatures.findIndex((c) => c.state === 'now');
  const now = cost.creatures.filter((c) => c.state === 'now').length;
  const groups: { key: string; ids: ObjectId[]; state: keyof typeof PAY_WORD }[] = [];
  for (const c of cost.creatures) {
    const o = g.view.objects[c.id];
    if (!o) continue;
    const key = `${o.name ?? '?'}|${o.power}/${o.toughness}|${c.state}`;
    const last = groups.at(-1);
    if (last?.key === key) last.ids.push(c.id);
    else groups.push({ key, ids: [c.id], state: c.state });
  }
  const who = cost.doing === 'attack' ? 'Attacker' : 'Blocker';
  return (
    <div className="combat-cost" data-testid="combat-cost">
      <div className="combat-cost-head" data-peek>
        <strong>{now === 1 ? `${who} ${at + 1} of ${cost.creatures.length}` : `${now === cost.creatures.length ? 'All' : `${now} of`} ${cost.creatures.length} ${who.toLowerCase()}s`}</strong>
        {cost.by.length > 0 && <span className="muted"> for {cost.by.join(' and ')}</span>}
      </div>
      {cost.creatures.length > 1 && (
        <ol className="combat-cost-row">
          {groups.map((gr) => {
            const card = g.cardOf(g.view.objects[gr.ids[0]!]!);
            return (
              <li key={gr.ids[0]} className={`cc-item cc-${gr.state}`} aria-current={gr.state === 'now' ? 'step' : undefined} {...hoverProps(card)}>
                <span {...flashProps(...gr.ids)}><CardFrame d={card} size="xs" /></span>
                {gr.ids.length > 1 && <span className="grp-count">×{gr.ids.length}</span>}
                <span className="cc-word">{PAY_WORD[gr.state]}</span>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

function BackToMain() {
  const g = useGame();
  const how = g.view.backToMain;
  if (!how || !g.backToMain) return null;
  return (
    <button type="button" className="btn back-to-main" data-peek="" onClick={g.backToMain} title={how === 'ask' ? 'Something has happened since you left your main phase, so the other players have to allow it' : 'Leave combat and go back to your first main phase, as it was'}>
      {how === 'ask' ? 'Ask to go back to main phase' : 'Back to main phase'}
    </button>
  );
}

function Shell({ title, hint, children, kind, peek = true, windowed }: { title: string; hint?: string; children?: React.ReactNode; kind: string; peek?: boolean; windowed?: boolean }) {
  const g = useGame();
  const compactDefault = g.phone && !g.landscape && peek;
  const did = g.view.pending?.mine ? g.view.pending.decision.id : null;
  const [open, setOpen] = useState(!compactDefault);
  useEffect(() => setOpen(!compactDefault), [did, compactDefault]);
  const peeking = compactDefault && !open;
  const cost = g.view.pending?.mine ? g.view.pending.decision.combatCost : undefined;
  const payFor = cost?.creatures.filter((c) => c.state === 'now') ?? [];
  const srcId = payFor.length === 1 ? payFor[0]!.id : g.view.pending?.mine && !SRC_SKIP.has(kind) ? g.view.pending.decision.sourceId : undefined;
  const why = g.view.pending?.mine ? g.view.pending.decision.why : undefined;
  const says = g.view.pending?.mine && (kind === 'options' || kind === 'number') ? g.view.pending.decision.pick?.rest : undefined;
  const srcObj = (payFor.length !== 1 && why?.card) || (srcId ? g.view.objects[srcId] : undefined);
  const srcCard = srcObj ? g.cardOf(srcObj) : null;
  return (
    <div className={cx('decision', `decision-${kind}`, !open && !compactDefault && 'decision-collapsed', peeking && 'decision-peek')} role="region" aria-label="Decision">
      <div className="decision-head">
        {srcCard && (
          <button className={cx('decision-src', payFor.length === 1 && 'decision-src-pay')} title={payFor.length === 1 ? 'The creature you are paying for (click to inspect)' : 'The card asking for this choice (click to inspect)'} onClick={() => usePreview.getState().pin(srcCard)} {...hoverProps(srcCard)}>
            <CardFrame d={srcCard} size="xs" />
          </button>
        )}
        <button className="decision-titlebtn" onClick={() => setOpen(!open)} aria-expanded={open} title={open ? 'Collapse' : 'Expand to see all options'}>
          <strong className="decision-title"><GameText text={title} /></strong>
        </button>
        {ABOUT[kind] && <ExplainButton id={ABOUT[kind]!} />}
        <button className="decision-fold" onClick={() => setOpen(!open)} aria-expanded={open} aria-label={open ? 'Collapse decision panel' : 'Expand decision panel'} title={open ? 'Collapse' : 'Expand'}>
          {compactDefault ? (open ? 'Less ▾' : 'More ▴') : open ? '▾' : '▴'}
        </button>
      </div>
      {open && hint && <div className="muted small decision-hint"><GameText text={hint} /></div>}
      <div className="decision-body" hidden={!open && !compactDefault}>
        {cost && kind !== 'payfor' && <CombatCostRow cost={cost} />}
        {!windowed && <WhyRow title={title} />}
        {says && says !== why?.text && <div className="pick-rest" data-peek=""><GameText text={says} /></div>}
        {children}
        {!windowed && kind !== 'priority' && kind !== 'attackers' && <BackToMain />}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ main ----
export function DecisionPanel({ view, ix, respond, openHand }: { view: GameView; ix: Interaction; respond: Respond; openHand?(): void }) {
  const g = useGame();
  const p = view.pending;
  if (view.status === 'finished' || g.finished) return null;
  if (!p) return <div className="decision decision-wait muted">{blocksAreIn(view) ? 'Blocks are in. Damage is next.' : 'Nothing pending.'}</div>;
  if (!p.mine || g.readOnly) {
    return (
      <div className="decision decision-wait">
        <span className="spinner" /> <span>{p.mine ? 'Working...' : <GameText text={readablePrompt(p.prompt)} />}</span>
        {!p.mine && view.resolving && <span>for <b>{view.resolving.name}</b></span>}
        {!p.mine && !p.prompt.includes(playerName(view, p.player)) && <span className="muted small">&nbsp;({playerName(view, p.player)})</span>}
        <BackToMain />
      </div>
    );
  }
  const d = p.decision;
  const src = d.sourceId ? objName(view, d.sourceId) : null;
  const title = fateTitle(readablePrompt(d.prompt || src || ''), d.pick?.does);
  switch (d.kind) {
    case 'mulligan':
      return <MulliganPanel d={d} title={title} respond={respond} />;
    case 'priority':
      return <PriorityPanel d={d} title={title} ix={ix} respond={respond} />;
    case 'declareAttackers':
      return <AttackersPanel d={d} title={title} ix={ix} respond={respond} view={view} />;
    case 'declareBlockers':
      return <BlockersPanel d={d} title={title} ix={ix} respond={respond} view={view} />;
    case 'chooseTargets':
      return <TargetsPanel d={d} title={title} ix={ix} respond={respond} view={view} />;
    case 'chooseCards':
      if (d.combatCost) return <PayForPanel d={d} cost={d.combatCost} title={title} ix={ix} respond={respond} />;
      return <CardsPanel d={d} title={title} ix={ix} respond={respond} openHand={openHand} />;
    case 'arrange':
      return <ArrangePanel key={d.id} d={d} title={title} respond={respond} />;
    case 'chooseOption':
      if (d.purpose === 'storeCounter') return <StorePanel key={d.id} d={d} title={title} respond={respond} view={view} />;
      return <OptionPanel key={d.id} d={d} title={title} respond={respond} view={view} />;
    case 'chooseNumber':
      if (d.purpose === 'repeat') return <RepeatPanel key={d.id} d={d} title={title} respond={respond} />;
      return <NumberPanel key={d.id} d={d} title={title} respond={respond} />;
    case 'chooseMana':
      return <ManaPanel key={d.id} d={d} title={title} respond={respond} view={view} />;
    case 'payMana':
      return <PayManaPanel d={d} title={title} ix={ix} respond={respond} view={view} />;
    case 'distribute':
      return <DistributePanel key={d.id} d={d} title={title} respond={respond} view={view} />;
    case 'manualResolve':
      return <ManualResolvePanel d={d} title={title} respond={respond} />;
    default:
      return <Shell kind="unknown" title="Unsupported decision">{JSON.stringify(d)}</Shell>;
  }
}

// -------------------------------------------------------------- mulligan ----
/** Random battle */
function DealtDeck() {
  const { view, you } = useGame();
  const [open, setOpen] = useState(false);
  const name = you ? view.dealt?.[you] : undefined;
  const me = view.players.find((p) => p.id === you);
  if (!name || !me) return null;
  return (
    <div className="dealt-deck">
      <span data-peek>
        Your random deck: <strong>{name}</strong>
      </span>
      {!!me.deckList?.length && (
        <button className="btn btn-sm" onClick={() => setOpen(true)}>
          See its cards
        </button>
      )}
      {open && createPortal(
        <Modal title={name} onClose={() => setOpen(false)} wide>
          <p className="muted">Led by {me.commanders.map((c) => c.name).join(' and ')}</p>
          <div className="dealt-cards">
            <CardsByType entries={me.deckList ?? []} />
          </div>
        </Modal>,
        document.body,
      )}
    </div>
  );
}

function MulliganPanel({ d, title, respond }: { d: DecisionOf<'mulligan'>; title: string; respond: Respond }) {
  const g = useGame();
  const verdict = useHandVerdict(d);
  const keep = () => respond({ kind: 'mulligan', keep: true });
  const inBar = new Set(g.you ? (g.view.zones[g.you]?.hand ?? []) : []);
  const missing = d.hand.filter((id) => !inBar.has(id));
  return (
    <Shell kind="mulligan" title={title || 'Keep this hand?'} hint={`Your hand is below. Mulligans taken: ${d.mulligansTaken}.${d.freeMulligan ? ' Your next mulligan is free (you keep seven cards).' : ''}`}>
      <Keys onPrimary={keep} />
      <DealtDeck />
      {verdict && <HandAdvice key={d.id} v={verdict} />}
      {missing.length > 0 && (
        <div className="tile-row">
          {missing.map((id) => (
            <CardTile key={id} id={id} size="md" />
          ))}
        </div>
      )}
      <div className="row gap">
        <button className="btn btn-primary" data-coach="keep" onClick={keep} autoFocus>
          Keep hand
        </button>
        <button className="btn" onClick={() => respond({ kind: 'mulligan', keep: false })} title={d.freeMulligan ? 'Draw a new seven. This mulligan is free: you keep seven cards.' : 'Draw a new seven, then put cards from it on the bottom of your library.'}>
          {d.freeMulligan ? 'Mulligan (free)' : 'Mulligan (new 7, bottom 1 more)'}
        </button>
      </div>
    </Shell>
  );
}

// -------------------------------------------------------------- priority ----
function actionTag(a: LegalAction): string | null {
  if (a.type === 'cast' && a.alt) return a.alt;
  if (a.type === 'activate' && a.isManaAbility) return 'mana';
  if (a.type === 'special') return a.special === 'repeat' ? null : a.special;
  return null;
}

function ActionButton({ a, onGo, keyHint, hero, leadsTo }: { a: LegalAction; onGo(): void; keyHint?: string | null; hero?: boolean; /** what happens next, on a second line */ leadsTo?: string }) {
  const tag = actionTag(a);
  const unaffordable = 'affordable' in a && a.affordable === false;
  return (
    <button
      className={cx('btn', a.type === 'pass' ? '' : 'btn-action', hero && 'btn-primary btn-hero', unaffordable && 'btn-unaffordable')}
      data-peek={a.type === 'pass' || isRepeat(a) ? '' : undefined}
      data-coach={a.type === 'pass' ? (a.until ?? 'pass') : undefined}
      onClick={onGo}
      title={symbolWords(leadsTo && isRepeat(a) ? `${a.label}. ${leadsTo}` : leadsTo ? `If everyone passes: ${leadsTo}` : unaffordable ? `${a.label} — you can't pay for this right now (you can still start and cancel)` : a.label)}
    >
      <GameText text={a.label} />
      {keyHint && <kbd className="kbd">{keyHint}</kbd>}
      {a.type === 'activate' ? a.costText && a.costText !== '0' && <span className="cost"> <GameText text={/[a-z]{3}/.test(a.costText) ? `Cost: ${a.costText} ` : a.costText} size="sm" /></span> : 'costText' in a && a.costText ? <span className="cost"> <ManaCost cost={a.costText.replace(/\s*\(.*?\)\s*/g, '')} size="sm" />{/\(.*\)/.test(a.costText) ? <span className="muted small"> <GameText text={a.costText.match(/\(.*\)/)![0]} /></span> : null}</span> : null}
      {tag && <span className="badge">{tag}</span>}
      {leadsTo && <span className="leads-to"><GameText text={leadsTo.charAt(0).toUpperCase() + leadsTo.slice(1)} /></span>}
    </button>
  );
}

const isRepeat = (a: LegalAction): a is Extract<LegalAction, { type: 'special' }> => a.type === 'special' && a.special === 'repeat';

const DOUBLE_PRESS_MS = 350;

function PassCheck({ d, pass, cards, onPass, onBack }: { d: DecisionOf<'priority'>; pass: LegalAction; cards: string[]; onPass(): void; onBack(): void }) {
  const g = useGame();
  const since = useRef(Date.now());
  const yes = () => { if (Date.now() - since.current >= DOUBLE_PRESS_MS) onPass(); };
  const more = cards.length - 3;
  const list = more > 0 ? `${cards.slice(0, 3).join(', ')} and ${more} more` : cards.length > 1 ? `${cards.slice(0, -1).join(', ')} or ${cards[cards.length - 1]}` : cards[0];
  return (
    <Shell kind="priority" title="Pass without playing a card?">
      <Keys onPrimary={yes} onCancel={onBack} />
      <div className="row gap wrap pass-check" key={d.id}>
        <span className="pass-check-cards" data-peek="">You can still play {list}.</span>
        <ActionButton a={{ ...pass, label: 'Yes, pass' }} onGo={yes} keyHint="Space" hero leadsTo={passOutcome(g.view)} />
        <button type="button" className="btn" data-peek="" onClick={onBack}>Go back<kbd className="kbd">Esc</kbd></button>
        <button type="button" className="btn" data-peek="" title="You can turn this back on in the table menu or in Settings" onClick={() => { useSettings.getState().set({ confirmPass: false }); onBack(); }}>Stop asking</button>
      </div>
    </Shell>
  );
}

function PriorityPanel({ d, title, ix, respond }: { d: DecisionOf<'priority'>; title: string; ix: Interaction; respond: Respond }) {
  const g = useGame();
  const confirmPass = useSettings((s) => s.confirmPass);
  const [asked, setAsked] = useState<number | null>(null);
  const go = (a: LegalAction) => respond({ kind: 'action', actionId: a.id });
  const loose = (a: LegalAction) => !('card' in a) || (a.type === 'special' && (a.special === 'other' || a.special === 'repeat'));
  const free = d.actions.filter(loose);
  const sel = ix.st.actionCard;
  const cardActions = sel ? d.actions.filter((a) => 'card' in a && a.card === sel) : [];
  const whyNot = sel && g.view.objects[sel] ? fullWhy(g.view, g.view.objects[sel]!) : null;
  const pa = passActions(d.actions);
  const withCard = d.actions.filter((a) => 'card' in a && !loose(a));
  // Fist of Suns
  const picking = cardActions.length > 1 ? cardActions.find((a) => !actionTag(a)) ?? cardActions[0]! : null;
  const unplayed = cardsStillPlayable(g.view, d.actions);
  const pass = (a: LegalAction) => {
    if (!confirmPass || !unplayed.length) return go(a);
    ix.patch(() => ({ actionCard: null }));
    setAsked(d.id);
  };
  if (asked === d.id && pa.plain && !sel) {
    return <PassCheck d={d} pass={pa.plain} cards={unplayed} onPass={() => go(pa.plain!)} onBack={() => setAsked(null)} />;
  }
  const keyHint = (a: LegalAction) => (a === picking ? 'Space' : a === pa.plain && !picking ? 'Space' : a === pa.end ? 'F2' : a === pa.stack ? 'F4' : a === pa.turn ? 'F6' : null);
  return (
    <Shell kind="priority" title={title || 'You have priority'} hint={picking ? `Choose how to play ${objName(g.view, sel!)}. Space = the first way, Esc = back.` : 'Click a highlighted card: a single action runs at once. Space = pass, F2 = to end of turn, F6 = to my turn.'}>
      <Keys
        onPrimary={picking ? () => go(picking) : pa.plain ? () => pass(pa.plain!) : null}
        onPassEnd={pa.end ? () => go(pa.end!) : null}
        onPassStack={pa.stack ? () => go(pa.stack!) : null}
        onPassTurn={pa.turn ? () => go(pa.turn!) : null}
        onCancel={() => ix.patch(() => ({ actionCard: null }))}
      />
      <div className="row gap wrap">
        {pa.plain && <ActionButton key={pa.plain.id} a={pa.plain} onGo={() => pass(pa.plain!)} keyHint={keyHint(pa.plain)} hero={!picking} leadsTo={passOutcome(g.view)} />}
        {free.filter(isRepeat).map((a) => <ActionButton key={a.id} a={{ ...a, costText: '' }} onGo={() => go(a)} leadsTo={`Each time: ${a.costText}`} />)}
        {free.filter((a) => a !== pa.plain && a !== pa.group && !isRepeat(a)).map((a) => <ActionButton key={a.id} a={a} onGo={() => go(a)} keyHint={keyHint(a)} />)}
        <BackToMain />
        {!d.manualAllowed && <span className="muted small">(manual tools unavailable)</span>}
      </div>
      {sel && (
        <div className="action-box">
          <strong data-peek="">{objName(g.view, sel)}</strong>
          {cardActions.length ? (
            <div className="row gap wrap">
              {cardActions.map((a) => (
                <ActionButton key={a.id} a={a} onGo={() => go(a)} keyHint={keyHint(a)} hero={a === picking} />
              ))}
            </div>
          ) : (
            <span className="muted"> no actions</span>
          )}
          {whyNot && <span className="may-why"><GameText text={whyNot} /></span>}
        </div>
      )}
      {withCard.length > 0 && (
        <details className="all-actions">
          <summary className="muted small">All available actions ({withCard.length})</summary>
          <div className="row gap wrap">
            {withCard.map((a) => (
              <ActionButton key={a.id} a={a} onGo={() => go(a)} />
            ))}
          </div>
        </details>
      )}
    </Shell>
  );
}

// ------------------------------------------------------------- attackers ----
function useLabels(view: GameView, ids: ObjectId[]): Record<string, string> {
  return useMemo(() => labelDuplicates(ids.map((id) => ({ id, name: objName(view, id) }))), [view, ids]);
}

function AttackersPanel({ d, title, ix, respond, view }: { d: DecisionOf<'declareAttackers'>; title: string; ix: Interaction; respond: Respond; view: GameView }) {
  const attacks = ix.st.attacks;
  const defenders = useMemo(() => {
    const m = new Map<string, TargetRef>();
    for (const a of d.attackers) for (const r of a.canAttack) m.set(refKey(r), r);
    return [...m.values()].filter((r) => r.kind === 'player');
  }, [d]);
  const n = Object.keys(attacks).length;
  const confirm = () => respond({ kind: 'attackers', attacks: Object.entries(attacks).map(([attacker, target]) => ({ attacker, target })) });
  const attackAll = (def: string) => ix.patch(() => ({ attacks: attackAllTo(d.attackers, def), atkPick: null }));
  const label = (r: TargetRef) => (r.kind === 'player' ? playerName(view, r.id) : objName(view, r.id));
  const labels = useLabels(view, d.attackers.map((a) => a.id));
  const allRefs = (a: (typeof d.attackers)[number]) => a.canAttack;
  return (
    <Shell kind="attackers" title={title || 'Declare attackers'} hint={ix.st.atkPick ? `Click a defending player (or planeswalker) for ${objName(view, ix.st.atkPick)}` : 'Click a creature (again = next defender), or use Attack all. Space = confirm, A = attack all.'}>
      <Keys onPrimary={confirm} onAttackAll={defenders[0] ? () => attackAll(defenders[0]!.id) : null} />
      <div className="row gap wrap">
        <button className="btn btn-primary" data-coach="attack" onClick={confirm}>
          {n ? `Attack with ${n}` : 'No attackers'}
          <kbd className="kbd">Space</kbd>
        </button>
        {defenders.map((r, i) => (
          <button key={r.id} className="btn" data-coach={i === 0 ? 'attackAll' : undefined} onClick={() => attackAll(r.id)} title={`Attack ${label(r)} with everything`}>
            Attack all → {label(r)}
            {i === 0 && <kbd className="kbd">A</kbd>}
          </button>
        ))}
        <button className="btn" onClick={() => ix.patch(() => ({ attacks: {}, atkPick: null }))} disabled={!n}>
          Clear
        </button>
        <BackToMain />
      </div>
      <ul className="plain-list small pick-list">
        {d.attackers.map((a) => {
          const cur = attacks[a.id];
          const o = view.objects[a.id];
          return (
            <li key={a.id} data-coach-card={a.id} className={cx(cur && 'on')} {...flashProps(a.id)}>
              <button className="btn-link" onClick={() => ix.onObjectClick(a.id)}>
                {labels[a.id]}
              </button>{' '}
              <span className="muted">{describePerm(o)}</span>
              {a.mustAttack && <span className="badge badge-warn">must attack</span>}{' '}
              <select
                className="input input-sm"
                aria-label={`Defender for ${labels[a.id]}`}
                value={cur ? refKey(cur) : ''}
                onChange={(e) => {
                  const r = allRefs(a).find((x) => refKey(x) === e.target.value);
                  ix.patch((s) => {
                    const { [a.id]: _x, ...rest } = s.attacks;
                    return { attacks: r ? { ...rest, [a.id]: r } : rest, atkPick: null };
                  });
                }}
              >
                <option value="">{a.mustAttack ? 'choose...' : 'not attacking'}</option>
                {allRefs(a).map((r) => (
                  <option key={refKey(r)} value={refKey(r)}>
                    → {label(r)}
                  </option>
                ))}
              </select>
            </li>
          );
        })}
      </ul>
    </Shell>
  );
}

// -------------------------------------------------------------- blockers ----
function BlockersPanel({ d, title, ix, respond, view }: { d: DecisionOf<'declareBlockers'>; title: string; ix: Interaction; respond: Respond; view: GameView }) {
  const blocks = ix.st.blocks;
  const errs = validateBlocks(d, blocks);
  const n = Object.values(blocks).reduce((a, l) => a + l.length, 0);
  const confirm = () => {
    if (!errs.length) respond({ kind: 'blockers', blocks: blocksToResponse(blocks) });
  };
  const labels = useLabels(view, [...d.attackers, ...d.blockers.map((b) => b.id)]);
  const blockersOf = (a: ObjectId) => Object.entries(blocks).filter(([, l]) => l.includes(a)).map(([b]) => b);
  const g = useGame();
  return (
    <Shell kind="blockers" title={title || 'Declare blockers'} hint={ix.st.blkPick ? `Click an attacker (here or on the table) for ${labels[ix.st.blkPick] ?? objName(view, ix.st.blkPick)} to block` : 'Click a blocker, then the attacker it blocks. Space = confirm.'}>
      <Keys onPrimary={confirm} onCancel={() => ix.patch(() => ({ blkPick: null }))} />
      <div className="row gap wrap">
        <button className="btn btn-primary" data-coach="block" disabled={errs.length > 0} onClick={confirm}>
          {n ? `Confirm ${n} block${n === 1 ? '' : 's'}` : 'No blocks'}
          <kbd className="kbd">Space</kbd>
        </button>
        <button className="btn" onClick={() => ix.patch(() => ({ blocks: {}, blkPick: null }))} disabled={!n}>
          Clear
        </button>
      </div>
      {errs.map((e, i) => (
        <div key={i} className="warn-line">
          {e}
        </div>
      ))}
      <div className="small">
        <div className="muted">Attackers {ix.st.blkPick ? `(click one for ${labels[ix.st.blkPick] ?? objName(view, ix.st.blkPick)} to block it)` : '(hover for the full card)'}</div>
        <div className="atk-reads">
          {d.attackers.map((a) => {
            const can = !!ix.st.blkPick && !!d.blockers.find((b) => b.id === ix.st.blkPick)?.canBlock.includes(a);
            return (
              <AttackerRead
                key={a}
                view={view}
                id={a}
                label={labels[a] ?? objName(view, a)}
                labels={labels}
                blockers={blockersOf(a)}
                pick={ix.st.blkPick}
                can={can}
                minBlockers={d.minBlockers?.[a]}
                onClick={() => ix.onObjectClick(a)}
                cardOf={g.cardOf}
              />
            );
          })}
        </div>
      </div>
      <ul className="plain-list small pick-list">
        {d.blockers.map((b) => (
          <li key={b.id} data-coach-card={b.id} className={cx(!!blocks[b.id]?.length && 'on', ix.st.blkPick === b.id && 'picking')} {...flashProps(b.id)}>
            <button className="btn-link" onClick={() => ix.onObjectClick(b.id)}>
              {labels[b.id]}
            </button>{' '}
            <span className="muted">{describePerm(view.objects[b.id])}</span> <BlockerTraits o={view.objects[b.id]} />
            {blocks[b.id]?.length ? <span> blocks {blocks[b.id]!.map((a) => labels[a] ?? objName(view, a)).join(', ')}</span> : <span className="muted"> (no block)</span>}
            {b.maxBlocks > 1 && <span className="badge">can block {b.maxBlocks}</span>}
          </li>
        ))}
      </ul>
    </Shell>
  );
}

// --------------------------------------------------------------- targets ----
function TargetsPanel({ d, title, ix, respond, view }: { d: DecisionOf<'chooseTargets'>; title: string; ix: Interaction; respond: Respond; view: GameView }) {
  const sel = ix.st.targets;
  const autoConfirm = useSettings((s) => s.autoConfirm);
  const ok = specsSatisfied(d.specs, sel);
  const [restFor, setRestFor] = useState<number | null>(null);
  const forRest = !!d.repeat && restFor === d.id;
  const left = d.repeat ? d.repeat.of - d.repeat.index + 1 : 0;
  const confirm = () => ok && respond({ kind: 'targets', targets: Object.fromEntries(d.specs.map((s) => [s.id, sel[s.id] ?? []])), ...(forRest ? { forRest: true } : {}) });
  const cancel = d.cancellable ? () => respond({ kind: 'cancel' }) : null;
  const cur = activeSpec(d.specs, sel);
  const allRefs = d.specs.flatMap((s) => s.legal).filter((r) => r.kind === 'object');
  const labels = useLabels(view, [...new Set(allRefs.map((r) => r.id))]);
  const name = (r: TargetRef) => (r.kind === 'player' ? playerName(view, r.id) : (labels[r.id] ?? view.stack.find((s) => s.id === r.id)?.name ?? r.id));
  const whose = (r: TargetRef) => {
    const o = r.kind === 'object' ? view.objects[r.id] : undefined;
    return o && o.zone === 'battlefield' ? (o.controller === view.you ? 'yours' : playerName(view, o.controller)) : '';
  };
  const extra = (r: TargetRef) => (r.kind === 'object' ? [whose(r), describePerm(view.objects[r.id])].filter(Boolean).join(' · ') : '');
  const click = (r: TargetRef, spec: string) => ix.patch((s) => ({ targets: pickTarget(d.specs, s.targets, r, spec) }));
  const [filter, setFilter] = useState('');
  const many = d.specs.some((s) => s.legal.length > 12);
  const auto = autoConfirm && d.specs.length === 1 && d.specs[0]!.min === d.specs[0]!.max && d.specs[0]!.min >= 1;
  const confirmRef = useRef(confirm);
  confirmRef.current = confirm;
  const selKey = JSON.stringify(sel);
  useEffect(() => {
    if (!auto || !ok) return;
    const t = setTimeout(() => confirmRef.current(), 320);
    return () => clearTimeout(t);
  }, [auto, ok, selKey]);
  const only = d.specs.length === 1 ? d.specs[0]! : null;
  const ask = only?.does && /^(Choose targets for|$)/.test(title) ? fateTitle(readablePrompt(only.prompt), only.does) : title || 'Choose targets';
  return (
    <Shell kind="targets" title={ask} hint={auto && ok ? 'Confirming... click the target again to undo.' : 'Click highlighted cards or players on the table, or pick below. Space = confirm.'}>
      <Keys onPrimary={confirm} onCancel={cancel} />
      {d.repeat && (
        <div className="row gap">
          <button type="button" data-peek="" className={cx('btn btn-sm', forRest && 'btn-on')} aria-pressed={forRest} onClick={() => setRestFor(forRest ? null : d.id)} title="Your next pick is used for all the others that can still have it">
            {forRest ? '✓ ' : ''}Same for all {left}
          </button>
        </div>
      )}
      {many && <input className="input" placeholder="Filter targets..." value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter targets" />}
      {d.specs.map((s) => {
        const chosen = sel[s.id] ?? [];
        const rest = filterOptions(
          s.legal.filter((r) => !chosen.some((x) => x.kind === r.kind && x.id === r.id)).map((r) => ({ r, label: name(r) })),
          filter,
        );
        return (
          <div key={s.id} className={cx('spec', cur?.id === s.id && 'spec-cur')}>
            <div>
              <strong><GameText text={only && ask !== title ? 'Targets' : fateTitle(readablePrompt(s.prompt), s.does)} /></strong> <span className="muted small">({s.min === s.max ? s.min : `${s.min}-${s.max}`})</span>
            </div>
            {s.says && <div className="pick-rest" data-peek=""><GameText text={s.says} /></div>}
            <div className="row gap wrap chip-box">
              {chosen.map((r) => (
                <button key={refKey(r)} className="chip chip-on" onClick={() => click(r, s.id)} title="Click to remove" {...(r.kind === 'object' ? flashProps(r.id) : {})}>
                  <PickBox on />
                  {name(r)} x
                </button>
              ))}
              {rest.map(({ r, label }) => (
                <button key={refKey(r)} className="chip" onClick={() => click(r, s.id)} {...(r.kind === 'object' ? flashProps(r.id) : {})}>
                  {label} <span className="muted">{extra(r)}</span>
                </button>
              ))}
              {!rest.length && filter && <span className="muted small">No match.</span>}
            </div>
          </div>
        );
      })}
      <div className="row gap">
        <button className="btn btn-primary" data-coach="targets" disabled={!ok} onClick={confirm}>
          Confirm targets
          <kbd className="kbd">Space</kbd>
        </button>
        {cancel && (
          <button className="btn" onClick={cancel}>
            {d.decline ?? 'Cancel'}
          </button>
        )}
      </div>
    </Shell>
  );
}

// ----------------------------------------------------------------- cards ----
const TYPE_LABEL: Record<string, string> = { creature: 'Creatures', planeswalker: 'Planeswalkers', instant: 'Instants', sorcery: 'Sorceries', artifact: 'Artifacts', enchantment: 'Enchantments', battle: 'Battles', land: 'Lands', other: 'Other' };

function pickCards(ids: ObjectId[], objs: Record<string, CardView | undefined>): PickCard[] {
  return ids.map((id) => {
    const o = objs[id];
    return { id, name: o?.name ?? 'Unknown card', types: o?.types ?? [], typeLine: o?.typeLine ?? '', mv: manaValue(o?.manaCost) };
  });
}

export function CardPicker({ ids, onPick, hand }: { ids: ObjectId[]; onPick(id: ObjectId): void; hand?: number }) {
  const g = useGame();
  const items = useMemo(() => pickCards(ids, g.view.objects), [ids, g.view.objects]);
  const big = (hand ?? items.length) > 12;
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<CardSort>('default');
  const [type, setType] = useState<string | null>(null);
  const [grouped, setGrouped] = useState(!hand);
  const shown = useMemo(() => filterSortCards(items, { query: q, sort, type }), [items, q, sort, type]);
  const groups = grouped && big ? groupByType(shown) : [{ type: '', cards: shown }];
  const types = useMemo(() => typeCounts(items), [items]);
  return (
    <div className="picker">
      {big && (
        <div className="picker-bar row gap wrap">
          <input
            className="input grow"
            autoFocus={!hand}
            placeholder={`Filter ${items.length} cards by name or type...`}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && shown.length === 1) onPick(shown[0]!.id);
            }}
            aria-label="Filter cards"
          />
          <select className="input" value={sort} onChange={(e) => setSort(e.target.value as CardSort)} aria-label="Sort cards">
            <option value="default">Sort: as listed</option>
            <option value="name">Sort: name</option>
            <option value="type">Sort: type</option>
            <option value="mv">Sort: mana value</option>
          </select>
          <label className="row gap small">
            <input type="checkbox" checked={grouped} onChange={(e) => setGrouped(e.target.checked)} /> Group by type
          </label>
          <div className="row gap wrap picker-types">
            <button className={cx('chip', type === null && 'chip-on')} onClick={() => setType(null)}>
              All {items.length}
            </button>
            {types.map((t) => (
              <button key={t.type} className={cx('chip', type === t.type && 'chip-on')} onClick={() => setType(type === t.type ? null : t.type)}>
                {TYPE_LABEL[t.type] ?? t.type} {t.n}
              </button>
            ))}
          </div>
        </div>
      )}
      {!shown.length && <div className="muted">No cards match.</div>}
      {groups.map((grp) => (
        <div key={grp.type || 'all'}>
          {grp.type && <div className="group-title">{TYPE_LABEL[grp.type] ?? grp.type} ({grp.cards.length})</div>}
          <div className="zone-grid">
            {grp.cards.map((c) => (
              <CardTile key={c.id} id={c.id} size="md" onClickOverride={() => onPick(c.id)} />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function CardsPanel({ d, title, ix, respond, openHand }: { d: DecisionOf<'chooseCards'>; title: string; ix: Interaction; respond: Respond; openHand?(): void }) {
  const g = useGame();
  const [hidden, setHidden] = useState(false);
  const sel = ix.st.cards;
  const missing = pickMissing(d.rule, d.from, sel);
  const ok = cardsSelectionOk(d.min, d.max, sel.length) && !missing && !pickProblem(d.rule, sel);
  const confirm = () => ok && respond({ kind: 'cards', cards: sel });
  const cancel = d.cancellable ? () => respond({ kind: 'cancel' }) : null;
  const need = d.min === d.max ? `${d.min}` : `${d.min}-${d.max}`;
  const ttl = title || purposeTitle(d.purpose);
  const myHand = new Set(g.you ? (g.view.zones[g.you]?.hand ?? []) : []);
  const theHand = g.view.zones[d.player]?.hand ?? [];
  const fromHand = d.max > 1 && handChoice(d, theHand) ? openHand : undefined;
  const onTable = !!fromHand || (d.from.length > 0 && d.from.every((id) => g.view.objects[id]?.zone === 'battlefield' || myHand.has(id)));
  const labels = useLabels(g.view, sel);
  const rule = d.rule && (
    <div className="pick-rule">
      {d.rule.text}
      {d.rule.total && ` (${pickTotal(d.rule, sel)} so far)`}
      {sel.length > 0 && missing && `, ${missing}`}
    </div>
  );
  const rest = d.pick?.rest && <div className="pick-rest" data-peek=""><GameText text={d.pick.rest} /></div>;
  const does = fateButton(ttl, d.pick?.does, sel.length);
  const go = d.min === 0 && !sel.length ? 'Choose none' : d.suggested && sel.length === 1 && !does ? `Take ${labels[sel[0]!]}` : does ?? 'Confirm';
  const actions = (
    <div className="row gap wrap">
      <span className="muted">
        Selected {sel.length} (choose {need})
      </span>
      {!onTable && sel.length > 0 && <strong className="picked-names">{sel.map((id) => labels[id]).join(', ')}</strong>}
      <button className="btn btn-primary" disabled={!ok} onClick={confirm}>
        {go}
        <kbd className="kbd">Space</kbd>
      </button>
      {d.suggested && d.min === 0 && sel.length > 0 && (
        <button className="btn" onClick={() => respond({ kind: 'cards', cards: [] })}>
          Take nothing
        </button>
      )}
      {cancel && (
        <button className="btn" onClick={cancel}>
          Cancel
        </button>
      )}
    </div>
  );
  if (onTable) {
    return (
      <Shell kind="cards" title={ttl} hint="Click the highlighted cards on the table or in your hand.">
        <Keys onPrimary={confirm} onCancel={cancel} />
        {rest}
        {rule}
        {sel.length > 0 && (
          <div className="row gap wrap">
            {sel.map((id) => (
              <button key={id} className="chip chip-on" onClick={() => ix.onObjectClick(id)} {...flashProps(id)}>
                <PickBox on />
                {labels[id]} x
              </button>
            ))}
          </div>
        )}
        {fromHand && <button type="button" className="btn" onClick={fromHand}>Choose in a window</button>}
        {actions}
      </Shell>
    );
  }
  return (
    <>
      <Shell kind="cards" peek={!hidden} windowed={!hidden} title={ttl} hint={hidden ? 'Your picks are kept while you look around.' : 'Choose cards in the window.'}>
        <Keys ownModal={!hidden} onPrimary={confirm} onCancel={cancel} />
        {hidden ? (
          actions
        ) : (
          <span className="muted">
            Selected {sel.length} (choose {need})
          </span>
        )}
        <div className="row gap">
          <TableToggle hidden={hidden} set={setHidden} />
        </div>
      </Shell>
      {!hidden && (
        <Modal title={<GameText text={d.min === 1 && d.max === 1 ? ttl : `${ttl} (choose ${need})`} />} footer={<div className="row gap wrap">{actions}<TableToggle hidden={false} set={setHidden} /></div>} wide>
          <WhyRow title={ttl} picture />
          {rest}
          {rule}
          <CardPicker ids={d.from} onPick={(id) => ix.onObjectClick(id)} />
        </Modal>
      )}
    </>
  );
}

/** Ghostly Prison */
function PayForPanel({ d, cost, title, ix, respond }: { d: DecisionOf<'chooseCards'>; cost: CombatCost; title: string; ix: Interaction; respond: Respond }) {
  const g = useGame();
  const sel = ix.st.cards;
  const each = d.rule?.total?.value ?? {};
  const max = d.rule?.total?.max ?? 0;
  const total = d.rule ? pickTotal(d.rule, sel) : 0;
  const pay = () => sel.length > 0 && respond({ kind: 'cards', cards: sel });
  const canAll = !pickProblem(d.rule, d.from);
  return (
    <Shell kind="payfor" peek={false} title={title}>
      <Keys onPrimary={pay} />
      <div>
        <GameText text={`${sel.length} of ${d.from.length} attack, {${total}} of the {${max}} you can pay`} />
        {cost.by.length > 0 && <span className="muted"> for {cost.by.join(' and ')}</span>}
      </div>
      <div className="combat-cost-row payfor-row">
        {d.from.map((id) => {
          const o = g.view.objects[id];
          if (!o) return null;
          const card = g.cardOf(o);
          const on = sel.includes(id);
          const over = !on && !!pickProblem(d.rule, [...sel, id]);
          return (
            <button key={id} type="button" role="checkbox" aria-checked={on} aria-label={`${card.name}, ${each[id]} mana`} aria-disabled={over || undefined} className={cx('cc-item cc-pick', on && 'cc-on', over && 'cc-over')} onClick={() => ix.onObjectClick(id)} {...hoverProps(card)}>
              <span {...flashProps(id)}><CardFrame d={card} size="xs" /></span>
              <span className="cc-word"><GameText text={on ? `✓ {${each[id]}}` : `{${each[id]}}`} /></span>
            </button>
          );
        })}
      </div>
      <div className="row gap wrap">
        <button className="btn btn-primary" disabled={!sel.length} onClick={pay}>
          <GameText text={sel.length ? `Pay {${total}}, ${sel.length} attack${sel.length === 1 ? 's' : ''}` : 'Tick an attacker'} />
          <kbd className="kbd">Space</kbd>
        </button>
        {canAll && sel.length < d.from.length && <button className="btn" onClick={() => ix.patch(() => ({ cards: [...d.from] }))}>Tick all</button>}
        <button className="btn" onClick={() => respond({ kind: 'cards', cards: [] })}>Pay for none</button>
      </div>
    </Shell>
  );
}

function TableToggle({ hidden, set }: { hidden: boolean; set(h: boolean): void }) {
  return (
    <button type="button" className={cx('btn', hidden && 'btn-primary')} onClick={() => set(!hidden)}>
      {hidden ? 'Back to the cards' : 'Look at the table'}
    </button>
  );
}

// --------------------------------------------------------------- arrange ----
function ArrangePanel({ d, title, respond }: { d: ArrangeDecision; title: string; respond: Respond }) {
  const [st, setSt] = useState<ArrangeState>(() => initArrange(d));
  const [drag, setDrag] = useState<string | null>(null);
  const [hidden, setHidden] = useState(false);
  const errs = validateArrange(d, st);
  const confirm = () => !errs.length && respond({ kind: 'arrange', piles: arrangeResponse(d, st) });
  const order = [...d.piles.map((p) => p.id)];
  const cycle = (card: ObjectId) => {
    const cur = d.piles.find((p) => st.piles[p.id]?.includes(card))?.id ?? null;
    const i = cur === null ? -1 : order.indexOf(cur);
    const next = i + 1 < order.length ? order[i + 1]! : mustPlaceAll(d) ? order[0]! : null;
    setSt(moveCard(st, card, next));
  };
  const col = (id: string | null, label: string, cards: ObjectId[], ordered: boolean, hint?: string) => (
    <div
      key={id ?? 'pool'}
      className={cx('pile', drag && 'pile-drop')}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        const c = e.dataTransfer.getData('text/plain') || drag;
        if (c) setSt(moveCard(st, c, id));
        setDrag(null);
      }}
    >
      <div className="pile-title">
        {label} <span className="muted small">({cards.length}){hint ? ' ' + hint : ''}</span>
      </div>
      <div className="pile-cards">
        {cards.map((c, i) => (
          <div
            key={c}
            className="pile-card"
            draggable
            onDragStart={(e) => {
              e.dataTransfer.setData('text/plain', c);
              setDrag(c);
            }}
            onDragEnd={() => setDrag(null)}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              e.stopPropagation();
              const dc = e.dataTransfer.getData('text/plain') || drag;
              if (dc && dc !== c) setSt(moveCard(st, dc, id, i));
              setDrag(null);
            }}
          >
            <CardTile id={c} size="md" onClickOverride={() => cycle(c)} showBadges={false} />
            {id && ordered && i === 0 && /top/i.test(d.piles.find((p) => p.id === id)?.label ?? '') && <span className="pile-next">next draw</span>}
            <div className="pile-moves">
              {d.piles
                .filter((p) => p.id !== id)
                .map((p) => (
                  <button key={p.id} className="btn btn-xs" onClick={() => setSt(moveCard(st, c, p.id))} title={`Move to ${p.label}`}>
                    To {p.label.toLowerCase()}
                  </button>
                ))}
            </div>
            {ordered && id && (
              <div className="pile-ctl">
                <button className="btn btn-xs" onClick={() => setSt(shiftCard(st, id, c, -1))} disabled={i === 0} aria-label="Move earlier">
                  &lt;
                </button>
                <button className="btn btn-xs" onClick={() => setSt(shiftCard(st, id, c, 1))} disabled={i === cards.length - 1} aria-label="Move later">
                  &gt;
                </button>
              </div>
            )}
          </div>
        ))}
        {!cards.length && <div className="muted small pile-empty">Drop cards here</div>}
      </div>
    </div>
  );
  const footer = (
    <div className="row gap wrap">
      {errs.map((e, i) => (
        <span key={i} className="warn-line">
          {e}
        </span>
      ))}
      <button className="btn btn-primary" disabled={errs.length > 0} onClick={confirm}>
        Confirm
      </button>
      <TableToggle hidden={hidden} set={setHidden} />
    </div>
  );
  return (
    <>
      <Shell kind="arrange" peek={!hidden} windowed={!hidden} title={title || 'Arrange cards'} hint="Drag cards between piles, or click a card to move it to the next pile.">
        <Keys ownModal={!hidden} onPrimary={confirm} />
        {footer}
      </Shell>
      {!hidden && <Modal title={<GameText text={title || 'Arrange cards'} />} footer={footer} wide>
        <WhyRow title={title} picture />
        <div className="piles">
          {!mustPlaceAll(d) && col(null, 'Unassigned', st.pool, false)}
          {d.piles.map((p) => col(p.id, p.label, st.piles[p.id] ?? [], p.ordered, p.id === 'order' ? '' : `${p.min === p.max ? p.min : `${p.min}-${p.max}`}${p.ordered ? ', first = top' : ''}`))}
        </div>
      </Modal>}
    </>
  );
}

// ---------------------------------------------------------------- option ----
const OPTION_RENDER_CAP = 150;
// ----------------------------------------------------------------- store ----
function StorePanel({ d, title, respond, view }: { d: DecisionOf<'chooseOption'>; title: string; respond: Respond; view: GameView }) {
  const stops = useSettings((s) => s.stops);
  const set = useSettings((s) => s.set);
  const [always, setAlways] = useState(false);
  const name = d.sourceId ? objName(view, d.sourceId) : '';
  const store = () => {
    if (always && name && !(stops.autoStore ?? []).some((n) => n.toLowerCase() === name.toLowerCase())) set({ stops: { ...stops, autoStore: [...(stops.autoStore ?? []), name].slice(-50) } });
    respond({ kind: 'options', ids: ['store'] });
  };
  const skip = () => respond({ kind: 'options', ids: ['skip'] });
  const storeOpt = d.options.find((o) => o.id === 'store');
  return (
    <Shell kind="store" peek={false} title={title || 'Store mana?'} hint="Storage lands save up mana for later. You can change this in Settings.">
      <Keys onPrimary={store} />
      <div className="row gap wrap" {...(d.sourceId ? flashProps(d.sourceId) : {})}>
        <button className="btn btn-primary" onClick={store} autoFocus>
          <GameText text={storeOpt?.label ?? 'Store a counter'} />
          <kbd className="kbd">Space</kbd>
        </button>
        <button className="btn" onClick={skip}>
          Not now
        </button>
        {name && (
          <label className="row gap small">
            <input type="checkbox" checked={always} onChange={(e) => setAlways(e.target.checked)} /> Always do this for {name}
          </label>
        )}
      </div>
    </Shell>
  );
}

/** Rain of Thorns: what is picked so far */
function PickBox({ on }: { on: boolean }) {
  return (
    <span className="pick-box" aria-hidden>
      {on && <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round"><path d="M5 13l5 5 9-11" /></svg>}
    </span>
  );
}

function OptionPanel({ d, title, respond, view }: { d: DecisionOf<'chooseOption'>; title: string; respond: Respond; view: GameView }) {
  const g = useGame();
  const [sel, setSel] = useState<string[]>([]);
  const [q, setQ] = useState('');
  const single = d.min === 1 && d.max === 1;
  const cancel = d.cancellable ? () => respond({ kind: 'cancel' }) : null;
  const ok = sel.length >= d.min && sel.length <= d.max;
  const confirm = () => ok && respond({ kind: 'options', ids: sel });
  const label = (o: (typeof d.options)[number]) => o.label || (o.ref ? (o.ref.kind === 'player' ? playerName(view, o.ref.id) : objName(view, o.ref.id)) : o.id);
  const big = d.options.length > 12;
  const rows = useMemo(() => d.options.map((o) => ({ o, label: label(o) })), [d.options, view]); // eslint-disable-line react-hooks/exhaustive-deps
  const filtered = filterOptions(rows, q);
  // creature types you control first
  const mine = useMemo(() => {
    const s = new Set<string>();
    if (d.purpose === 'type' && g.you) for (const id of view.zones[g.you]?.battlefield ?? []) for (const t of view.objects[id]?.subtypes ?? []) s.add(t);
    return s;
  }, [d.purpose, g.you, view]);
  const { top, rest } = prioritize(filtered, q ? [] : mine);
  const toggle = (o: (typeof d.options)[number]) => {
    const on = sel.includes(o.id);
    if (single) respond({ kind: 'options', ids: [o.id] });
    else setSel(on ? sel.filter((x) => x !== o.id) : d.max === 1 ? [o.id] : sel.length < d.max ? [...sel, o.id] : sel);
  };
  const full = !single && d.max > 1 && sel.length >= d.max;
  const btn = (r: (typeof rows)[number]) => {
    const o = r.o;
    const on = sel.includes(o.id);
    return (
      <button key={o.id} className={cx('btn', on && 'btn-on', !single && 'btn-multi', full && !on && 'btn-full', d.purpose === 'color' && 'btn-color')} aria-pressed={single ? undefined : on} disabled={o.disabled} title={full && !on ? `You have picked ${d.max}. Click one of them to take it back.` : o.hint && symbolWords(o.hint)} onClick={() => toggle(o)}>
        {!single && <PickBox on={on} />}
        {/\{[^}]+\}/.test(r.label) ? <RichText text={r.label} size="in" /> : r.label}
        {o.hint && <span className="muted small"> <GameText text={o.hint} /></span>}
      </button>
    );
  };
  return (
    <Shell kind="options" peek={false} title={title || purposeTitle(d.purpose)} hint={single ? undefined : `Choose ${d.min === d.max ? d.min : `${d.min}-${d.max}`}`}>
      <Keys onPrimary={single ? null : confirm} onCancel={cancel} />
      {big && (
        <input
          className="input"
          autoFocus
          placeholder={`Search ${d.options.length} options...`}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && filtered.length >= 1 && !filtered[0]!.o.disabled && (q || filtered.length === 1)) toggle(filtered[0]!.o);
          }}
          aria-label="Search options"
        />
      )}
      <div className={cx('row gap wrap', big && 'opt-list')}>
        {top.length > 0 && <span className="muted small opt-head">Your types</span>}
        {top.map(btn)}
        {top.length > 0 && rest.length > 0 && <span className="muted small opt-head">All</span>}
        {rest.slice(0, OPTION_RENDER_CAP).map(btn)}
        {rest.length > OPTION_RENDER_CAP && <span className="muted small">{rest.length - OPTION_RENDER_CAP} more: type to narrow the list.</span>}
        {big && !filtered.length && <span className="muted small">No match.</span>}
      </div>
      {!single && (
        <div className="row gap">
          <button className="btn btn-primary" disabled={!ok} onClick={confirm}>
            Confirm ({sel.length})
          </button>
        </div>
      )}
      {cancel && (
        <div className="row gap">
          <button className="btn" onClick={cancel}>
            Cancel
          </button>
        </div>
      )}
    </Shell>
  );
}

// ---------------------------------------------------------------- number ----
function NumberPanel({ d, title, respond }: { d: DecisionOf<'chooseNumber'>; title: string; respond: Respond }) {
  const [v, setV] = useState(d.purpose === 'x' && d.max < 20 ? d.max : d.min);
  const clampV = (n: number) => Math.max(d.min, Math.min(d.max, Math.trunc(Number.isFinite(n) ? n : d.min)));
  const confirm = () => respond({ kind: 'number', value: v });
  const cancel = d.cancellable ? () => respond({ kind: 'cancel' }) : null;
  return (
    <Shell kind="number" peek={false} title={title || purposeTitle(d.purpose)} hint={`${d.min} to ${d.max}`}>
      <Keys onPrimary={confirm} onCancel={cancel} />
      <div className="row gap wrap">
        <button className="btn" onClick={() => setV(clampV(v - 1))} disabled={v <= d.min} aria-label="Decrease">
          -
        </button>
        <input className="input num-input" type="number" min={d.min} max={d.max} value={v} onChange={(e) => setV(clampV(Number(e.target.value)))} aria-label="Value" />
        <button className="btn" onClick={() => setV(clampV(v + 1))} disabled={v >= d.max} aria-label="Increase">
          +
        </button>
        {d.max - d.min <= 100 && <input type="range" min={d.min} max={d.max} value={v} onChange={(e) => setV(clampV(Number(e.target.value)))} aria-label="Slider" />}
        <button className="btn btn-xs" onClick={() => setV(d.min)}>
          min
        </button>
        <button className="btn btn-xs" onClick={() => setV(d.max)}>
          max
        </button>
        <button className="btn btn-primary" onClick={confirm}>
          Confirm {v}
        </button>
        {cancel && (
          <button className="btn" onClick={cancel}>
            Cancel
          </button>
        )}
      </div>
    </Shell>
  );
}

const TIMES = [10, 100, 1000];
const times = (n: number) => `${n.toLocaleString('en-US')} time${n === 1 ? '' : 's'}`;

function RepeatPanel({ d, title, respond }: { d: DecisionOf<'chooseNumber'>; title: string; respond: Respond }) {
  const [text, setText] = useState(String(Math.min(10, d.max)));
  const n = Math.max(d.min, Math.min(d.max, Math.trunc(Number(text)) || d.min));
  const go = (value: number) => respond({ kind: 'number', value });
  const cancel = () => respond({ kind: 'cancel' });
  const [ask, each] = title.split(' Each time: ');
  return (
    <Shell kind="number" title={ask} hint={`Up to ${times(d.max)}`}>
      <Keys onPrimary={() => go(n)} onCancel={cancel} />
      {each && <div className="repeat-each" data-peek="">Each time: <GameText text={each} /></div>}
      {!!d.stops?.length && (
        <div className="row gap wrap">
          {d.stops.map((s) => (
            <button key={s.value} className="btn btn-action" data-peek="" onClick={() => go(s.value)}>
              {s.label} <span className="muted small">{times(s.value)}</span>
            </button>
          ))}
        </div>
      )}
      <div className="row gap wrap">
        <input className="input num-input repeat-input" type="number" inputMode="numeric" min={d.min} max={d.max} value={text} onChange={(e) => setText(e.target.value)} aria-label="How many times" />
        <button className="btn btn-primary" data-peek="" onClick={() => go(n)}>Repeat {times(n)}</button>
        <button className="btn" data-peek="" onClick={cancel}>Cancel</button>
      </div>
      <div className="row gap wrap">
        {TIMES.filter((x) => x < d.max).map((x) => (
          <button key={x} className="btn btn-xs" onClick={() => setText(String(x))}>{x.toLocaleString('en-US')}</button>
        ))}
        <button className="btn btn-xs" onClick={() => setText(String(d.max))}>Most: {d.max.toLocaleString('en-US')}</button>
      </div>
    </Shell>
  );
}

// ------------------------------------------------------------------ mana ----
/** "R×3 G×2" with pips. */
function SplitPips({ pick, counts }: { pick: ManaPick; counts: ManaCounts }) {
  return (
    <>
      {pick.colors
        .filter((sy) => countOf(counts, sy) > 0)
        .map((sy) => (
          <span key={sy} className="paychip">
            <Pip sym={parseSymbol(sy)} size="sm" />
            {countOf(counts, sy) > 1 ? `×${countOf(counts, sy)}` : ''}
          </span>
        ))}
    </>
  );
}

/** Klauth, Unrivaled Ancient, Manamorphose */
function ManaPanel({ d, title, respond, view }: { d: DecisionOf<'chooseMana'>; title: string; respond: Respond; view: GameView }) {
  const g = useGame();
  const demand = useMemo(() => handDemand(view, g.you), [view, g.you]);
  const instant = pickIsInstant(d);
  const [counts, setCounts] = useState<ManaCounts>(() => (instant ? {} : (suggestFromHand(d, demand) ?? {})));
  const ready = pickReady(d, counts);
  const confirm = () => ready && respond({ kind: 'mana', mana: toMana(d, counts) });
  const cancel = d.cancellable ? () => respond({ kind: 'cancel' }) : null;
  const pickOne = (sy: ManaSymbol) => respond({ kind: 'mana', mana: Array(d.amount).fill(sy) as ManaSymbol[] });
  const hint = instant
    ? `Pick ${d.amount > 1 ? 'one color for all of it' : 'a color'}, or press its letter.`
    : 'Click a color to add one (or press W U B R G), Shift+letter removes one, Enter adds the mana.';
  return (
    <Shell kind="mana" peek={false} title={title || `Add ${d.amount} mana`} hint={hint}>
      <Keys onPrimary={instant ? null : confirm} onCancel={cancel} />
      {d.note && (
        <div className="mpick-note">
          <span className="storage-tag">{d.note}</span>
        </div>
      )}
      <ManaPicker
        pick={d}
        counts={counts}
        onChange={setCounts}
        onInstant={pickOne}
        demand={demand}
        keys
        actions={
          !instant && (
            <button className="btn btn-primary" disabled={!ready} onClick={confirm}>
              {ready ? (
                <>
                  Add <SplitPips pick={d} counts={counts} />
                </>
              ) : (
                `Choose ${d.amount - countTotal(counts)} more`
              )}
            </button>
          )
        }
      />
      {cancel && (
        <div className="row gap">
          <button className="btn" onClick={cancel}>
            Cancel
          </button>
        </div>
      )}
    </Shell>
  );
}

// --------------------------------------------------------------- pay mana ----
function costSymbolCount(cost: string): number {
  let n = 0;
  for (const sy of parseManaCost(cost)) n += sy.kind === 'generic' ? (sy.value ?? 0) : sy.kind === 'x' ? 0 : 1;
  return n;
}

export function autoPlanText(d: DecisionOf<'payMana'>, view: GameView): string {
  const n = new Map<string, number>();
  const counters = new Map<string, number>();
  for (const t of d.autoPlan ?? []) {
    const name = view.objects[t.id]?.name ?? 'a source';
    if (d.sources.some((sc) => sc.id === t.id && sc.ability === t.ability && sc.units)) {
      if (!counters.has(name)) n.set(name, 1);
      counters.set(name, (counters.get(name) ?? 0) + 1);
      continue;
    }
    n.set(name, (n.get(name) ?? 0) + 1);
  }
  return [...n].map(([k, c]) => (counters.has(k) ? `${k} (${counters.get(k)} counter${counters.get(k) === 1 ? '' : 's'})` : c > 1 ? `${k} x${c}` : k)).join(', ') || 'mana from your pool';
}

export function mostMana(d: DecisionOf<'payMana'>): number {
  const by = new Map<string, number>();
  for (const s of d.sources) by.set(s.id, Math.max(by.get(s.id) ?? 0, s.units ?? s.pick?.amount ?? 0, ...s.options.map((o) => o.length)));
  return manaTotal(d.pool) + [...by.values()].reduce((a, n) => a + n, 0);
}

function PayManaPanel({ d, title, ix, respond, view }: { d: DecisionOf<'payMana'>; title: string; ix: Interaction; respond: Respond; view: GameView }) {
  const { taps, usePool, phyLife } = ix.st;
  const made = producedMana(d, taps);
  const pool = d.pool;
  const poolUsed = manaTotal(usePool);
  const cancel = d.cancellable ? () => respond({ kind: 'cancel' }) : null;
  const auto = () => d.canAutoPay && respond({ kind: 'payMana', auto: true });
  const manual = () => respond({ kind: 'payMana', auto: false, tap: taps, usePool, phyrexianLife: phyLife });
  const groups = useMemo(() => {
    const m = new Map<string, { key: string; name: string; ability: number; options: ManaSymbol[][]; cost?: string; ids: string[]; units?: number; pick?: ManaPick }>();
    for (const sc of d.sources) {
      const name = objName(view, sc.id);
      const key = sc.units ? `${sc.id}|${sc.ability}|units` : sc.pick ? `${sc.id}|${sc.ability}|pick` : `${name}|${sc.ability}|${JSON.stringify(sc.options)}|${sc.activationCostText ?? ''}`;
      const g = m.get(key);
      if (g) g.ids.push(sc.id);
      else m.set(key, { key, name, ability: sc.ability, options: sc.options, cost: sc.units ? undefined : sc.activationCostText, ids: [sc.id], units: sc.units, pick: sc.pick });
    }
    return [...m.values()];
  }, [d, view]);
  const add = (grp: (typeof groups)[number], option: number) =>
    ix.patch((st) => {
      if (grp.units) {
        const id = grp.ids[0]!;
        const n = st.taps.filter((t) => t.id === id && t.ability === grp.ability).length;
        if (n >= grp.units) return {};
        return { taps: [...st.taps.filter((t) => t.id !== id || t.ability === grp.ability), { id, ability: grp.ability, option }], srcPick: null };
      }
      const used = new Set(st.taps.map((t) => t.id));
      const free = grp.ids.find((id) => !used.has(id));
      if (free) return { taps: [...st.taps, { id: free, ability: grp.ability, option }], srcPick: null };
      if (grp.ids.length === 1) return { taps: st.taps.filter((t) => t.id !== grp.ids[0]), srcPick: null };
      return {};
    });
  const remove = (grp: (typeof groups)[number], option: number) =>
    ix.patch((st) => {
      const i = [...st.taps].reverse().findIndex((t) => grp.ids.includes(t.id) && t.ability === grp.ability && t.option === option);
      if (i < 0) return {};
      const idx = st.taps.length - 1 - i;
      return { taps: st.taps.filter((_, k) => k !== idx) };
    });
  const pickTap = (grp: (typeof groups)[number]) => taps.find((t) => t.id === grp.ids[0] && t.ability === grp.ability);
  const togglePick = (grp: (typeof groups)[number]) =>
    ix.patch((st) => {
      const id = grp.ids[0]!;
      if (st.taps.some((t) => t.id === id)) return { taps: st.taps.filter((t) => t.id !== id), srcPick: null };
      const pk = grp.pick!;
      const start = suggestFromHand(pk, costDemand(d.cost, producedMana(d, st.taps))) ?? allOf(pk, pk.colors[0]!);
      return { taps: [...st.taps, { id, ability: grp.ability, option: 0, mana: toMana(pk, start) }], srcPick: null };
    });
  const setSplit = (grp: (typeof groups)[number], c: ManaCounts) =>
    ix.patch((st) => ({ taps: st.taps.map((t) => (t.id === grp.ids[0] && t.ability === grp.ability ? { ...t, mana: toMana(grp.pick!, c) } : t)) }));
  const splitsReady = taps.every((t) => {
    const sc = d.sources.find((x) => x.id === t.id && x.ability === t.ability);
    return !sc?.pick || !t.mana || pickReady(sc.pick, toCounts(t.mana));
  });
  const setPool = (k: ManaSymbol, n: number) => ix.patch((s) => ({ usePool: { ...s.usePool, [k]: Math.max(0, Math.min(pool[k] ?? 0, n)) } }));
  const need = costSymbolCount(d.cost);
  const have = manaTotal(made) + poolUsed;
  const short = d.canAutoPay || d.phyrexian > 0 ? 0 : need - mostMana(d);
  return (
    <Shell kind="pay" title={title || `Pay ${d.cost}`} hint="Click your lands on the table (or below), or Auto pay. Space = auto pay.">
      <Keys onPrimary={d.canAutoPay ? auto : null} onCancel={cancel} />
      <div className="row gap wrap">
        <span>
          Need <ManaCost cost={d.cost} size="lg" />
        </span>
        <span className={cx('muted', have >= need && need > 0 && 'good')}>
          selected {have} of {need}
          {have > 0 && (
            <>
              {' '}
              {MANA_ORDER.filter((k) => made[k] + (usePool[k] ?? 0) > 0).map((k) => (
                <span key={k} className="paychip">
                  <Pip sym={parseSymbol(k)} size="sm" />×{made[k] + (usePool[k] ?? 0)}
                </span>
              ))}
            </>
          )}
        </span>
      </div>
      <div className="row gap wrap pay-actions">
        {d.canAutoPay && (
          <button className="btn btn-primary" data-coach="pay" onClick={auto} title={d.autoPlan?.length ? `Taps ${autoPlanText(d, view)}` : undefined}>
            Auto pay
            <kbd className="kbd">Space</kbd>
          </button>
        )}
        {d.canAutoPay && !taps.length && <span className="muted small autopay-note">Auto pay taps: {autoPlanText(d, view)} (marked on the table)</span>}
        <button className="btn" onClick={manual} disabled={(!taps.length && !poolUsed && !phyLife) || !splitsReady} title={splitsReady ? 'Pay using the selected sources' : 'Finish choosing the colors for every source you picked'}>
          Pay with selected
        </button>
        <button className="btn" onClick={() => ix.patch(() => ({ taps: [], usePool: {}, phyLife: 0, srcPick: null }))} disabled={!taps.length && !poolUsed && !phyLife}>
          Reset
        </button>
        {cancel && (
          <button className="btn" data-coach="cancel" onClick={cancel}>
            Cancel
          </button>
        )}
      </div>
      {short > 0 && (
        <div className="warn-line small" role="status">
          Your lands and other mana make {need - short} of the {need} mana this costs.{cancel && ' Cancel to take it back.'}
        </div>
      )}
      {manaTotal(pool) > 0 && (
        <div className="row gap wrap small">
          <span className="muted">Mana pool:</span>
          {MANA_ORDER.filter((k) => pool[k] > 0).map((k) => (
            <span key={k} className="row gap">
              <Pip sym={parseSymbol(k)} size="sm" />
              <button className="btn btn-xs" onClick={() => setPool(k, (usePool[k] ?? 0) - 1)}>
                -
              </button>
              {usePool[k] ?? 0}/{pool[k]}
              <button className="btn btn-xs" onClick={() => setPool(k, (usePool[k] ?? 0) + 1)}>
                +
              </button>
            </span>
          ))}
        </div>
      )}
      {d.phyrexian > 0 && (
        <div className="row gap small">
          <span>Pay Phyrexian symbols with life (2 each):</span>
          <button className="btn btn-xs" onClick={() => ix.patch((s) => ({ phyLife: Math.max(0, s.phyLife - 1) }))}>
            -
          </button>
          {phyLife}/{d.phyrexian}
          <button className="btn btn-xs" onClick={() => ix.patch((s) => ({ phyLife: Math.min(d.phyrexian, s.phyLife + 1) }))}>
            +
          </button>
          <span className="muted">({phyLife * 2} life)</span>
        </div>
      )}
      <div className="sources">
        {groups.map((grp) => {
          const used = taps.filter((t) => grp.ids.includes(t.id) && t.ability === grp.ability);
          return (
            <div key={grp.key} className={cx('source', used.length > 0 && 'source-on')} {...flashProps(...grp.ids)}>
              <span className="source-name">
                {grp.name}
                {!grp.units && grp.ids.length > 1 ? ` ×${grp.ids.length}` : ''}
              </span>
              {grp.cost && <span className="muted small"><GameText text={grp.cost} /></span>}
              {grp.units && (
                <span className="storage-tag" title="Each click removes one counter for one mana. Auto pay works out how many to use.">
                  {used.length > 0 ? `${used.length} of ${grp.units} counters` : `${grp.units} counter${grp.units === 1 ? '' : 's'}`}
                </span>
              )}
              {grp.pick && !grp.units && (
                <span className="row gap wrap">
                  <button className={cx('btn btn-xs', used.length > 0 && 'btn-on')} onClick={() => togglePick(grp)} title={`Add ${grp.pick.amount} mana in any combination of colors`}>
                    {used.length > 0 ? 'Using' : `Use: ${grp.pick.amount} mana, pick colors`}
                  </button>
                  {pickTap(grp)?.mana && (
                    <ManaPicker
                      pick={grp.pick}
                      counts={toCounts(pickTap(grp)!.mana!)}
                      onChange={(c) => setSplit(grp, c)}
                      demand={costDemand(d.cost, producedMana(d, taps.filter((t) => t !== pickTap(grp))))}
                      suggestLabel="For this cost"
                      compact
                    />
                  )}
                </span>
              )}
              {!grp.pick && grp.options.map((opt, oi) => {
                const n = used.filter((t) => t.option === oi).length;
                const multi = grp.ids.length > 1 || !!grp.units;
                return (
                  <span key={oi} className="row gap">
                    <button className={cx('btn btn-xs', n > 0 && 'btn-on')} onClick={() => (!multi && n > 0 ? remove(grp, oi) : add(grp, oi))} title={symbolWords(`Add ${opt.map((m) => `{${m}}`).join('')}`)}>
                      {opt.map((m, i) => (
                        <Pip key={i} sym={parseSymbol(m)} size="sm" />
                      ))}
                      {multi && n > 0 ? ` ×${n}` : ''}
                    </button>
                    {multi && n > 0 && (
                      <button className="btn btn-xs" onClick={() => remove(grp, oi)} aria-label="Remove one">
                        -
                      </button>
                    )}
                  </span>
                );
              })}
            </div>
          );
        })}
        {!groups.length && <span className="muted small">No mana sources available.</span>}
      </div>
    </Shell>
  );
}

// ------------------------------------------------------------ distribute ----
function DistributePanel({ d, title, respond, view }: { d: DistributeDecision; title: string; respond: Respond; view: GameView }) {
  const start = useMemo(() => initDistribute(d), [d]);
  const [a, setA] = useState<Amounts>(start);
  const confirm = () => respond({ kind: 'distribute', amounts: distributeResponse(d, a) });
  const labels = useMemo(() => labelDuplicates(d.targets.filter((t) => t.ref.kind === 'object').map((t) => ({ id: t.ref.id, name: objName(view, t.ref.id) }))), [d, view]);
  const name = (r: TargetRef) => (r.kind === 'player' ? playerName(view, r.id) : labels[r.id] ?? objName(view, r.id));
  const infect = !!(d.sourceId && view.objects[d.sourceId]?.keywords?.some((k) => /^infect$/i.test(k)));
  const blockers = d.targets.length - 1;
  const defender = d.defender ? name(d.defender) : null;
  const blocked = !!d.defender && d.targets.reduce((n, t) => n + (t.lethal ?? 0), 0) >= d.total;
  const hint = !defender
    ? `${d.total} in all. Giving one more takes it from another.`
    : blocked
      ? `Not enough to get past the blockers, so none can reach ${defender}.`
      : `${blockers > 1 ? 'Each blocker needs' : 'The blocker needs'} lethal damage first. The rest hits ${defender}.`;
  return (
    <Shell kind="distribute" peek={false} title={title || `Divide ${d.total}`} hint={hint}>
      <Keys onPrimary={confirm} />
      <div className="dist">
        {d.targets.map((t) => (
          <DistRow
            key={refKey(t.ref)}
            d={d}
            a={a}
            t={t}
            name={name(t.ref)}
            view={view}
            infect={infect}
            onSet={(n) => setA((cur) => setAmount(d, cur, t.ref, n))}
          />
        ))}
      </div>
      <div className="row gap wrap dist-actions">
        <button className="btn btn-primary" onClick={confirm}>
          Confirm
        </button>
        <button className="btn" onClick={() => setA(start)} disabled={sameAmounts(a, start)} title={defender ? 'Back to the least each blocker needs, with the rest going through' : 'Back to the suggested split'}>
          Reset
        </button>
      </div>
    </Shell>
  );
}

function distOutcome(d: DistributeDecision, t: DistributeDecision['targets'][number], n: number, view: GameView, infect: boolean): { text: string; tone?: 'lethal' | 'through' } | null {
  const combat = d.targets.some((x) => x.lethal != null);
  if (!combat) return t.min > 0 || t.max != null ? { text: [t.min > 0 && `at least ${t.min}`, t.max != null && `at most ${t.max}`].filter(Boolean).join(', ') } : null;
  if (t.lethal != null) {
    const left = t.lethal - n;
    if (left > 0) return { text: `${left} short of lethal` };
    const lives = view.objects[t.ref.id]?.keywords?.some((k) => /^indestructible$/i.test(k));
    return { text: lives ? 'Lethal (indestructible)' : 'Lethal', tone: 'lethal' };
  }
  const tone = n > 0 ? ('through' as const) : undefined;
  if (t.ref.kind === 'player') {
    if (infect) return { text: `${n} poison`, tone };
    const life = view.players.find((p) => p.id === t.ref.id)?.life;
    return life == null ? null : { text: n ? `Life ${life} → ${life - n}` : `Life ${life}`, tone };
  }
  const o = view.objects[t.ref.id];
  const loyalty = o?.types?.includes('planeswalker') ? (o.loyalty ?? o.counters?.loyalty ?? o.counters?.LOYALTY) : undefined;
  return loyalty == null ? null : { text: n ? `Loyalty ${loyalty} → ${Math.max(0, loyalty - n)}` : `Loyalty ${loyalty}`, tone };
}

function DistRow({ d, a, t, name, view, infect, onSet }: { d: DistributeDecision; a: Amounts; t: DistributeDecision['targets'][number]; name: string; view: GameView; infect: boolean; onSet(n: number): void }) {
  const g = useGame();
  const n = a[refKey(t.ref)] ?? 0;
  const can = (want: number) => !sameAmounts(setAmount(d, a, t.ref, want), a);
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft != null && draft.trim() !== '') onSet(Number(draft));
    setDraft(null);
  };
  const obj = t.ref.kind === 'object' ? view.objects[t.ref.id] : undefined;
  const card = obj ? g.cardOf(obj) : null;
  const isDefender = !!d.defender && refKey(d.defender) === refKey(t.ref);
  const out = distOutcome(d, t, n, view, infect);
  const less = can(n - 1);
  const more = can(n + 1);
  const lessWhy = less ? undefined : n > 0 && t.lethal != null ? `Needs at least ${t.lethal} before any damage can go through` : undefined;
  const moreWhy = more ? undefined : isDefender ? 'Every blocker needs lethal damage first' : undefined;
  return (
    <div className={cx('dist-row', isDefender && 'dist-defender')} data-testid="dist-row" {...(obj ? flashProps(t.ref.id) : {})}>
      <span className="dist-who" {...(card ? hoverProps(card) : {})}>
        <span className="dist-name">{name}</span>
        <span className="dist-out">
          {obj?.power != null && obj.toughness != null && (
            <span title={obj.damage ? `${obj.damage} damage already marked` : undefined}>
              {obj.power}/{obj.toughness}
              {obj.damage > 0 && ` −${obj.damage}`}
              {out && ' · '}
            </span>
          )}
          {out && <span className={out.tone && `dist-${out.tone}`}>{out.text}</span>}
        </span>
      </span>
      <span className="dist-step">
        <button className="dist-btn" onClick={() => onSet(n - 1)} disabled={!less} title={lessWhy} aria-label={`One less to ${name}`}>
          −
        </button>
        <input
          className="input dist-num"
          type="text"
          inputMode="numeric"
          value={draft ?? n}
          onChange={(e) => setDraft(e.target.value.replace(/\D/g, ''))}
          onFocus={(e) => e.target.select()}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
            else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
              e.preventDefault();
              setDraft(null);
              onSet(n + (e.key === 'ArrowUp' ? 1 : -1));
            }
          }}
          aria-label={`Amount for ${name}`}
        />
        <button className="dist-btn" onClick={() => onSet(n + 1)} disabled={!more} title={moreWhy} aria-label={`One more to ${name}`}>
          +
        </button>
        <button className="btn btn-xs dist-max" onClick={() => onSet(d.total)} disabled={!more} title={moreWhy ?? `As much as possible to ${name}`} aria-label={`As much as possible to ${name}`}>
          Max
        </button>
      </span>
    </div>
  );
}

// --------------------------------------------------------- manual resolve ----
function ManualResolvePanel({ d, title, respond }: { d: DecisionOf<'manualResolve'>; title: string; respond: Respond }) {
  const done = () => respond({ kind: 'done' });
  return (
    <Shell kind="manual" title={title || 'Resolve manually'} hint="The engine can't automate this. Use the table tools (right-click cards/players or the toolbar), then press Done.">
      <Keys onPrimary={done} />
      <blockquote className="oracle-quote"><RichText text={d.text} size="in" /></blockquote>
      <button className="btn btn-primary" onClick={done}>
        Done
      </button>
    </Shell>
  );
}

export type { ManaPool };
