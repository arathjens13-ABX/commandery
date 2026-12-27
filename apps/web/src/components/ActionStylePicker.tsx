import { ACTION_CHOICES, choiceOf, choicePatch, STYLE_INFO, type ActionChoice } from '../lib/actionStyles';
import { useSettings } from '../lib/settings';

/** One selector for the style and for "No animations", with a line on what the chosen one does. */
export function ActionStylePicker({ small }: { small?: boolean }) {
  const s = useSettings();
  const choice = choiceOf(s);
  const line = <span className="muted small action-style-what">{STYLE_INFO[choice].what}</span>;
  return (
    <>
      <label className={`row gap${small ? ' small' : ''}`}>
        Action style
        <select className="input input-sm" value={choice} aria-label="Action style" onChange={(e) => s.set(choicePatch(e.target.value as ActionChoice))}>
          {ACTION_CHOICES.map((c) => <option key={c} value={c}>{STYLE_INFO[c].name}</option>)}
        </select>
      </label>
      {line}
    </>
  );
}
