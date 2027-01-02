import { useMemo } from 'react';
import { FORMATS, type CardView, type Decision, type GameView } from '@commandery/shared';
import type { ClientCard } from '@commandery/shared';
import { useCardCache } from '../cards/store';
import { fromView, handVerdict, identityOf, type HandCard, type HandVerdict } from '../lib/handVerdict';
import { useSettings } from '../lib/settings';
import { useGame } from './ctx';

type MulliganDecision = Extract<Decision, { kind: 'mulligan' }>;

export function verdictFor(view: GameView, d: MulliganDecision, byId: Record<string, ClientCard>): HandVerdict | null {
  const me = view.players.find((p) => p.id === view.you);
  if (!me) return null;
  const card = (o: CardView): HandCard => (o.cardId ? byId[o.cardId] : undefined) ?? fromView(o);
  const see = (ids: (string | undefined)[]) => ids.flatMap((id) => (id && view.objects[id] ? [card(view.objects[id])] : []));
  const cards = see(d.hand);
  if (cards.length !== d.hand.length) return null;
  const commanders = see(me.commanders.filter((c) => !c.signatureOf).map((c) => c.objectId));
  const fmt = FORMATS[view.format];
  const free = fmt.freeMulligan === 'always' || (fmt.freeMulligan === 'multiplayer' && view.players.length > 2);
  return handVerdict({
    cards, commanders, identity: identityOf(commanders),
    deckLands: me.deckList?.reduce((n, c) => n + (c.types.includes('land') ? c.count : 0), 0),
    libraryCount: me.libraryCount,
    // CR 103.8a
    drawsTurnOne: view.players.length > 2 || !!fmt.everyoneDraws || view.activePlayer !== me.id,
    toBottom: Math.max(0, d.mulligansTaken - (free ? 1 : 0)),
    nextIsFree: d.freeMulligan,
  });
}

/** The coach has its own words in a guided game */
export function useHandVerdict(d: MulliganDecision): HandVerdict | null {
  const { view } = useGame();
  const on = useSettings((s) => s.handAdvice) && !view.guided;
  const byId = useCardCache((s) => s.byId);
  return useMemo(() => (on ? verdictFor(view, d, byId) : null), [on, view, d, byId]);
}
