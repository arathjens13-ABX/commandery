import { evalNum, counterKey } from '../values.js';
import { emit } from '../events.js';
import { enterAttacking } from '../combat.js';
import type { TargetRef } from '@commandery/shared';
import { registerEffect } from '../registry.js';
import { arriving, createToken, attachTo } from '../ops.js';
import { resolveDefined } from '../defined.js';
import { num } from './util.js';
import { applyReplacements } from '../replace.js';
import { EngineUnsupported } from '../resolve.js';
import { addEffect } from '../effectsUtil.js';
import { tokenLabel } from '../sanitize.js';

/** Chatterfang, Squirrel General, Academy Manufactor */
export function* tokenPlan(g: import('../core.js').G, owner: import('@commandery/shared').PlayerId, script: string, amount: number): import('../util.js').Gen<{ sc: string; n: number; ctrl?: import('@commandery/shared').PlayerId; copy?: import('@commandery/shared').CardFace; added?: boolean; like?: import('../state.js').GameObject }[]> {
  const td0 = g.db.tokens.get(script);
  if (!td0) throw new EngineUnsupported(`unknown token ${script}`);
  const rep = yield* applyReplacements(g, { type: 'CreateToken', player: owner, amount, extra: { face: td0.face, script } });
  const k = rep.prevented ? 0 : rep.ev.amount ?? amount;
  const ctrl = rep.ev.extra?.newController as import('@commandery/shared').PlayerId | undefined;
  const plan: { sc: string; n: number; ctrl?: import('@commandery/shared').PlayerId; copy?: import('@commandery/shared').CardFace; added?: boolean; like?: import('../state.js').GameObject }[] = [];
  // Esix, Fractal Bloom
  const copyOf = rep.ev.extra?.copyOf ? g.obj(rep.ev.extra.copyOf as string) : undefined;
  if (copyOf) plan.push({ sc: script, n: k, ctrl, copy: g.face(copyOf), like: copyOf });
  else for (const sc of (rep.ev.extra?.replaceScripts as string[] | undefined) ?? [script]) plan.push({ sc, n: k, ctrl });
  for (const a of (rep.ev.extra?.addScripts as { script: string; n: number }[] | undefined) ?? []) plan.push({ sc: a.script, n: a.n, ctrl, added: true });
  return plan;
}

import { atNextEndStep } from './combatMisc.js';
registerEffect('Token', {
  handledParams: ['AtEOTCondition', 'AtEOTDesc', 'TokenScript', 'TokenAmount', 'TokenOwner', 'TokenTapped', 'TokenAttacking', 'RememberTokens', 'ImprintTokens', 'TokenRemembered', 'AtEOT', 'LegacyImage', 'PumpKeywords', 'PumpDuration', 'TokenPower', 'TokenToughness', 'ValidTgts', 'Defined', 'AttachedTo', 'TgtPrompt', 'TokenBlocking', 'LockTokenScript', 'TokenColors', 'TokenTypes', 'XMax', 'WithCountersType', 'WithCountersAmount', 'RememberOriginalTokens', 'RememberSource'],
  aiKind: 'token',
  *resolve(ctx, ab) {
    const g = ctx.g;
    const p = ab.params;
    const scripts = (p.TokenScript ?? '').split(',').map((x) => x.trim()).filter(Boolean);
    if (!scripts.length) throw new EngineUnsupported('Token without TokenScript');
    const owners = p.TokenOwner ? resolveDefined(ctx, p.TokenOwner).players : [ctx.controller];
    let amount = num(ctx, ab, 'TokenAmount', 1);
    for (const owner of owners) {
      if (g.player(owner).status !== 'playing') continue;
      // Academy Manufactor
      const plan: { sc: string; n: number; ctrl?: import('@commandery/shared').PlayerId; copy?: import('@commandery/shared').CardFace; added?: boolean; like?: import('../state.js').GameObject }[] = [];
      for (const sc0 of scripts) plan.push(...(yield* tokenPlan(g, owner, sc0, amount)));
      const n = plan.reduce((a, x) => a + x.n, 0);
      for (const { sc, n: cnt, ctrl, copy, added, like } of plan) {
        for (let i = 0; i < cnt; i++) {
          const td = copy ? { id: 'copy', face: structuredClone(copy) } : g.db.tokens.get(sc);
          if (!td) throw new EngineUnsupported(`unknown token ${sc}`);
          let face = td.face;
          if (!copy && (p.TokenPower !== undefined || p.TokenToughness !== undefined)) {
            face = { ...face };
            if (p.TokenPower !== undefined) face.power = String(evalNum(ctx, p.TokenPower));
            if (p.TokenToughness !== undefined) face.toughness = String(evalNum(ctx, p.TokenToughness));
          }
          // Riptide Replicator, Volrath's Laboratory
          if (!copy && p.TokenColors === 'ChosenColor' && ctx.source?.chosen.color) face = { ...face, colors: [ctx.source.chosen.color] };
          if (!copy && p.TokenTypes === 'ChosenType' && ctx.source?.chosen.type) {
            const type = ctx.source.chosen.type;
            face = { ...face, name: `${type} Token`, typeLine: `${face.typeLine} — ${type}`, types: { ...face.types, subtypes: [type] } };
          }
          const tok = yield* arriving(g, !!p.TokenAttacking && !!g.s.combat, () => createToken(g, face, td.id, ctrl ?? owner, { tapped: p.TokenTapped === 'True', like }), function* (x) {
            let prefer: TargetRef | undefined;
            if (p.TokenAttacking !== 'True') {
              const r = resolveDefined(ctx, p.TokenAttacking);
              if (r.players[0]) prefer = { kind: 'player', id: r.players[0] };
              else if (r.objects[0]) prefer = { kind: 'object', id: r.objects[0].id };
            }
            yield* enterAttacking(g, x, { prefer, like: ctx.source?.id });
          });
          if (!tok) continue;
          // Printlifter Ooze
          if (p.WithCountersType) { const k = counterKey(p.WithCountersType); const c = p.WithCountersAmount ? evalNum(ctx, p.WithCountersAmount) : 1; if (c > 0) { tok.counters[k] = (tok.counters[k] ?? 0) + c; g.touch(); } }
          // RememberOriginalTokens$: Chatterfang, Squirrel General
          if (p.RememberTokens === 'True' || (p.RememberOriginalTokens === 'True' && !added)) ctx.remembered.push(tok.id);
          if (p.ImprintTokens === 'True') ctx.imprinted.push(tok.id);
          // Timothar, Baron of Bats
          if (p.TokenRemembered) tok.remembered.push(...resolveDefined(ctx, p.TokenRemembered).objects.map((x) => x.id));
          // Gutter Grime
          if (p.RememberSource === 'True' && ctx.source) { tok.remembered.push(ctx.source.id); g.touch(); }
          if (p.AttachedTo) {
            const host = resolveDefined(ctx, p.AttachedTo).objects.map((x) => g.obj(x.id)).find((x) => x && x.zone === 'battlefield');
            if (host) attachTo(g, tok, host);
          }
          // CR 509.1h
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
            atNextEndStep(ctx, [tok.id], p.AtEOT, p.AtEOTCondition);
          }
        }
      }
      const made: Record<string, number> = {};
      for (const x of plan) if (x.n > 0) { const nm = tokenLabel(x.copy?.name ?? g.db.tokens.get(x.sc)?.face.name ?? x.sc); made[nm] = (made[nm] ?? 0) + x.n; }
      if (n) {
        const ids = g.s.battlefield.slice(-n).filter((id) => g.s.objects[id]?.isToken);
        const key = `tokcreated:${owner}`;
        const first = !(g.s.turnInfo.tally ?? {})[key];
        (g.s.turnInfo.tally ??= {})[key] = 1;
        emit(g, { type: 'TokenCreatedOnce', player: owner, attackers: ids, extra: { firstThisTurn: first } });
      }
      if (n) g.log(`${g.pn(owner)} creates ${Object.entries(made).map(([nm, k]) => `${k} ${nm}${k > 1 ? 's' : ''}`).join(', ')}.`);
    }
  },
});
