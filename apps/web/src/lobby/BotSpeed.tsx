// How fast the bots play
import { BOT_PACES, type BotPace } from '@commandery/shared';
import { Explain } from '../components/Explain';
import { useSettings } from '../lib/settings';
import { cx } from '../lib/util';

export const BOT_PACE_INFO: Record<BotPace, { name: string; blurb: string }> = {
  fast: { name: 'Fast', blurb: 'Bots hardly wait between plays.' },
  normal: { name: 'Normal', blurb: 'Bots take under a second for each choice.' },
  relaxed: { name: 'Relaxed', blurb: 'Bots wait a few seconds after each play, so you can read it.' },
  step: { name: 'Step by step', blurb: 'The game stops after each bot play until you press Next.' },
};

export function BotSpeedPicker({ label = 'Bot speed', disabled, blurb }: { label?: string; disabled?: boolean; blurb?: boolean }) {
  const pace = useSettings((s) => s.botPace);
  const set = useSettings((s) => s.set);
  return (
    <div className="mode-field bot-speed" role="group" aria-label="Bot speed">
      <span className="mode-field-label"><Explain id="botSpeed">{label}</Explain></span>
      <span className="chip-row">
        {BOT_PACES.map((p) => (
          <button key={p} type="button" className={cx('chip', pace === p && 'chip-on')} aria-pressed={pace === p} title={BOT_PACE_INFO[p].blurb} disabled={disabled} onClick={() => set({ botPace: p })}>
            {BOT_PACE_INFO[p].name}
          </button>
        ))}
      </span>
      {blurb && <span className="small muted bot-level-note">{BOT_PACE_INFO[pace].blurb}</span>}
    </div>
  );
}
