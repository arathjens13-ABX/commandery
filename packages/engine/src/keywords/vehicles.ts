// Crew N (CR 702.122): tap any number of untapped creatures you control with total power N or more: this Vehicle becomes an
// artifact creature until end of turn.
import type { ScriptAbility } from '@commandery/shared';
import { registerKeyword } from '../registry.js';
import { parseInlineScript } from '../characteristics.js';

function ab(line: string): ScriptAbility {
  const s = parseInlineScript(line, 'AB');
  if (!s) throw new Error('bad synthetic ability ' + line);
  return s;
}

registerKeyword('Crew', {
  abilities(_g, _o, arg) {
    const [n, ...rest] = arg.split(':');
    const lim = rest.find((r) => /^ActivationLimit\$/.test(r));
    return [ab(`AB$ Animate | Cost$ tapPower<${n}/Creature.Other/creatures> | Defined$ Self | Types$ Artifact,Creature | Duration$ EOT | Crew$ True${lim ? ' | ' + lim.replace(/\s+/g, ' ') : ''} | SpellDescription$ Crew ${n}`)];
  },
});
