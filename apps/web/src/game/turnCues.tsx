import { pageTitle } from '../lib/pageTitle';
import { useEffect, useRef, useState } from 'react';
import { useDiceBusy } from './DiceFx';
import type { Decision, GameView, PlayerId } from '@commandery/shared';
import { useSettings } from '../lib/settings';
import { play } from '../sound/player';
import { STEP_ORDER } from './helpers';

const PRIORITY_STEPS = STEP_ORDER.filter((s) => s !== 'untap' && s !== 'cleanup');

const STEP_PHRASE: Record<string, string> = {
  upkeep: 'upkeep', draw: 'draw step', main1: 'Main 1', beginCombat: 'combat', declareAttackers: 'declare attackers', declareBlockers: 'declare blockers',
  firstStrikeDamage: 'first-strike damage', combatDamage: 'combat damage', endCombat: 'end of combat', main2: 'Main 2', end: 'end step',
};

export function nextPlayer(view: GameView, pid: PlayerId): PlayerId {
  const ps = view.players;
  const i = ps.findIndex((p) => p.id === pid);
  for (let k = 1; k <= ps.length; k++) {
    const p = ps[(i + k) % ps.length]!;
    if (p.status === 'playing') return p.id;
  }
  return pid;
}

function nameOf(view: GameView, pid: PlayerId): string {
  if (pid === view.you) return 'your';
  return `${view.players.find((p) => p.id === pid)?.name ?? pid}'s`;
}

// Mulldrifter
const STACK_WORD: Record<string, string> = { triggered: ' trigger', activated: ' ability' };

export function passOutcome(view: GameView): string {
  const top = view.stack[view.stack.length - 1];
  if (top) return `${top.name}${STACK_WORD[top.kind] ?? ''} resolves`;
  const step = view.step;
  if (step === 'end' || step === 'cleanup') {
    const n = nextPlayer(view, view.activePlayer);
    return n === view.you ? 'your turn starts' : `${nameOf(view, n)} turn starts`;
  }
  if (['declareAttackers', 'declareBlockers', 'firstStrikeDamage'].includes(step) && !view.combat?.attackers.length) return 'go to end of combat (no attackers)';
  if (step === 'beginCombat') return view.activePlayer === view.you ? 'declare attackers' : 'attackers are declared';
  const i = PRIORITY_STEPS.indexOf(step as (typeof PRIORITY_STEPS)[number]);
  let next = PRIORITY_STEPS[i + 1];
  if (next === 'firstStrikeDamage') {
    const fs = (view.combat?.attackers ?? []).some((a) => [a.id, ...a.blockedBy].some((id) => (view.objects[id]?.keywords ?? []).some((k) => /^(first|double) strike$/i.test(k))));
    if (!fs) next = 'combatDamage';
  }
  return next ? `go to ${STEP_PHRASE[next] ?? next}` : 'the step ends';
}

const VERB: Record<Decision['kind'], string> = {
  mulligan: 'deciding on a mulligan',
  priority: 'thinking',
  declareAttackers: 'declaring attackers',
  declareBlockers: 'declaring blockers',
  chooseTargets: 'choosing targets',
  chooseCards: 'choosing cards',
  arrange: 'ordering cards',
  chooseOption: 'making a choice',
  chooseNumber: 'choosing a number',
  chooseMana: 'choosing mana colors',
  payMana: 'paying mana',
  manualResolve: 'resolving an effect by hand',
  distribute: 'dividing damage',
};

export function pendingVerb(kind: Decision['kind']): string {
  return VERB[kind] ?? 'thinking';
}

// ------------------------------------------------------------------ banner ----
interface Herald {
  key: string;
  mine: boolean;
  title: string;
  sub: string;
}

export function TurnHerald({ view, readOnly }: { view: GameView; readOnly: boolean }) {
  const mode = useSettings((s) => s.turnBanner);
  const key = view.status === 'playing' && view.turn > 0 ? `${view.turn}:${view.activePlayer}` : '';
  const last = useRef(key);
  const [h, setH] = useState<Herald | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const diceBusy = useDiceBusy((s) => s.busy);
  useEffect(() => {
    if (key === last.current) return;
    last.current = key;
    if (!key || mode === 'off') return;
    const mine = !readOnly && view.activePlayer === view.you;
    if (!mine && mode === 'mine') return;
    const who = view.players.find((p) => p.id === view.activePlayer)?.name ?? view.activePlayer;
    setH({ key, mine, title: mine ? 'Your turn' : `${who}'s turn`, sub: `Turn ${view.turn}` });
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  }, [key, mode, readOnly, view.activePlayer, view.you, view.players, view.turn]);
  useEffect(() => {
    if (!h || diceBusy || timer.current) return;
    const k = h.key;
    timer.current = setTimeout(() => setH((x) => (x?.key === k ? null : x)), h.mine ? 1900 : 1300);
  }, [h, diceBusy]);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  if (!h || diceBusy) return null;
  return (
    <div className={`wt-herald ${h.mine ? 'wt-herald-mine' : 'wt-herald-opp'}`} key={h.key} role="status" aria-live="polite">
      <div className="wt-herald-band">
        <span className="wt-herald-title">{h.title}</span>
        <span className="wt-herald-sub">{h.sub}</span>
      </div>
    </div>
  );
}

// ------------------------------------------------------------- tab + chime ----
const TITLE_MARK = '● ';

export function useTurnAlerts(view: GameView, mineDecisionId: number | null, readOnly: boolean): void {
  const chime = useSettings((s) => s.sound);
  const effects = useSettings((s) => s.soundOn);
  const myTurnKey = !readOnly && view.status === 'playing' && view.turn > 0 && view.activePlayer === view.you ? `${view.turn}` : null;
  const lastTurn = useRef(myTurnKey);
  const lastDecision = useRef(mineDecisionId);

  useEffect(() => {
    const startedMyTurn = myTurnKey !== null && myTurnKey !== lastTurn.current;
    lastTurn.current = myTurnKey;
    const newDecision = mineDecisionId !== null && lastDecision.current === null;
    lastDecision.current = mineDecisionId;
    if (readOnly) return;
    const away = typeof document !== 'undefined' && document.hidden;
    if (startedMyTurn && (chime || (effects && !away))) play('turn', { keep: true });
    else if (newDecision && chime && away) play('nudge', { keep: true });
  }, [myTurnKey, mineDecisionId, chime, effects, readOnly]);

  useEffect(() => {
    if (typeof document === 'undefined' || readOnly) return;
    const apply = () => {
      document.title = mineDecisionId !== null && document.hidden ? `${TITLE_MARK}${myTurnKey ? 'Your turn' : 'Your move'} · ${pageTitle()}` : pageTitle();
    };
    apply();
    document.addEventListener('visibilitychange', apply);
    return () => {
      document.removeEventListener('visibilitychange', apply);
      document.title = pageTitle();
    };
  }, [mineDecisionId, myTurnKey, readOnly]);
}
