// CopyPermanent: create token copies of permanents (CR 707, 111.10). Copiable values = the copied object's current face.
import { counterKey } from '../values.js';
import type { CardFace } from '@commandery/shared';
import { registerEffect } from '../registry.js';
import { createToken, attachTo, chooseAuraHost } from '../ops.js';
import { EngineUnsupported } from '../resolve.js';
import { objOrLki, resolveDefined } from '../defined.js';
import { addEffect } from '../effectsUtil.js';
import { CARD_TYPES, COLOR_NAME, parseInlineScript } from '../characteristics.js';
import { applyReplacements } from '../replace.js';
import { isCreatureType } from '../creatureTypes.js';
import { subjects, num, chooseCards, chooserOf } from './util.js';
import { filterCtxOf, matchesFilter } from '../filters.js';
import type { GameObject } from '../state.js';

import { atNextEndStep } from './combatMisc.js';
registerEffect('CopyPermanent', {
  handledParams: ['AtEOTCondition', 'AtEOTDesc', 'NewName', 'NumCopies', 'AtEOT', 'AtEOTTrig', 'NonLegendary', 'Controller', 'RememberTokens', 'TokenTapped', 'TokenAttacking', 'AddTypes', 'AddKeywords', 'SetPower', 'SetToughness', 'PumpKeywords', 'Populate', 'Choices', 'ChoiceTitle', 'SetColor', 'AddColors', 'SetManaCost', 'SetCreatureTypes', 'PumpDuration', 'RemoveCardTypes', 'RemoveSubTypes', 'AddSVars', 'AddTriggers', 'AddAbilities', 'AddStaticAbilities', 'TokenRemembered', 'SetLoyalty', 'DefinedName', 'AttachedTo', 'WithCountersType', 'WithCountersAmount', 'TokenBlocking', 'Chooser', 'ImprintTokens'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const p = ab.params;
    // "copies of the exiled card" (Osgir): the cost-exiled card, as it was when exiled
    let srcs = /^(Exiled|Sacrificed|Discarded)/.test(p.Defined ?? '') || /LKI/.test(p.Defined ?? '') ? resolveDefined(ctx, p.Defined!).objects : subjects(ctx, ab, 'Self').objects;
    // Embalm / eternalize / encore: the card was exiled to pay the cost, so "Self" is the card as it last existed
    if (!srcs.length && p.ValidTgts === undefined && (p.Defined ?? 'Self') === 'Self' && ctx.sourceLki?.obj) srcs = [ctx.sourceLki.obj];
    // "target opponent creates a token that's a copy of it" (Wedding Ring): the target is who gets it, Defined$ is what is copied
    if (p.ValidTgts !== undefined && p.Defined && ctx.targets.length && ctx.targets.every((t) => t.kind === 'player')) {
      srcs = resolveDefined(ctx, p.Defined).objects;
      if (!srcs.length && p.Defined === 'Self') srcs = [ctx.source ?? ctx.sourceLki?.obj].filter((o): o is GameObject => !!o);
    }
    // the copied permanent already left (Fractured Identity exiles it first): copy it as it last existed
    if (!srcs.length && p.Defined === 'Targeted') srcs = ctx.targets.filter((t) => t.kind === 'object').map((t) => objOrLki(ctx, t.id)).filter((o): o is NonNullable<typeof o> => !!o);
    // "a token that's a copy of Gingerbrute" (DefinedName$): a card by name, or the name of the chosen / remembered card
    let named: GameObject | undefined;
    if (p.DefinedName) {
      if (/^(ChosenCard|Remembered|Imprinted|DelayTriggerRemembered|ChosenMap)$/.test(p.DefinedName)) {
        if (p.DefinedName === 'ChosenMap') throw new EngineUnsupported('CopyPermanent variant');
        srcs = resolveDefined(ctx, p.DefinedName).objects;
      } else {
        const def = g.db.byName.get(p.DefinedName.trim().toLowerCase());
        if (!def) throw new EngineUnsupported(`CopyPermanent of unknown card ${p.DefinedName}`);
        named = { id: `named:${def.id}`, cardId: def.id, faceIndex: 0, copyFace: def.faces[0] } as unknown as GameObject;
        srcs = [named];
      }
    }
    // Populate (701.36): copy a creature token you control. Choices$: copy one of the matching permanents (or of the Defined cards).
    const choice = p.Populate === 'True' ? 'Creature.token+YouCtrl' : p.Choices;
    if (choice) {
      const fc = filterCtxOf(ctx);
      const pool = (p.Defined ? srcs : g.inZone('battlefield')).filter((o) => matchesFilter(fc, choice, o));
      if (!pool.length) return;
      srcs = pool.length === 1 ? pool : yield* chooseCards(ctx, chooserOf(ctx, ab), pool, 1, 1, p.ChoiceTitle ?? `${ctx.sourceName}: choose a permanent to copy`);
    }
    const setColors = p.SetColor ? p.SetColor.split(',').map((c) => COLOR_NAME[c.trim().toLowerCase()]).filter(Boolean) : undefined;
    const owners = p.Controller ? [...new Set(resolveDefined(ctx, p.Controller).players)] : [ctx.controller];
    const copies = num(ctx, ab, 'NumCopies', 1);
    for (const s of srcs) {
      // Embalm / eternalize: the card was exiled to pay the cost, so copy it as it last existed
      const o = named ?? g.obj(s.id) ?? g.s.lki[s.id]?.obj ?? (s.id === ctx.source?.id ? ctx.source : undefined) ?? (/^(Exiled|Sacrificed|Discarded)$/.test(p.Defined ?? '') || p.DefinedName ? s : undefined);
      if (!o) continue;
      for (const owner of owners) {
        const rep = yield* applyReplacements(g, { type: 'CreateToken', player: owner, amount: copies, extra: { face: g.copiableFace(o) } });
        const n = rep.prevented ? 0 : rep.ev.amount ?? copies;
        for (let i = 0; i < n; i++) {
          // Esix and the like: a copy of the chosen creature instead, without this effect's exceptions
          const instead = rep.ev.extra?.copyOf ? g.obj(rep.ev.extra.copyOf as string) : undefined;
          const face: CardFace = structuredClone(g.copiableFace(instead ?? o));
          if (!instead) {
            // "except its name is Mishra's Warform"
            if (p.NewName) face.name = p.NewName;
            if (p.NonLegendary === 'True') face.types.supertypes = face.types.supertypes.filter((t) => t !== 'Legendary');
            // "except it's an Eldrazi and loses its other card types" (Benthic Anomaly), "it's a Food Golem artifact creature" (Brenard)
            if (p.RemoveCardTypes === 'True') face.types.cardTypes = [];
            if (p.RemoveSubTypes === 'True') face.types.subtypes = [];
            if (p.AddTypes) for (const t of p.AddTypes.split(/\s*[,&]\s*/).map((x) => x.trim()).filter(Boolean)) {
              if (CARD_TYPES.has(t.toLowerCase())) { if (!face.types.cardTypes.some((c) => c.toLowerCase() === t.toLowerCase())) face.types.cardTypes.push(t); }
              else if (!face.types.subtypes.includes(t)) face.types.subtypes.push(t);
            }
            // "except it has 'When this creature leaves the battlefield, ...'" (Hofri, Brenard): abilities named by SVar
            for (const [key, kind] of [['AddTriggers', 'T'], ['AddAbilities', 'AB'], ['AddStaticAbilities', 'S']] as const) {
              for (const nm of (p[key] ?? '').split(/\s*[,&]\s*/).filter(Boolean)) {
                const line = ctx.svars[nm];
                const parsed = line ? parseInlineScript(line, kind) : null;
                if (!parsed) throw new EngineUnsupported(`CopyPermanent ${key} ${nm}`);
                (kind === 'T' ? face.triggers : kind === 'AB' ? face.abilities : face.statics).push(parsed);
              }
            }
            if (p.AddTriggers || p.AddAbilities || p.AddStaticAbilities || p.AddSVars) for (const [k, v] of Object.entries(ctx.svars)) if (face.svars[k] === undefined) face.svars[k] = v;
            if (p.AddKeywords) face.keywords.push(...p.AddKeywords.split(/\s*&\s*/).map((x) => x.trim()));
            if (p.SetManaCost !== undefined) face.manaCost = p.SetManaCost === 'no cost' ? '' : p.SetManaCost;
            if (setColors) face.colors = setColors as CardFace['colors'];
            // "it's black in addition to its other colors" (Ratadrabik)
            for (const col of (p.AddColors ?? '').split(/\s*[,&]\s*/).map((c) => COLOR_NAME[c.trim().toLowerCase()]).filter(Boolean)) if (!face.colors.includes(col as never)) face.colors = [...face.colors, col] as CardFace['colors'];
            // "except it's a 4/4 black Zombie" (God-Pharaoh's Gift, Hour of Eternity): the creature types are replaced
            if (p.SetCreatureTypes) face.types.subtypes = [...face.types.subtypes.filter((t) => !isCreatureType(t.toLowerCase())), ...p.SetCreatureTypes.split(/[\s,&]+/).filter(Boolean)];
            if (p.SetPower !== undefined) face.power = String(num(ctx, ab, 'SetPower', 0));
            // "except it has loyalty 1" (Jace, Mirror Mage)
            if (p.SetLoyalty !== undefined) face.loyalty = String(num(ctx, ab, 'SetLoyalty', 0));
            if (p.SetToughness !== undefined) face.toughness = String(num(ctx, ab, 'SetToughness', 0));
          }
          const tok = yield* createToken(g, face, 'copy', owner, { tapped: p.TokenTapped === 'True', like: instead ?? o });
          if (!tok) continue;
          // "except it enters with an additional +1/+1 counter" (Littjara Mirrorlake)
          if (p.WithCountersType) { const k = counterKey(p.WithCountersType); tok.counters[k] = (tok.counters[k] ?? 0) + (p.WithCountersAmount ? num(ctx, ab, 'WithCountersAmount', 1) : 1); g.touch(); }
          // "a token copy of each of those creatures blocking it" (Mirror Match)
          if (p.TokenBlocking && g.s.combat) for (const a of resolveDefined(ctx, p.TokenBlocking).objects) {
            const at = g.s.combat.attackers.find((x) => x.id === a.id);
            if (!at || a.id !== s.id) continue;
            at.blockedBy.push(tok.id); at.blocked = true;
            (g.s.combat.blocks[tok.id] ??= []).push(at.id);
          }
          if (p.RememberTokens === 'True') ctx.remembered.push(tok.id);
          if (p.ImprintTokens === 'True') { ctx.imprinted.push(tok.id); if (ctx.source && ctx.imprinted !== ctx.source.imprinted) ctx.source.imprinted.push(tok.id); }
          // "for each Aura and Equipment attached to it, create a token copy attached to that creature" (Arna Kennerüd, Stangg)
          if (p.AttachedTo) {
            const host = resolveDefined(ctx, p.AttachedTo).objects.map((x) => g.obj(x.id)).find((x) => x && x.zone === 'battlefield');
            if (host) attachTo(g, tok, host);
          } else {
            const host = yield* chooseAuraHost(g, tok, owner);
            if (host) { tok.attachedTo = host; g.touch(); }
          }
          if (p.TokenRemembered) tok.remembered.push(...resolveDefined(ctx, p.TokenRemembered).objects.map((x) => x.id));
          if (p.TokenAttacking === 'True') {
            // the source need not be attacking itself (Shaun): the token then attacks where the copied creature does
            const mine = g.s.combat?.attackers ?? [];
            const base = mine.find((a) => a.id === ctx.source?.id) ?? mine.find((a) => a.id === o.id) ?? mine.find((a) => g.obj(a.id)?.controller === ctx.controller);
            if (!g.s.combat || !base) throw new EngineUnsupported('TokenAttacking without an attacking source');
            g.s.combat.attackers.push({ id: tok.id, target: base.target, defender: base.defender, blockedBy: [], blocked: false });
          }
          if (p.PumpKeywords) addEffect(g, { controller: ctx.controller, source: ctx.source?.id, duration: p.PumpDuration === 'Permanent' ? 'forever' : 'eot', objs: [tok.id], mods: { addKeywords: p.PumpKeywords.split(/\s*&\s*/) } });
          if (p.AtEOT || p.AtEOTTrig) {
            atNextEndStep(ctx, [tok.id], (p.AtEOT ?? p.AtEOTTrig)!, p.AtEOTCondition);
          }
          g.log(`${g.pn(owner)} creates a token copy of ${named ? face.name : g.r(o)}.`);
        }
      }
    }
    void COLOR_NAME;
  },
});
