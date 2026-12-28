import type { ActionStyle } from '../../lib/actionStyles';
import { isBigFight } from '../scenes';
import { brawlers } from './brawl';
import type { StyleScenes } from './director';
import { after, blow, cards, clearPads, enter, staged, standDown } from './fight';
import { lane } from './lane';
import { live } from './live';
import { film } from './film';
import { arcade } from './arcade';
import { comic } from './comic';
import { living } from './living';
import { battlefield } from './field';
import { onStage } from './set';

/** My mix: the cards fight, and when it matters the view moves in on them. */
const mix: StyleScenes = {
  ...cards,
  async damage(d, b) {
    const fights = staged(b.fights);
    const big = fights.length === 1 && isBigFight(fights[0]!) && fights[0]!.blockers.length <= 4 && !d.room().phone;
    if (!big) return cards.damage(d, b);
    const f = fights[0]!;
    if (!d.standing.fights.has(f.attacker.id)) {
      if (d.isStanding) await standDown(d);
      await enter(d, fights, true);
    }
    const at = d.middle(d.standing.fights.get(f.attacker.id)!.map((a) => a.at));
    d.layer.style.transformOrigin = `${at.x}px ${at.y}px`;
    d.layer.style.transform = 'scale(1.2)';
    void d.show.play(d.layer, [{ transform: 'none' }, { transform: 'scale(1.2)' }], 320);
    await blow(d, f, true);
    d.layer.style.transform = '';
    void d.show.play(d.layer, [{ transform: 'scale(1.2)' }, { transform: 'none' }], 320);
    await Promise.all([clearPads(d), after(d, f)]);
    if (d.isStanding) await standDown(d);
  },
};

export const STYLES: Record<ActionStyle, StyleScenes> = {
  mix, cards: brawlers, lane, live,
  film: onStage(film), arcade: onStage(arcade), comic: onStage(comic), art: onStage(living), field: onStage(battlefield),
};
/** Styles that draw the art of a card large, so it has to be there in time. */
export const NEEDS_ART: ReadonlySet<ActionStyle> = new Set(['lane', 'live', 'film', 'arcade', 'comic', 'art', 'field']);
/** Styles that show a chain of triggers as steps in the middle of the table. */
export const SHOWS_CHAIN: Record<ActionStyle, boolean> = { mix: true, lane: true, live: true, cards: false, film: false, arcade: false, comic: false, art: false, field: false };
