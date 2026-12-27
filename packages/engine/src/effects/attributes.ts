import { queryStatic } from '../statics.js';
// AlterAttribute (Murders at Karlov Manor and later): solved Cases, suspected creatures, saddled Mounts, harnessed artifacts.
// Kept in obj.special; a new object (after a zone change) starts without them. Casting the spell of a
// prepared creature: prepared.ts.
import { emit } from '../events.js';
import { registerEffect, registerFilterProp, registerKeyword, registerValue } from '../registry.js';
import { subjects } from './util.js';
import { moveObject } from '../ops.js';
import { addEffect } from '../effectsUtil.js';
import { EngineUnsupported } from '../resolve.js';
import { parseInlineScript } from '../characteristics.js';
import { tapPowerOf } from '../costs.js';
import { matchesFilter, filterCtxOf } from '../filters.js';
import { prepareSpellOf } from '../prepared.js';
import type { GameObject } from '../state.js';

export const SUPPORTED_ATTRIBUTES = ['Solved', 'Suspected', 'Saddled', 'Harnessed', 'Prepared'];

registerEffect('AlterAttribute', {
  handledParams: ['Attributes', 'Activate', 'RememberAltered'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const attrs = (ab.params.Attributes ?? '').split(',').map((x) => x.trim()).filter(Boolean);
    const on = ab.params.Activate !== 'False';
    for (const a of attrs) if (!SUPPORTED_ATTRIBUTES.includes(a) && a !== 'Prepared' && a !== 'Plotted' && a !== 'Commander') throw new EngineUnsupported(`AlterAttribute ${a}`);
    for (const o0 of subjects(ctx, ab, 'Self').objects) {
      const o = g.obj(o0.id);
      if (!o) continue;
      if (attrs.includes('Plotted')) {
        // "it becomes plotted": a card in exile that may be cast free as a sorcery on a later turn (Aven Interrupter-style plot effects)
        if (o.zone !== 'exile') continue;
        (o.special ??= {}).plotted = g.s.turn;
        g.log(`${g.r(o.id)} becomes plotted.`);
        emit(g, { type: 'BecomesPlotted', card: o.id, player: ctx.controller });
        g.touch();
        continue;
      }
      // "That creature becomes your commander. Any other commanders you have are no longer your commander." (You're in Command)
      if (attrs.includes('Commander')) {
        const owner = g.player(o.owner);
        if (on) {
          const key = `${o.owner}:${o.cardId}` as typeof owner.commanderKeys[number];
          o.commanderKey = key;
          if (!owner.commanderKeys.includes(key)) owner.commanderKeys.push(key);
          g.log(`${g.r(o.id)} becomes ${g.pn(o.owner)}'s commander.`);
        } else if (o.commanderKey) {
          const key = o.commanderKey;
          delete o.commanderKey;
          if (!Object.values(g.s.objects).some((x) => x.commanderKey === key)) owner.commanderKeys = owner.commanderKeys.filter((k) => k !== key);
          g.log(`${g.r(o.id)} is no longer ${g.pn(o.owner)}'s commander.`);
        }
        g.touch();
        continue;
      }
      // "This creature enters prepared": it isn't on the battlefield yet, so ops.moveObject prepares the permanent it becomes
      if (attrs.includes('Prepared') && on && ctx.scratch.replacedCard && o.id === (ctx.scratch.replacedCard as GameObject).id) {
        (ctx.scratch.replacedEvent as Record<string, unknown>).prepared = true;
        continue;
      }
      if (o.zone !== 'battlefield') continue;
      const sp = (o.special ??= {});
      for (const a of attrs) {
        const key = a.toLowerCase();
        if (a === 'Suspected' && on && queryStatic(g, 'CantBeSuspected', o)) { g.log(`${g.r(o.id)} can't become suspected.`); continue; }
        // only a creature with a prepare spell can become prepared, and only once at a time
        const spell = a === 'Prepared' && on ? prepareSpellOf(g, o) : null;
        if (a === 'Prepared' && (on ? !spell || !!sp.prepared : !sp.prepared)) continue;
        if (ab.params.RememberAltered === 'True' && !ctx.remembered.includes(o.id)) ctx.remembered.push(o.id);
        const firstSaddle = a === 'Saddled' && on && sp.saddledTurn !== g.s.turn;
        if (a === 'Saddled') { if (on) sp.saddledTurn = g.s.turn; else delete sp.saddledTurn; }
        else if (on) sp[key] = spell ?? true; else delete sp[key];
        const verb = a === 'Solved' ? 'is solved' : a === 'Suspected' ? (on ? 'becomes suspected' : 'is no longer suspected') : a === 'Saddled' ? 'becomes saddled' : a === 'Harnessed' ? 'becomes harnessed' : on ? 'becomes prepared' : 'becomes unprepared';
        g.log(`${g.r(o.id)} ${verb}.`);
        if (a === 'Saddled' && on) emit(g, { type: 'BecameSaddled', card: o.id, player: o.controller, extra: { first: firstSaddle } });
        if (a === 'Solved' && on) emit(g, { type: 'CaseSolved', card: o.id, player: o.controller });
      }
      g.touch();
    }
  },
});

const objOf = (c: GameObject | string): GameObject | undefined => (typeof c === 'string' ? undefined : c);
registerFilterProp('IsSolved', (_fc, c) => !!objOf(c)?.special?.solved);
registerFilterProp('IsSuspected', (_fc, c) => !!objOf(c)?.special?.suspected);
registerFilterProp('IsHarnessed', (_fc, c) => !!objOf(c)?.special?.harnessed);
registerFilterProp('IsPrepared', (_fc, c) => !!objOf(c)?.special?.prepared);
registerFilterProp('IsSaddled', (fc, c) => { const o = objOf(c); return !!o && o.special?.saddledTurn === fc.g.s.turn; });

// "Count$ValidSelf Card.IsSuspected": 1 if the source itself matches
registerValue('Count$ValidSelf', (ctx, arg) => (ctx.source && matchesFilter(filterCtxOf(ctx), arg.trim() || 'Card', ctx.source) ? 1 : 0));

// Station (702.184): "Tap another untapped creature you control: put charge counters equal to its power on this permanent.
// Station only as a sorcery." The `Station$ N` statics apply from N counters on (values.ts conditionOk).
registerValue('Tapped$StationPower', (ctx) => ((ctx.scratch.tapped as GameObject[] | undefined) ?? []).reduce((a, o) => a + tapPowerOf(ctx.g, ctx.g.obj(o.id) ?? o, ctx.source ?? ctx.sourceLki?.obj, true), 0));
registerKeyword('Station', {
  abilities() {
    const a = parseInlineScript('AB$ PutCounter | Cost$ tapXType<1/Creature.Other/another untapped creature you control> | Defined$ Self | CounterType$ CHARGE | CounterNum$ Tapped$StationPower | OfKeyword$ Station | SorcerySpeed$ True | SpellDescription$ Station', 'AB');
    return a ? [a] : [];
  },
});

// Saddle N (702.171): tap other untapped creatures with total power N or more: this Mount becomes saddled until end of turn.
// Saddle only as a sorcery.
registerKeyword('Saddle', {
  abilities(_g, _o, arg) {
    const n = parseInt(arg, 10) || 1;
    const a = parseInlineScript(`AB$ AlterAttribute | Cost$ tapPower<${n}/Creature.Other/creatures> | Defined$ Self | Attributes$ Saddled | SorcerySpeed$ True | SpellDescription$ Saddle ${n}`, 'AB');
    return a ? [a] : [];
  },
});

// Assimilate (Doctor Who / Borg): put it onto the battlefield under your control with a +1/+1 counter; it's a Borg artifact
// creature and loses all other creature types.
registerEffect('Assimilate', {
  handledParams: ['Defined', 'ValidTgts', 'TgtZone', 'TargetMin', 'TargetMax', 'TargetsForEachPlayer', 'ValidTgtsDesc', 'RememberTargets'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    for (const o of subjects(ctx, ab, 'Targeted').objects) {
      const cur = g.obj(o.id);
      if (!cur || cur.zone === 'stack') continue;
      let moved: GameObject | null = cur;
      if (cur.zone === 'battlefield') {
        // a creature already on the table (The Best of Both Worlds): take control of it and give it the counter
        const prevControl = { [cur.id]: cur.controller };
        cur.controller = ctx.controller; cur.ctrlTs = g.ts();
        addEffect(g, { controller: ctx.controller, source: ctx.source?.id, duration: 'forever', objs: [cur.id], mods: { control: ctx.controller, prevControl } });
        cur.counters['P1P1'] = (cur.counters['P1P1'] ?? 0) + 1;
      } else moved = yield* moveObject(g, cur.id, 'battlefield', { controller: ctx.controller, counters: { P1P1: 1 } });
      if (!moved) continue;
      // "exile the Borg assimilated with this Saga" reads it back in a later chapter
      if (ab.params.RememberTargets === 'True' && ctx.source && !ctx.source.remembered.includes(moved.id)) ctx.source.remembered.push(moved.id);
      addEffect(g, { controller: ctx.controller, source: ctx.source?.id, duration: 'forever', objs: [moved.id], mods: { removeCreatureTypes: true, addTypes: ['artifact', 'creature'], addSubtypes: ['Borg'] } });
      g.log(`${g.pn(ctx.controller)} assimilates ${g.r(moved)}.`);
    }
  },
});
