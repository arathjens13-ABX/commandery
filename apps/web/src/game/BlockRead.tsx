// Block step readout: each attacker as a card-like row with its combat keywords spelled out (gained ones flagged),
// combat text, what it takes to block it, and a preview of who dies with the blocks you have assigned or are about to.
import type { CardView, GameView, ObjectId } from '@commandery/shared';
import { useCardCache } from '../cards/store';
import { GameText } from '../components/ManaCost';
import { symbolWords } from '../lib/mana';
import { cx } from '../lib/util';
import { cantBlockReason, combatLines, combatTraits, hasCombatTriggers, outcomeText, previewBlock, type CombatTrait, type PrintedFace } from './combatRead';
import { flashProps } from './flash';
import { hoverProps } from '../components/Preview';
import type { CardDisplay } from '../components/CardFrame';

/** The printed face of a permanent from the card cache (undefined for tokens / unknown cards). */
export function usePrintedFace(o: CardView | undefined): PrintedFace | undefined {
  const card = useCardCache((s) => (o?.cardId ? s.byId[o.cardId] : undefined));
  if (!o || !card) return undefined;
  return card.faces[o.faceIndex] ?? card.faces[0];
}

export function TraitPills({ traits, max, compact }: { traits: CombatTrait[]; max?: number; compact?: boolean }) {
  const shown = max ? traits.slice(0, max) : traits;
  return (
    <>
      {shown.map((t) => (
        <span key={t.key} className={cx('trait', 'trait-' + t.tone, t.gained && 'trait-gained', compact && 'trait-sm')} title={symbolWords(`${t.label}: ${t.why}${t.gained && t.key !== 'pump' ? ' (gained, not printed on the card)' : ''}`)}>
          {compact && t.gained && t.key !== 'pump' ? '+' : ''}
          <GameText text={t.label} />
          {!compact && t.gained && t.key !== 'pump' && <span className="trait-new">gained</span>}
        </span>
      ))}
      {max && traits.length > max && (
        <span className={cx('trait', 'trait-other', compact && 'trait-sm')} title={symbolWords(traits.slice(max).map((t) => `${t.label}: ${t.why}`).join('\n'))}>
          +{traits.length - max}
        </span>
      )}
    </>
  );
}

interface AttackerReadProps {
  view: GameView;
  id: ObjectId;
  label: string;
  labels: Record<string, string>;
  /** Blockers I have assigned to this attacker so far. */
  blockers: ObjectId[];
  /** Blocker I have picked and not yet assigned (null when none). */
  pick: ObjectId | null;
  /** The picked blocker may block this attacker. */
  can: boolean;
  minBlockers?: number;
  onClick(): void;
  cardOf(o: CardView): CardDisplay;
}

export function AttackerRead({ view, id, label, labels, blockers, pick, can, minBlockers, onClick, cardOf }: AttackerReadProps) {
  const o = view.objects[id];
  const face = usePrintedFace(o);
  if (!o) return null;
  const traits = combatTraits(o, face);
  const lines = combatLines(o.text);
  const nameOf = (x: ObjectId) => labels[x] ?? view.objects[x]?.name ?? x;
  const objs = (ids: ObjectId[]) => ids.map((x) => view.objects[x]).filter((x): x is CardView => !!x);
  const out = blockers.length ? previewBlock(o, objs(blockers), hasCombatTriggers) : null;
  const pickAdds = !!pick && can && !blockers.includes(pick);
  const ifPick = pickAdds ? previewBlock(o, objs([...blockers, pick!]), hasCombatTriggers) : null;
  const pickObj = pick ? view.objects[pick] : undefined;
  const sure = traits.filter((t) => t.tone === 'lethal' || t.tone === 'strike' || t.tone === 'tough').slice(0, 2);
  const pt = o.power != null && o.toughness != null ? `${o.power}/${o.toughness}` : '';
  return (
    <div
      className={cx('atk-read', blockers.length > 0 && 'on', pick && (can ? 'can' : 'cannot'))}
      {...flashProps(id)}
      {...hoverProps(cardOf(o))}
      role="button"
      tabIndex={0}
      onClick={onClick}
      onKeyDown={(e) => {
        if (e.key === 'Enter') onClick();
      }}
      data-testid="atk-read"
    >
      <div className="atk-read-head">
        <span className="atk-read-name">{label}</span>
        {pt && (
          <span className={cx('atk-read-pt', o.damage > 0 && 'hurt')} title={o.damage ? `${o.damage} damage already marked` : undefined}>
            {pt}
            {o.damage > 0 && <small> −{o.damage}</small>}
          </span>
        )}
      </div>
      <div className="atk-read-traits">{traits.length ? <TraitPills traits={traits} /> : <span className="atk-read-plain">No combat keywords</span>}</div>
      {sure.map((t) => (
        <div key={t.key} className="atk-read-why">
          <b><GameText text={t.label} />:</b> <GameText text={t.why} />
        </div>
      ))}
      {lines.map((l, i) => (
        <div key={i} className="atk-read-line">
          <GameText text={l} />
        </div>
      ))}
      {minBlockers && minBlockers > 1 ? <div className="atk-read-need">Needs {minBlockers} or more blockers</div> : null}
      {out && (
        <div className={cx('atk-read-out', out.blockers && Object.values(out.blockers).includes('dies') && 'bad', out.attacker === 'dies' && 'good')} data-testid="atk-outcome">
          <span className="atk-read-k">Blocked by {blockers.map(nameOf).join(', ')}:</span> {outcomeText(out, nameOf, id)}
          {out.caveat && <span className="atk-read-caveat"> (combat abilities may change this)</span>}
        </div>
      )}
      {ifPick && pickObj && (
        <div className={cx('atk-read-out', 'whatif', ifPick.blockers[pick!] === 'dies' && 'bad', ifPick.attacker === 'dies' && 'good')} data-testid="atk-whatif">
          <span className="atk-read-k">If {nameOf(pick!)} blocks:</span> {outcomeText(ifPick, nameOf, id)}
          {ifPick.caveat && <span className="atk-read-caveat"> (combat abilities may change this)</span>}
        </div>
      )}
      {pick && !can && pickObj && !blockers.includes(pick) && (
        <div className="atk-read-cant">
          {nameOf(pick)} can't block this: {cantBlockReason(o, pickObj)}
        </div>
      )}
    </div>
  );
}

/** Small pills for a blocker row (first strike, deathtouch... matter on the blocking side too). */
export function BlockerTraits({ o }: { o: CardView | undefined }) {
  const face = usePrintedFace(o);
  if (!o) return null;
  const traits = combatTraits(o, face).filter((t) => t.tone !== 'evasion');
  if (!traits.length) return null;
  return (
    <span className="blk-traits">
      <TraitPills traits={traits} max={4} compact />
    </span>
  );
}
