import { evalNum } from '../values.js';
import { enterAttacking } from '../combat.js';
import type { TargetRef } from '@commandery/shared';
import { registerEffect } from '../registry.js';
import { createToken } from '../ops.js';
import { resolveDefined } from '../defined.js';
import { num } from './util.js';
import { applyReplacements } from '../replace.js';
import { EngineUnsupported } from '../resolve.js';
import { addEffect } from '../effectsUtil.js';
import { tokenLabel } from '../sanitize.js';
import type { DelayedTrigger } from '../state.js';

registerEffect('Token', {
  handledParams: ['TokenScript', 'TokenAmount', 'TokenOwner', 'TokenTapped', 'TokenAttacking', 'RememberTokens', 'AtEOT', 'LegacyImage', 'PumpKeywords', 'PumpDuration', 'TokenPower', 'TokenToughness', 'ValidTgts', 'Defined'],
  aiKind: 'token',
  *resolve(ctx, ab) {
    const g = ctx.g;
    const p = ab.params;
    const scripts = (p.TokenScript ?? '').split(',').map((x) => x.trim()).filter(Boolean);
    if (!scripts.length) throw new EngineUnsupported('Token without TokenScript');
    const owners = p.TokenOwner ? resolveDefined(ctx, p.TokenOwner).players : [ctx.controller];
    let amount = num(ctx, ab, 'TokenAmount', 1);
    for (const owner of owners.length ? owners : [ctx.controller]) {
      const rep = yield* applyReplacements(g, { type: 'CreateToken', player: owner, amount });
      const n = rep.prevented ? 0 : rep.ev.amount ?? amount;
      for (let i = 0; i < n; i++) {
        for (const sc of scripts) {
          const td = g.db.tokens.get(sc);
          if (!td) throw new EngineUnsupported(`unknown token ${sc}`);
          // "create X X/X Hydra tokens": TokenPower$ / TokenToughness$ set the token's printed P/T
          let face = td.face;
          if (p.TokenPower !== undefined || p.TokenToughness !== undefined) {
            face = { ...face };
            if (p.TokenPower !== undefined) face.power = String(evalNum(ctx, p.TokenPower));
            if (p.TokenToughness !== undefined) face.toughness = String(evalNum(ctx, p.TokenToughness));
          }
          const tok = yield* createToken(g, face, td.id, owner, { tapped: p.TokenTapped === 'True' });
          if (!tok) continue;
          if (p.RememberTokens === 'True') ctx.remembered.push(tok.id);
          if (p.TokenAttacking && g.s.combat) {
            let prefer: TargetRef | undefined;
            if (p.TokenAttacking !== 'True') {
              const r = resolveDefined(ctx, p.TokenAttacking);
              if (r.players[0]) prefer = { kind: 'player', id: r.players[0] };
              else if (r.objects[0]) prefer = { kind: 'object', id: r.objects[0].id };
            }
            yield* enterAttacking(g, tok, { prefer, like: ctx.source?.id });
          }
          if (p.PumpKeywords) addEffect(g, { controller: ctx.controller, duration: 'eot', objs: [tok.id], mods: { addKeywords: p.PumpKeywords.split(/\s*&\s*/) } });
          if (p.AtEOT) {
            const sacExec: import('@commandery/shared').ScriptAbility = { kind: 'DB', api: p.AtEOT === 'Exile' ? 'ChangeZone' : 'Sacrifice', params: (p.AtEOT === 'Exile' ? { Defined: 'DelayTriggerRememberedLKI', Origin: 'Battlefield', Destination: 'Exile' } : { SacValid: 'DelayTriggerRememberedLKI', Defined: 'You' }) as Record<string, string>, raw: '' };
            const dt: DelayedTrigger = {
              id: ++g.s.nextMisc, controller: ctx.controller, source: ctx.source?.id, sourceName: ctx.sourceName, mode: 'Phase', params: { Phase: 'End of Turn' }, execute: sacExec, svars: {},
              remembered: [tok.id], oneShot: true, turn: g.s.turn,
            };
            g.s.delayed.push(dt);
          }
        }
      }
      if (n) g.log(`${g.pn(owner)} creates ${n} ${scripts.map((s) => tokenLabel(g.db.tokens.get(s)?.face.name ?? s)).join(', ')}${n > 1 ? 's' : ''}.`);
    }
  },
});
