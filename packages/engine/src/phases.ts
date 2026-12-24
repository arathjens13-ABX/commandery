// The one reading of a script's step names: "End of Turn", "Main1,Main2", "BeginCombat->EndCombat".
const ORDER = ['untap', 'upkeep', 'draw', 'main1', 'begincombat', 'declareattackers', 'declareblockers', 'firststrikedamage', 'combatdamage', 'endcombat', 'main2', 'end', 'cleanup'];
const ALIAS: Record<string, string[]> = { endofturn: ['end'], beginningofcombat: ['begincombat'], main: ['main1', 'main2'], combat: ['begincombat'] };

const names = (s: string): string[] => { const n = s.toLowerCase().replace(/[^a-z0-9]/g, ''); return ALIAS[n] ?? [n]; };

/** Is `step` one of the steps (or inside one of the "A->B" ranges) the spec lists? No spec means any step. */
export function stepMatches(spec: string | undefined, step: string): boolean {
  if (!spec) return true;
  const at = ORDER.indexOf(step.toLowerCase());
  return spec.split(',').some((part) => {
    const [a, b] = part.split('->');
    if (!b?.trim()) return names(a).includes(step.toLowerCase());
    const from = ORDER.indexOf(names(a)[0]), to = ORDER.indexOf(names(b).at(-1)!);
    return from >= 0 && to >= 0 && at >= from && at <= to;
  });
}
