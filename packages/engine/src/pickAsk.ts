import type { ScriptAbility, TargetRef } from '@commandery/shared';
import type { Ctx } from './registry.js';
import { svarAbility } from './abilities.js';
import { chars } from './characteristics.js';

export type PickKind = 'creatureType' | 'landType' | 'cardType' | 'planeswalkerType' | 'otherType' | 'color' | 'player' | 'tapUntap';
export interface PickAsk {
  pick: PickKind;
  logic: string;
  text: string;
  next: string;
  targets: TargetRef[];
}

export function pickAsk(ctx: Ctx, ab: ScriptAbility, pick: PickKind): PickAsk {
  const src = ctx.source ?? ctx.sourceLki?.obj;
  const said = ab.params.SpellDescription ?? '';
  const text = said && !/^As /.test(said) ? said : (src && chars(ctx.g, src).text) || said;
  const host = src?.attachedTo;
  const targets: TargetRef[] = ctx.targets.length || !host ? [...ctx.targets] : [{ kind: ctx.g.s.objects[host] ? 'object' : 'player', id: host } as TargetRef];
  return { pick, logic: (ab.params.AILogic ?? '').trim(), text, next: svarAbility(ctx.svars, ab.params.SubAbility)?.api ?? '', targets };
}
export const isPickAsk = (x: unknown): x is PickAsk => !!x && typeof x === 'object' && 'pick' in x && 'logic' in x;
