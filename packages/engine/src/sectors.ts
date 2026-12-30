// Space Beleren
import type { PlayerId, ObjectId } from '@commandery/shared';
import type { G } from './core.js';
import type { Gen } from './util.js';
import { chars } from './characteristics.js';
import { registerEffect, registerKeyword, registerFilterProp } from './registry.js';


export const SECTORS = ['alpha', 'beta', 'gamma'] as const;
const OPTIONS = SECTORS.map((id) => ({ id, label: `${id[0].toUpperCase()}${id.slice(1)} sector` }));

registerKeyword('Space sculptor', { passive: true });
registerFilterProp('ChosenSector', (fc, c) => { const o = typeof c === 'string' ? undefined : fc.g.obj((c as { id: ObjectId }).id); return !!o?.sector && o.sector === fc.g.s.chosenSector; });
registerFilterProp('DifferentSector', (fc, c) => { const o = typeof c === 'string' ? undefined : fc.g.obj((c as { id: ObjectId }).id); return !!o && o.sector !== (fc.source ? fc.g.obj(fc.source.id)?.sector : undefined); });

registerEffect('ChooseSector', {
  handledParams: ['AILogic'],
  *resolve(ctx, ab) {
    const r = yield { kind: 'chooseOption', purpose: 'mode', player: ctx.controller, sourceId: ctx.source?.id, prompt: `${ctx.sourceName}: choose a sector${ab.params.AILogic === 'Destroy' ? ' to destroy' : ' for +1/+1 counters'}`, options: OPTIONS, min: 1, max: 1, cancellable: false };
    ctx.g.s.chosenSector = r.kind === 'options' ? r.ids[0] : 'alpha';
    ctx.g.log(`${ctx.g.pn(ctx.controller)} chooses the ${ctx.g.s.chosenSector} sector.`);
  },
});

/** Space sculptor: every creature gets a sector, opponents choosing first. */
export function* assignSectors(g: G): Gen<boolean> {
  const sculptor = g.inZone('battlefield').find((o) => !o.phasedOut && chars(g, o).keywords.includes('Space sculptor'));
  if (!sculptor) return false;
  const order: PlayerId[] = [...g.s.seatOrder.filter((p) => p !== sculptor.controller), sculptor.controller];
  let changed = false;
  for (const player of order) {
    let left = g.battlefieldOf(player).filter((o) => !o.sector && !o.phasedOut && chars(g, o).types.includes('creature'));
    if (!left.length) continue;
    changed = true;
    if (left.length === 1) {
      const r = yield { kind: 'chooseOption', purpose: 'mode', player, sourceId: left[0].id, prompt: `Choose a sector for ${g.nameOf(left[0])}`, options: OPTIONS, min: 1, max: 1, cancellable: false };
      left[0].sector = r.kind === 'options' ? r.ids[0] : 'alpha';
    } else {
      for (const sector of ['alpha', 'beta'] as const) {
        if (!left.length) break;
        const r = yield { kind: 'chooseCards', purpose: 'other', player, prompt: `Choose your creatures for the ${sector} sector${sector === 'beta' ? ' (the rest go to gamma)' : ''}`, from: left.map((o) => o.id), min: 0, max: left.length, cancellable: false };
        const ids = new Set(r.kind === 'cards' ? r.cards : []);
        for (const o of left) if (ids.has(o.id)) o.sector = sector;
        left = left.filter((o) => !o.sector);
      }
      for (const o of left) o.sector = 'gamma';
    }
    g.touch();
    for (const s of SECTORS) {
      const names = g.battlefieldOf(player).filter((o) => o.sector === s).map((o) => g.r(o));
      if (names.length) g.log(`${g.pn(player)}'s ${s} sector: ${names.join(', ')}.`);
    }
  }
  return changed;
}
