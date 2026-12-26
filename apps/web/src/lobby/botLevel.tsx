// How hard the practice bots play: one saved choice for the whole site, and the picker shown wherever bots can be added.
import { create } from 'zustand';
import { BOT_LEVELS, type BotLevel } from '@commandery/shared';
import { Explain } from '../components/Explain';
import { cx } from '../lib/util';
import { getItem, setItem } from '../lib/storage';

export const BOT_LEVEL_KEY = 'commandery.botLevel';

export const BOT_LEVEL_INFO: Record<BotLevel, { name: string; blurb: string }> = {
  easy: { name: 'Easy', blurb: 'Plays one spell a turn at most and misses attacks and blocks. Good for learning a deck.' },
  normal: { name: 'Normal', blurb: 'Plays sensibly, without planning far ahead.' },
  hard: { name: 'Hard', blurb: 'Plans its mana, picks its fights and finishes you when it can. It never sees your hand.' },
};

const saved = (): BotLevel => {
  const v = getItem(BOT_LEVEL_KEY) as BotLevel | null;
  return v && BOT_LEVELS.includes(v) ? v : 'normal';
};

export const useBotLevelStore = create<{ level: BotLevel }>(() => ({ level: saved() }));
/** The chosen level, for code outside components (playActions). */
export const botLevel = (): BotLevel => useBotLevelStore.getState().level;
export const useBotLevel = (): BotLevel => useBotLevelStore((s) => s.level);
export function setBotLevel(level: BotLevel): void {
  setItem(BOT_LEVEL_KEY, level);
  useBotLevelStore.setState({ level });
}

export function BotLevelPicker({ label = 'Difficulty', disabled, note }: { label?: string; disabled?: boolean; note?: string }) {
  const level = useBotLevel();
  return (
    <div className="mode-field bot-level" role="group" aria-label={label === 'Difficulty' ? 'Bot difficulty' : `${label} difficulty`}>
      <span className="mode-field-label"><Explain id="botLevels">{label}</Explain></span>
      <span className="chip-row">
        {BOT_LEVELS.map((l) => (
          <button key={l} type="button" className={cx('chip', level === l && 'chip-on')} aria-pressed={level === l} title={BOT_LEVEL_INFO[l].blurb} disabled={disabled} onClick={() => setBotLevel(l)}>
            {BOT_LEVEL_INFO[l].name}
          </button>
        ))}
      </span>
      {note && <span className="small muted bot-level-note">{note}</span>}
    </div>
  );
}
