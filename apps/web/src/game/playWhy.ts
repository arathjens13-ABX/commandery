import type { CardView, GameView, LegalAction, ObjectId, PlayerId, PlayWait } from '@commandery/shared';

export type PileZone = 'graveyard' | 'exile' | 'library';

const isPlay = (a: LegalAction) => a.type === 'cast' || a.type === 'playLand';

export function canPlayNow(v: GameView, id: ObjectId): boolean {
  const d = v.pending?.mine ? v.pending.decision : undefined;
  return d?.kind === 'priority' && d.actions.some((a) => isPlay(a) && 'card' in a && a.card === id && !('affordable' in a && a.affordable === false));
}

/** Cards in a pile the viewer may play */
export function yoursToPlay(v: GameView, pid: PlayerId, zone: PileZone): ObjectId[] {
  const z = v.zones[pid];
  const ids = zone === 'library' ? (z?.libraryTopKnown ? [z.libraryTopKnown] : []) : (z?.[zone] ?? []);
  return ids.filter((id) => v.objects[id]?.play).reverse();
}

const when = (v: GameView) => (v.activePlayer !== v.you ? 'On your turn' : v.step === 'main1' || v.step === 'main2' ? 'After the stack' : 'In your main phase');

export function shortWhy(v: GameView, o: CardView): string | null {
  if (!o.play?.wait || canPlayNow(v, o.id)) return null;
  const say: Record<PlayWait, string> = {
    timing: when(v),
    step: 'Not in this step',
    landUsed: 'Land already played',
    mana: o.play.short ? `Needs ${o.play.short} more` : 'Not enough mana',
    cost: "Can't pay its extra cost",
    targets: 'No legal target',
    stopped: 'Not allowed right now',
    splitSecond: 'After split second',
  };
  return say[o.play.wait];
}

export function fullWhy(v: GameView, o: CardView): string | null {
  if (!o.play?.wait || canPlayNow(v, o.id)) return null;
  const name = o.name ?? 'This card';
  const { cost, short } = o.play;
  const verb = o.play.cost === undefined ? 'played' : 'cast';
  const say: Record<PlayWait, string> = {
    timing: `you need your own main phase with nothing on the stack.`,
    step: `its text only allows it at another point of the turn.`,
    landUsed: `you already played a land this turn.`,
    mana: `${cost ? `it costs ${cost}` : 'it costs more than you have'}${short ? ` and you still need ${short}` : ''}.`,
    cost: `you can't pay its extra cost (such as a sacrifice or a discard).`,
    targets: `there is nothing it can legally target.`,
    stopped: `another card or effect doesn't allow it.`,
    splitSecond: `a spell with split second is on the stack.`,
  };
  return `${name} can't be ${verb} now: ${say[o.play.wait]}`;
}
