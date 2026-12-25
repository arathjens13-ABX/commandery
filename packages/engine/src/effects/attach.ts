import { attachedAs } from '../replacements/turnFaceUp.js';
import type { ObjectId } from '@commandery/shared';
import { registerEffect } from '../registry.js';
import { attachTo, unattached, moveObject } from '../ops.js';
import { resolveDefined } from '../defined.js';
import { auraLegal } from '../sba.js';
import { queryStatic } from '../statics.js';
import { chars } from '../characteristics.js';
import { EngineUnsupported } from '../resolve.js';
import type { GameObject } from '../state.js';
import { chooseCards, chooserOf } from './util.js';
import { filterCtxFor, matchesFilter } from '../filters.js';

// Forge semantics: `Object$` is the attachment (default Self), `Defined$` is the host it goes onto; with neither
// `Defined$` nor `Object$`, the targeted object is the host ("Self | Targeted | Equipment" = attach the targeted
// Equipment to Self; " | | Creature.YouCtrl" = attach Self to the targeted creature).
registerEffect('Attach', {
  handledParams: ['Defined', 'ValidTgts', 'Object', 'AILogic', 'Equip', 'Choices', 'ChoiceTitle', 'Optional', 'RememberAttached', 'Move', 'PlayerChoices', 'Chooser'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const p = ab.params;
    const targeted = ctx.targets.map((t) => (t.kind === 'object' ? g.obj(t.id) : undefined)).filter((o): o is GameObject => !!o);
    let attachments: GameObject[];
    let hosts: GameObject[];
    // "attach it to a player" (curses): the host is a player, held in attachedTo like a cast curse
    if (p.PlayerChoices) {
      const me = ctx.controller;
      const players = g.alivePlayers().map((x) => x.id).filter((id) => p.PlayerChoices!.includes('Opponent') ? g.opponents(me).includes(id) : true);
      const att = (p.Object !== undefined ? resolveDefined(ctx, p.Object).objects : resolveDefined(ctx, 'Self').objects).map((x) => g.obj(x.id)).filter((x): x is GameObject => !!x && x.zone === 'battlefield');
      if (!att.length || !players.length) return;
      const resp = yield { kind: 'chooseOption', purpose: 'other', player: me, sourceId: ctx.source?.id, prompt: p.ChoiceTitle ?? `${ctx.sourceName}: choose a player to attach to`, options: players.map((id) => ({ id, label: g.pn(id) })), min: 1, max: 1, cancellable: false };
      const to = resp.kind === 'options' && players.includes(resp.ids[0] as never) ? resp.ids[0] : players.find((x) => x !== me) ?? players[0];
      for (const a of att) a.attachedTo = to as never;
      g.touch();
      g.log(`${g.r(att[0]!)} is attached to ${g.pn(to as never)}.`);
      return;
    }
    // Choices$: chosen as it resolves. With Object$ the choice is the host ("attach it to a creature you control");
    // otherwise the choice is the attachment and Defined$ the host ("attach an Equipment you control to it").
    if (p.Choices) {
      const fc = filterCtxFor(g, ctx.controller, ctx.source ?? ctx.sourceLki?.obj, ctx.svars); fc.event = ctx.event;
      fc.remembered = ctx.remembered; fc.imprinted ??= ctx.imprinted; fc.targets = ctx.targets; fc.event = ctx.event;
      const pool = g.inZone('battlefield').filter((o) => matchesFilter(fc, p.Choices!, o));
      const picked = yield* chooseCards(ctx, chooserOf(ctx, ab), pool, p.Optional === 'True' || !pool.length ? 0 : 1, Math.min(1, pool.length), p.ChoiceTitle ?? `${ctx.sourceName}: choose`);
      if (!picked.length) return;
      if (p.Object !== undefined) { attachments = resolveDefined(ctx, p.Object).objects; hosts = picked; }
      else { attachments = picked; hosts = resolveDefined(ctx, p.Defined ?? 'Self').objects; }
    } else if (p.Object !== undefined) {
      attachments = resolveDefined(ctx, p.Object).objects;
      if (p.Defined !== undefined) hosts = resolveDefined(ctx, p.Defined).objects;
      else hosts = targeted;
    } else if (p.Defined !== undefined) {
      // "Defined$ X" alone: Self is attached to X
      attachments = resolveDefined(ctx, 'Self').objects;
      const d = resolveDefined(ctx, p.Defined);
      // an Aura moving to another player (Maddening Hex), held in attachedTo like a cast curse
      if (d.objects.length === 0 && d.players.length > 0) {
        const to = d.players[0]!;
        for (const x of attachments) {
          const a = g.obj(x.id);
          if (!a || a.zone !== 'battlefield' || !chars(g, a).keywords.some((k) => /^Enchant\b.*Player|^Enchant:(Player|Opponent)/i.test(k))) continue;
          a.attachedTo = to as never;
          g.log(`${g.r(a)} is attached to ${g.pn(to)}.`);
        }
        g.touch();
        return;
      }
      hosts = d.objects;
    } else {
      attachments = resolveDefined(ctx, 'Self').objects;
      hosts = targeted;
    }
    const target = hosts[0] ? g.obj(hosts[0].id) : undefined;
    for (const att of attachments) {
      const a = g.obj(att.id);
      if (!a || !target || a.zone !== 'battlefield' || target.zone !== 'battlefield' || a.id === target.id) continue;
      const ac = chars(g, a);
      if (ac.subtypes.includes('Aura') && !auraLegal(g, a, target)) continue;
      if (ac.subtypes.includes('Equipment') && !chars(g, target).types.includes('creature')) continue;
      if (!ac.subtypes.includes('Aura') && queryStatic(g, 'CantAttach', a, { to: target })) continue;
      const moving = a.attachedTo !== target.id;
      attachTo(g, a, target);
      if (moving) yield* attachedAs(g, a);
      if (p.RememberAttached === 'True' && !ctx.remembered.includes(target.id)) ctx.remembered.push(target.id);
      g.log(`${g.r(a)} becomes attached to ${g.r(target)}.`);
    }
  },
});

// Aura swap (Arcanum Wings): this Aura goes back to hand and an Aura from the hand takes its place. If either can't
// move (none in hand fits what this one enchants), nothing happens.
registerEffect('AuraSwap', {
  handledParams: [],
  *resolve(ctx) {
    const g = ctx.g;
    const me = ctx.source && g.obj(ctx.source.id);
    const host = me?.attachedTo !== undefined ? g.s.objects[me.attachedTo] : undefined;
    if (!me || me.zone !== 'battlefield' || me.owner !== ctx.controller || !host) return;
    const fits = g.inZone('hand', ctx.controller).filter((o) => chars(g, o).subtypes.includes('Aura') && auraLegal(g, o, host));
    if (!fits.length) { g.log(`${ctx.sourceName}: no Aura in hand can take its place.`); return; }
    const resp = yield { kind: 'chooseCards', purpose: 'other', player: ctx.controller, prompt: `${ctx.sourceName}: exchange it with which Aura?`, sourceId: me.id, from: fits.map((o) => o.id), min: 1, max: 1, cancellable: false };
    const pick = (resp.kind === 'cards' ? fits.find((o) => o.id === resp.cards[0]) : undefined) ?? fits[0];
    const hostId = host.id;
    yield* moveObject(g, me.id, 'hand');
    const moved = yield* moveObject(g, pick.id, 'battlefield', { attachTo: hostId });
    if (moved) g.log(`${g.r(moved.id)} takes the place of ${ctx.sourceName}.`);
  },
});

// "Unattach target Equipment" / "unattach all Equipment attached to it" (Akiri, Carry Away)
registerEffect('Unattach', {
  handledParams: ['Defined', 'Object', 'ValidTgts'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const objs = ab.params.Defined !== undefined ? resolveDefined(ctx, ab.params.Defined).objects : ab.params.Object !== undefined ? resolveDefined(ctx, ab.params.Object).objects : ctx.targets.map((t) => (t.kind === 'object' ? g.obj(t.id) : undefined)).filter((o): o is GameObject => !!o);
    for (const o of objs) {
      if (o.attachedTo === undefined) continue;
      unattached(g, o, o.attachedTo as ObjectId);
      o.attachedTo = undefined;
      g.log(`${g.r(o)} becomes unattached.`);
    }
    g.touch();
  },
});
