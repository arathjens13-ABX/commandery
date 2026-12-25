import { evalNum } from '../values.js';
import { removeEffects } from '../effectsUtil.js';
// SetState: Transform (CR 701.28), TurnFaceUp / TurnFaceDown (CR 701.40 / 702.37e).
import { registerEffect } from '../registry.js';
import { queryStatic } from '../statics.js';
import { emit } from '../events.js';
import { EngineUnsupported } from '../resolve.js';
import { subjects, chooseCards, yesNo } from './util.js';
import { filterCtxFor, matchesFilter } from '../filters.js';
import { turnedFaceUp, transformedAs } from '../replacements/turnFaceUp.js';

registerEffect('SetState', {
  handledParams: ['Mode', 'NewState', 'RememberChanged', 'FaceDownSetType', 'FaceDownPower', 'FaceDownToughness', 'Choices', 'ChoiceTitle', 'Mandatory', 'Amount', 'MinAmount', 'ValidNewFace', 'RevealFirst', 'Optional'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const mode = ab.params.NewState === 'FaceDown' ? 'TurnFaceDown' : ab.params.Mode;
    if (mode !== 'Transform' && mode !== 'Flip' && mode !== 'TurnFaceUp' && mode !== 'TurnFaceDown') throw new EngineUnsupported(`SetState ${mode}`);
    let picked = ab.params.Choices ? [] : subjects(ctx, ab, 'Self').objects;
    // "you may turn a creature you control face up", "choose an Incubator token you control": picked as it resolves
    if (ab.params.Choices) {
      const fc = filterCtxFor(g, ctx.controller, ctx.source, ctx.svars); fc.event = ctx.event;
      const cands = g.inZone('battlefield').filter((o) => matchesFilter(fc, ab.params.Choices!, o));
      // "transform any number of Human Werewolves you control" (Tovolar): MinAmount$ 0, Amount$ how many there are
      const most = ab.params.Amount !== undefined ? evalNum(ctx, ab.params.Amount) : 1;
      const least = ab.params.MinAmount !== undefined ? evalNum(ctx, ab.params.MinAmount) : ab.params.Mandatory === 'True' ? 1 : 0;
      if (cands.length) picked = yield* chooseCards(ctx, ctx.controller, cands, least, most, ab.params.ChoiceTitle ?? 'Choose a permanent');
    }
    for (const o0 of picked) {
      const o = g.obj(o0.id);
      // a card exiled face down is turned face up where it is (The Creation of Avacyn, Grimoire Thief)
      if (o && o.zone === 'exile' && mode === 'TurnFaceUp' && o.faceDown) {
        o.faceDown = false;
        g.touch();
        g.log(`${g.r(o)} is turned face up.`);
        continue;
      }
      if (!o || o.zone !== 'battlefield') continue;
      if (mode === 'Flip') {
        // Kamigawa flip cards (710): the other half is faceIndex 1, and they never flip back
        const def = g.def(o);
        if (!def || def.faces.length < 2 || o.faceIndex !== 0 || o.faceDown) continue;
        o.faceIndex = 1;
        g.touch();
        g.log(`${g.r(o)} flips.`);
        emit(g, { type: 'Transformed', card: o.id, player: o.controller });
      } else if (mode === 'Transform') {
        if (queryStatic(g, 'CantTransform', o)) continue;
        const def = g.def(o);
        // only true double-faced cards transform (modal DFCs and single-faced permanents do nothing); tokens/copies are left to manual
        if (o.token && !o.copyFace && o.token.face.types.subtypes.includes('Incubator')) {
          // Incubator tokens (Incubate, 701.53) transform into a 0/0 colorless Phyrexian artifact creature
          o.token = { script: 'phyrexian_incubated', face: { ...structuredClone(o.token.face), name: 'Phyrexian Token', types: { supertypes: [], cardTypes: ['Artifact', 'Creature'], subtypes: ['Phyrexian'] }, typeLine: 'Artifact Creature — Phyrexian', oracle: '', power: '0', toughness: '0', abilities: [] } };
          g.touch();
          g.log(`${g.r(o)} transforms into a Phyrexian artifact creature.`);
          emit(g, { type: 'Transformed', card: o.id, player: o.controller });
          continue;
        }
        // a copy of a card that isn't double-faced stays as it is (712.9); token copies of double-faced cards are not tracked as such
        if (o.token || o.copyFace) continue;
        // (a modal card can still carry its own "transform" ability: Jennifer Walters)
        const own = def?.layout === 'modal_dfc' && o.id === ctx.source?.id;
        if (!def || (def.layout !== 'transform' && !own) || def.faces.length < 2 || o.faceDown) continue;
        o.faceIndex = o.faceIndex === 0 ? 1 : 0;
        const f = g.face(o);
        if (f.loyalty !== undefined && o.counters['LOYALTY'] === undefined) o.counters['LOYALTY'] = parseInt(f.loyalty, 10) || 0;
        g.touch();
        g.log(`${g.r(o)} transforms.`);
        yield* transformedAs(g, o);
        emit(g, { type: 'Transformed', card: o.id, player: o.controller });
      } else if (mode === 'TurnFaceUp') {
        if (!o.faceDown) continue;
        // "Reveal target face-down permanent. If it's a creature card, you may turn it face up." (Hauntwoods Shrieker)
        const front = g.def(o)?.faces[0];
        if (ab.params.RevealFirst === 'True') g.log(`${g.pn(ctx.controller)} reveals the face-down card: ${front?.name ?? 'a token'}.`);
        if (ab.params.ValidNewFace && !front?.types.cardTypes.includes(ab.params.ValidNewFace)) continue;
        if (ab.params.Optional === 'True' && !(yield* yesNo(ctx, ctx.controller, `${ctx.sourceName}: turn ${front?.name ?? 'it'} face up?`))) continue;
        o.faceDown = false;
        g.touch();
        g.log(`${g.r(o)} is turned face up.`);
        yield* turnedFaceUp(g, o);
        emit(g, { type: 'TurnFaceUp', card: o.id, player: o.controller });
      } else {
        if (o.faceDown) continue;
        o.faceDown = true;
        removeEffects(g, (e) => !!e.ends?.faceDown && !!e.objs?.includes(o.id));
        // "Turn target creature face down. It's a 2/2 Cyberman artifact creature." (Cyber Conversion)
        const p = ab.params;
        if (p.FaceDownSetType || p.FaceDownPower || p.FaceDownToughness) {
          const sp = (o.special ??= {});
          if (p.FaceDownSetType) sp.fdTypes = p.FaceDownSetType;
          if (p.FaceDownPower) sp.fdPower = parseInt(p.FaceDownPower, 10) || 0;
          if (p.FaceDownToughness) sp.fdToughness = parseInt(p.FaceDownToughness, 10) || 0;
        }
        g.touch();
        g.log(`A permanent is turned face down.`);
        emit(g, { type: 'TurnFaceDown', card: o.id, player: o.controller });
      }
      if (ab.params.RememberChanged === 'True') ctx.remembered.push(o.id);
    }
  },
});
