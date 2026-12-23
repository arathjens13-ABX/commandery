import { evalNum } from '../values.js';
import { emit } from '../events.js';
import { enterAttacking } from '../combat.js';
import type { TargetRef } from '@commandery/shared';
import { registerEffect } from '../registry.js';
import { createToken, attachTo } from '../ops.js';
import { resolveDefined } from '../defined.js';
import { num } from './util.js';
import { applyReplacements } from '../replace.js';
import { EngineUnsupported } from '../resolve.js';
import { addEffect } from '../effectsUtil.js';
import { tokenLabel } from '../sanitize.js';
import type { DelayedTrigger } from '../state.js';

/** Token kinds and counts `owner` actually creates when an effect would create `amount` `script` tokens (doublers, Chatterfang,
 *  Academy Manufactor ...). */
export function* tokenPlan(g: import('../core.js').G, owner: import('@commandery/shared').PlayerId, script: string, amount: number): import('../util.js').Gen<{ sc: string; n: number; ctrl?: import('@commandery/shared').PlayerId }[]> {
  const td0 = g.db.tokens.get(script);
  if (!td0) throw new EngineUnsupported(`unknown token ${script}`);
  const rep = yield* applyReplacements(g, { type: 'CreateToken', player: owner, amount, extra: { face: td0.face, script } });
  const k = rep.prevented ? 0 : rep.ev.amount ?? amount;
  const ctrl = rep.ev.extra?.newController as import('@commandery/shared').PlayerId | undefined;
  const plan: { sc: string; n: number; ctrl?: import('@commandery/shared').PlayerId }[] = [];
  for (const sc of (rep.ev.extra?.replaceScripts as string[] | undefined) ?? [script]) plan.push({ sc, n: k, ctrl });
  for (const a of (rep.ev.extra?.addScripts as { script: string; n: number }[] | undefined) ?? []) plan.push({ sc: a.script, n: a.n, ctrl });
  return plan;
}

registerEffect('Token', {
  handledParams: ['TokenScript', 'TokenAmount', 'TokenOwner', 'TokenTapped', 'TokenAttacking', 'RememberTokens', 'AtEOT', 'LegacyImage', 'PumpKeywords', 'PumpDuration', 'TokenPower', 'TokenToughness', 'ValidTgts', 'Defined', 'AttachedTo', 'TgtPrompt', 'TokenBlocking'],
  aiKind: 'token',
  *resolve(ctx, ab) {
    const g = ctx.g;
    const p = ab.params;
    const scripts = (p.TokenScript ?? '').split(',').map((x) => x.trim()).filter(Boolean);
    if (!scripts.length) throw new EngineUnsupported('Token without TokenScript');
    const owners = p.TokenOwner ? resolveDefined(ctx, p.TokenOwner).players : [ctx.controller];
    let amount = num(ctx, ab, 'TokenAmount', 1);
    // a TokenOwner that names no one ("each opponent attacking that player" when none is) makes no tokens
    for (const owner of owners) {
      if (g.player(owner).status !== 'playing') continue; // a player who has left gets nothing
      // one replacement pass per token kind (Chatterfang adds Squirrels, Academy Manufactor swaps Clues for one of each ...)
      const plan: { sc: string; n: number; ctrl?: import('@commandery/shared').PlayerId }[] = [];
      for (const sc0 of scripts) plan.push(...(yield* tokenPlan(g, owner, sc0, amount)));
      const n = plan.reduce((a, x) => a + x.n, 0);
      for (const { sc, n: cnt, ctrl } of plan) {
        for (let i = 0; i < cnt; i++) {
          const td = g.db.tokens.get(sc);
          if (!td) throw new EngineUnsupported(`unknown token ${sc}`);
          // "create X X/X Hydra tokens": TokenPower$ / TokenToughness$ set the token's printed P/T
          let face = td.face;
          if (p.TokenPower !== undefined || p.TokenToughness !== undefined) {
            face = { ...face };
            if (p.TokenPower !== undefined) face.power = String(evalNum(ctx, p.TokenPower));
            if (p.TokenToughness !== undefined) face.toughness = String(evalNum(ctx, p.TokenToughness));
          }
          const tok = yield* createToken(g, face, td.id, ctrl ?? owner, { tapped: p.TokenTapped === 'True' });
          if (!tok) continue;
          if (p.RememberTokens === 'True') ctx.remembered.push(tok.id);
          // "create a Monster Role token attached to target creature" (Roles, Aura tokens)
          if (p.AttachedTo) {
            const host = resolveDefined(ctx, p.AttachedTo).objects.map((x) => g.obj(x.id)).find((x) => x && x.zone === 'battlefield');
            if (host) attachTo(g, tok, host);
          }
          if (p.TokenAttacking && g.s.combat) {
            let prefer: TargetRef | undefined;
            if (p.TokenAttacking !== 'True') {
              const r = resolveDefined(ctx, p.TokenAttacking);
              if (r.players[0]) prefer = { kind: 'player', id: r.players[0] };
              else if (r.objects[0]) prefer = { kind: 'object', id: r.objects[0].id };
            }
            yield* enterAttacking(g, tok, { prefer, like: ctx.source?.id });
          }
          // "create a ... token that's blocking that creature" (Brimaz): it blocks the attacker (no block triggers, 509.1h)
          if (p.TokenBlocking && g.s.combat) {
            for (const a of resolveDefined(ctx, p.TokenBlocking).objects) {
              const at = g.s.combat.attackers.find((x) => x.id === a.id);
              if (!at) continue;
              at.blockedBy.push(tok.id); at.blocked = true;
              (g.s.combat.blocks[tok.id] ??= []).push(at.id);
            }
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
      const made = [...new Set(plan.filter((x) => x.n > 0).map((x) => x.sc))];
      if (n) {
        // "Whenever you create one or more tokens" (TokenCreatedOnce): once per batch, with the tokens made
        const ids = g.s.battlefield.slice(-n).filter((id) => g.s.objects[id]?.isToken);
        const key = `tokcreated:${owner}`;
        const first = !(g.s.turnInfo.tally ?? {})[key];
        (g.s.turnInfo.tally ??= {})[key] = 1;
        emit(g, { type: 'TokenCreatedOnce', player: owner, attackers: ids, extra: { firstThisTurn: first } });
      }
      if (n) g.log(`${g.pn(owner)} creates ${n} ${made.map((s) => tokenLabel(g.db.tokens.get(s)?.face.name ?? s)).join(', ')}${n > 1 ? 's' : ''}.`);
    }
  },
});
