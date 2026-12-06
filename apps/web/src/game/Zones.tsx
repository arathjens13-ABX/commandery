// Zoned play area: each player's permanents sit in labeled zones (creatures, artifacts, enchantments,
// planeswalkers and other, lands) with the library, graveyard and exile piles alongside.
// The older free-flowing rows are still available as the "compact" board layout.
import type { CardView, ObjectId, PlayerView } from '@commandery/shared';
import { CardFrame } from '../components/CardFrame';
import { usePreview } from '../components/Preview';
import { cx } from '../lib/util';
import { PermGroup } from './BFCard';
import { useGame } from './ctx';
import { zonedBattlefield, type BoardZone } from './helpers';
import { groupPermanents } from './stack';

const ZONE_SHORT: Record<BoardZone, string> = { creatures: 'Creatures', artifacts: 'Artifacts', enchantments: 'Enchant.', planeswalkers: 'Other', lands: 'Lands' };

export const ZONE_LABEL: Record<BoardZone, string> = {
  creatures: 'Creatures',
  artifacts: 'Artifacts',
  enchantments: 'Enchantments',
  planeswalkers: 'Planeswalkers & other',
  lands: 'Lands',
};

function Zone({ k, ids }: { k: BoardZone; ids: ObjectId[] }) {
  const g = useGame();
  const objs = g.view.objects;
  const extra = (id: ObjectId) => `${g.hl[id] ?? ''}~${g.tags[id] ?? ''}`;
  const live = (o: CardView) => o.attachments.filter((a) => objs[a]?.zone === 'battlefield').length;
  return (
    <div className={cx('bz', 'bz-' + k, !ids.length && 'bz-empty')} aria-label={`${ZONE_LABEL[k]}: ${ids.length}`}>
      <span className="bz-label" title={ZONE_LABEL[k]}>
        <span className="bz-long">{ZONE_LABEL[k]}</span>
        <span className="bz-short">{ZONE_SHORT[k]}</span>
        {ids.length > 0 && <span className="bz-n">{ids.length}</span>}
      </span>
      {ids.length > 0 && (
        <div className="bz-cards">
          {groupPermanents(ids, objs, extra, live).map((grp) => (
            <PermGroup key={grp.key} ids={grp.ids} />
          ))}
        </div>
      )}
    </div>
  );
}

/** All of a player's permanents, in labeled zones. */
export function ZonedBattlefield({ pid }: { pid: string }) {
  const g = useGame();
  const z = zonedBattlefield(g.view, pid);
  return (
    <div className="bzones">
      <Zone k="creatures" ids={z.creatures} />
      <Zone k="artifacts" ids={z.artifacts} />
      <Zone k="enchantments" ids={z.enchantments} />
      <Zone k="planeswalkers" ids={z.planeswalkers} />
      <Zone k="lands" ids={z.lands} />
    </div>
  );
}

/** Library, graveyard and exile as piles. Your library glows and draws a card when the game asks you to draw. */
export function Piles({ p }: { p: PlayerView }) {
  const g = useGame();
  const v = g.view;
  const z = v.zones[p.id];
  const isYou = g.you === p.id;
  const drawHere = isYou && g.drawPending;
  const topId = z?.libraryTopKnown;
  const top = topId ? v.objects[topId] : undefined;
  const gyTop = z?.graveyard.length ? v.objects[z.graveyard.at(-1)!] : undefined;
  const exTop = z?.exile.length ? v.objects[z.exile.at(-1)!] : undefined;
  const libTitle = drawHere ? 'Draw your card for the turn' : top ? `Library: ${p.libraryCount} cards. You know the top card: ${top.name}. Click to inspect it.` : `Library: ${p.libraryCount} cards`;
  return (
    <div className="zpiles" aria-label={`${p.name}: library, graveyard and exile`}>
      <button
        type="button"
        className={cx('zpile', 'zpile-lib', drawHere && 'zpile-draw', !p.libraryCount && 'zpile-none')}
        title={libTitle}
        aria-label={drawHere ? 'Draw a card' : `Library, ${p.libraryCount} cards`}
        onClick={(e) => {
          e.stopPropagation();
          if (drawHere) g.drawNow();
          else if (top) usePreview.getState().pin(g.cardOf(top));
        }}
      >
        <span className="zpile-face">{top ? <CardFrame d={g.cardOf(top)} size="xs" /> : p.libraryCount > 0 && <span className="zpile-back" />}</span>
        <span className="zpile-cap">
          {drawHere ? 'Draw' : top ? 'Top known' : 'Library'} <b>{p.libraryCount}</b>
        </span>
      </button>
      <button type="button" className={cx('zpile', 'zpile-gy', !gyTop && 'zpile-none')} title={`Graveyard: ${z?.graveyard.length ?? 0} cards. Click to look through it.`} onClick={(e) => { e.stopPropagation(); g.openZone(p.id, 'graveyard'); }}>
        <span className="zpile-face">{gyTop && <CardFrame d={g.cardOf(gyTop)} size="xs" />}</span>
        <span className="zpile-cap">
          Graveyard <b>{z?.graveyard.length ?? 0}</b>
        </span>
      </button>
      <button type="button" className={cx('zpile', 'zpile-ex', !exTop && 'zpile-none')} title={`Exile: ${z?.exile.length ?? 0} cards. Click to look through it.`} onClick={(e) => { e.stopPropagation(); g.openZone(p.id, 'exile'); }}>
        <span className="zpile-face">{exTop && <CardFrame d={g.cardOf(exTop)} size="xs" />}</span>
        <span className="zpile-cap">
          Exile <b>{z?.exile.length ?? 0}</b>
        </span>
      </button>
    </div>
  );
}
