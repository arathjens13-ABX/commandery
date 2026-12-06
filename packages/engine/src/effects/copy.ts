// CopyPermanent: create token copies of permanents (CR 707, 111.10). Copiable values = the copied object's current face.
import type { CardFace, ScriptAbility } from '@commandery/shared';
import { registerEffect } from '../registry.js';
import { createToken } from '../ops.js';
import { EngineUnsupported } from '../resolve.js';
import { resolveDefined } from '../defined.js';
import { addEffect } from '../effectsUtil.js';
import { CARD_TYPES, COLOR_NAME } from '../characteristics.js';
import { applyReplacements } from '../replace.js';
import { subjects, num } from './util.js';
import type { DelayedTrigger } from '../state.js';

registerEffect('CopyPermanent', {
  handledParams: ['NumCopies', 'AtEOT', 'NonLegendary', 'Controller', 'RememberTokens', 'TokenTapped', 'TokenAttacking', 'AddTypes', 'AddKeywords', 'SetPower', 'SetToughness', 'PumpKeywords'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const p = ab.params;
    if (p.Populate || p.Choices || p.DefinedName || p.SetColor || p.AddAbilities || p.AddTriggers) throw new EngineUnsupported('CopyPermanent variant');
    const srcs = subjects(ctx, ab, 'Self').objects;
    const owners = p.Controller ? [...new Set(resolveDefined(ctx, p.Controller).players)] : [ctx.controller];
    const copies = num(ctx, ab, 'NumCopies', 1);
    for (const s of srcs) {
      const o = g.obj(s.id) ?? g.s.lki[s.id]?.obj;
      if (!o) continue;
      for (const owner of owners) {
        const rep = yield* applyReplacements(g, { type: 'CreateToken', player: owner, amount: copies });
        const n = rep.prevented ? 0 : rep.ev.amount ?? copies;
        for (let i = 0; i < n; i++) {
          const face: CardFace = structuredClone(g.face(o));
          if (p.NonLegendary === 'True') face.types.supertypes = face.types.supertypes.filter((t) => t !== 'Legendary');
          if (p.AddTypes) for (const t of p.AddTypes.split(',').map((x) => x.trim())) {
            if (CARD_TYPES.has(t.toLowerCase())) { if (!face.types.cardTypes.some((c) => c.toLowerCase() === t.toLowerCase())) face.types.cardTypes.push(t); }
            else if (!face.types.subtypes.includes(t)) face.types.subtypes.push(t);
          }
          if (p.AddKeywords) face.keywords.push(...p.AddKeywords.split(/\s*&\s*/).map((x) => x.trim()));
          if (p.SetPower !== undefined) face.power = String(num(ctx, ab, 'SetPower', 0));
          if (p.SetToughness !== undefined) face.toughness = String(num(ctx, ab, 'SetToughness', 0));
          const tok = yield* createToken(g, face, 'copy', owner, { tapped: p.TokenTapped === 'True' });
          if (!tok) continue;
          if (p.RememberTokens === 'True') ctx.remembered.push(tok.id);
          if (p.TokenAttacking === 'True') {
            const base = g.s.combat?.attackers.find((a) => a.id === ctx.source?.id);
            if (!g.s.combat || !base) throw new EngineUnsupported('TokenAttacking without an attacking source');
            g.s.combat.attackers.push({ id: tok.id, target: base.target, defender: base.defender, blockedBy: [], blocked: false });
          }
          if (p.PumpKeywords) addEffect(g, { controller: ctx.controller, source: ctx.source?.id, duration: 'eot', objs: [tok.id], mods: { addKeywords: p.PumpKeywords.split(/\s*&\s*/) } });
          if (p.AtEOT) {
            if (!['Sacrifice', 'Exile'].includes(p.AtEOT)) throw new EngineUnsupported(`CopyPermanent AtEOT ${p.AtEOT}`);
            const exec: ScriptAbility = { kind: 'DB', api: p.AtEOT === 'Exile' ? 'ChangeZone' : 'Sacrifice', params: (p.AtEOT === 'Exile' ? { Defined: 'DelayTriggerRememberedLKI', Origin: 'Battlefield', Destination: 'Exile' } : { SacValid: 'DelayTriggerRememberedLKI', Defined: 'You' }) as Record<string, string>, raw: '' };
            const dt: DelayedTrigger = { id: ++g.s.nextMisc, controller: ctx.controller, source: ctx.source?.id, sourceName: ctx.sourceName, mode: 'Phase', params: { Phase: 'End of Turn' }, execute: exec, svars: {}, remembered: [tok.id], oneShot: true, turn: g.s.turn };
            g.s.delayed.push(dt);
          }
          g.log(`${g.pn(owner)} creates a token copy of ${g.r(o)}.`);
        }
      }
    }
    void COLOR_NAME;
  },
});
