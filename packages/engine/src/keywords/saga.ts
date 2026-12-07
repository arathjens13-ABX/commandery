// Sagas (CR 714): K:Chapter:<final>:<SVar for I>,<SVar for II>,... Each chapter is a triggered ability that fires when the
// number of lore counters on the Saga reaches (or passes) that chapter number. The Saga enters with a lore counter and gets
// another at the beginning of its controller's precombat main phase (turn-based action in turn.ts). The sacrifice is the
// state-based action in sba.ts (704.5s).
import type { ScriptAbility } from '@commandery/shared';
import { registerKeyword } from '../registry.js';
import { parseInlineScript } from '../characteristics.js';

const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];

registerKeyword('Chapter', {
  triggers(_g, _o, arg) {
    const [, list] = arg.split(':');
    if (!list) return [];
    const out: { trigger: ScriptAbility; svars: Record<string, string> }[] = [];
    const all = list.split(',').map((x) => x.trim());
    all.forEach((svar, i) => {
      if (!svar) return;
      const t = parseInlineScript(`Mode$ CounterAdded | ValidCard$ Card.Self | CounterType$ LORE | ChapterNum$ ${i + 1}${i === all.length - 1 ? ' | LastChapter$ True' : ''} | TriggerZones$ Battlefield | Execute$ ${svar} | TriggerDescription$ Chapter ${ROMAN[i + 1] ?? i + 1}`, 'T');
      if (t) out.push({ trigger: t, svars: {} });
    });
    return out;
  },
  replacements() {
    const repl = parseInlineScript('Event$ Moved | ValidCard$ Card.Self | Destination$ Battlefield | ReplaceWith$ KWSagaLore | ReplacementResult$ Updated | Description$ As this Saga enters, put a lore counter on it.', 'R');
    return repl ? [{ repl, svars: { KWSagaLore: 'DB$ PutCounter | ETB$ True | Defined$ Self | CounterType$ LORE | CounterNum$ 1' } }] : [];
  },
});
