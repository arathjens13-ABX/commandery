// Zoned play area
import { useState, type DragEvent } from 'react';
import type { CardView, ObjectId, PlayerView, ZoneName } from '@commandery/shared';
import { openMenu, type MenuItem } from '../components/Dialogs';
import { CardFrame } from '../components/CardFrame';
import { usePreview } from '../components/Preview';
import { cx } from '../lib/util';
import { PermGroup } from './BFCard';
import { useGame } from './ctx';
import { MayPlayMark, markWords } from './MayPlay';
import { fullWhy } from './playWhy';
import { zonedBattlefield, type BoardZone } from './helpers';
import { groupPermanents } from './stack';
import { libraryItems } from './TableKit';

export const DRAG_MIME = 'application/x-commandery-card';

/** Drop-target props for a zone */
export function useDropZone(to: ZoneName, enabled: boolean): { over: boolean; props: Record<string, (e: DragEvent) => void> } {
  const g = useGame();
  const [over, setOver] = useState(false);
  if (!enabled) return { over: false, props: {} };
  const accepts = (e: DragEvent) => e.dataTransfer.types.includes(DRAG_MIME);
  return {
    over,
    props: {
      onDragOver: (e) => {
        if (!accepts(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        if (!over) setOver(true);
      },
      onDragLeave: () => setOver(false),
      onDrop: (e) => {
        setOver(false);
        const id = e.dataTransfer.getData(DRAG_MIME);
        if (!id) return;
        e.preventDefault();
        g.dropCard(id, to);
      },
    },
  };
}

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

export function ZonedBattlefield({ pid }: { pid: string }) {
  const g = useGame();
  const z = zonedBattlefield(g.view, pid);
  const drop = useDropZone('battlefield', pid === g.you && !g.readOnly);
  return (
    <div className={cx('bzones', drop.over && 'drop-over')} {...drop.props}>
      <Zone k="creatures" ids={z.creatures} />
      <Zone k="artifacts" ids={z.artifacts} />
      <Zone k="enchantments" ids={z.enchantments} />
      <Zone k="planeswalkers" ids={z.planeswalkers} />
      <Zone k="lands" ids={z.lands} />
    </div>
  );
}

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
  const dLib = useDropZone('library', isYou && !g.readOnly);
  const dGy = useDropZone('graveyard', isYou && !g.readOnly);
  const dEx = useDropZone('exile', isYou && !g.readOnly);
  const menu = (e: { clientX: number; clientY: number }, items: MenuItem[]) => openMenu(e.clientX, e.clientY, items);
  const zoneMenu = (zone: 'graveyard' | 'exile'): MenuItem[] => [{ header: true, label: zone === 'graveyard' ? 'Graveyard' : 'Exile' }, { label: 'Look through', onClick: () => g.openZone(p.id, zone) }];
  const playTop: MenuItem[] = top && (top.play || g.hl[top.id]) ? [{ label: `Play the top card (${top.name})`, disabled: !!fullWhy(v, top) || !g.hl[top.id], title: fullWhy(v, top) ?? undefined, onClick: () => g.onObjectClick(top.id) }, { separator: true }] : [];
  const libTitle = drawHere ? 'Draw your card for the turn' : top ? `Library: ${p.libraryCount} cards. You know the top card: ${top.name}. Click to inspect it.` : `Library: ${p.libraryCount} cards`;
  return (
    <div className="zpiles" aria-label={`${p.name}: library, graveyard and exile`}>
      <button
        type="button"
        className={cx('zpile', 'zpile-lib', drawHere && 'zpile-draw', !p.libraryCount && 'zpile-none', dLib.over && 'drop-over')}
        title={isYou && !drawHere ? `${libTitle}. Click for library actions; drop a card here to put it on top.` : libTitle}
        aria-label={drawHere ? 'Draw a card' : `Library, ${p.libraryCount} cards${markWords(g, p.id, 'library')}`}
        aria-haspopup={isYou && !drawHere ? 'menu' : undefined}
        {...dLib.props}
        onContextMenu={(e) => {
          if (!isYou || g.readOnly) return;
          e.preventDefault();
          e.stopPropagation();
          menu(e, libraryItems(g));
        }}
        onClick={(e) => {
          e.stopPropagation();
          if (drawHere) g.drawNow();
          else if (isYou && !g.readOnly) menu(e, top ? [...playTop, ...libraryItems(g), { separator: true }, { label: `Inspect the top card (${top.name})`, onClick: () => usePreview.getState().pin(g.cardOf(top)) }] : libraryItems(g));
          else if (top) usePreview.getState().pin(g.cardOf(top));
        }}
      >
        <span className="zpile-face">{top ? <CardFrame d={g.cardOf(top)} size="xs" /> : p.libraryCount > 0 && <span className="zpile-back" />}</span>
        <span className="zpile-cap">
          {drawHere ? 'Draw' : top ? 'Top known' : 'Library'} <b>{p.libraryCount}</b>
        </span>
        <MayPlayMark pid={p.id} zone="library" />
      </button>
      <button type="button" {...dGy.props} onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); menu(e, zoneMenu('graveyard')); }} className={cx('zpile', 'zpile-gy', !gyTop && 'zpile-none', dGy.over && 'drop-over')} aria-label={`Graveyard, ${z?.graveyard.length ?? 0} cards${markWords(g, p.id, 'graveyard')}`} title={`Graveyard: ${z?.graveyard.length ?? 0} cards. Click to look through it.`} onClick={(e) => { e.stopPropagation(); g.openZone(p.id, 'graveyard'); }}>
        <span className="zpile-face">{gyTop && <CardFrame d={g.cardOf(gyTop)} size="xs" />}</span>
        <span className="zpile-cap">
          Graveyard <b>{z?.graveyard.length ?? 0}</b>
        </span>
        <MayPlayMark pid={p.id} zone="graveyard" />
      </button>
      <button type="button" {...dEx.props} onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); menu(e, zoneMenu('exile')); }} className={cx('zpile', 'zpile-ex', !exTop && 'zpile-none', dEx.over && 'drop-over')} aria-label={`Exile, ${z?.exile.length ?? 0} cards${markWords(g, p.id, 'exile')}`} title={`Exile: ${z?.exile.length ?? 0} cards. Click to look through it.`} onClick={(e) => { e.stopPropagation(); g.openZone(p.id, 'exile'); }}>
        <span className="zpile-face">{exTop && <CardFrame d={g.cardOf(exTop)} size="xs" />}</span>
        <span className="zpile-cap">
          Exile <b>{z?.exile.length ?? 0}</b>
        </span>
        <MayPlayMark pid={p.id} zone="exile" />
      </button>
    </div>
  );
}
