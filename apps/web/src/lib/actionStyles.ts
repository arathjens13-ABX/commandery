// How the table shows what happens in a game: the "Action style" setting. A style only changes what this player sees; nobody
// else at the table waits for it. "No animations" is the `animations` setting switched off, so everything that asks for
// animations keeps working.
import type { SettingsData } from './settings';

export const ACTION_STYLES = ['mix', 'cards', 'lane', 'film', 'live', 'arcade', 'comic', 'art', 'field'] as const;
export type ActionStyle = (typeof ACTION_STYLES)[number];
export type ActionChoice = ActionStyle | 'none';

export const STYLE_INFO: Record<ActionChoice, { name: string; what: string }> = {
  mix: { name: 'My mix', what: 'Your cards fight each other, big hits come closer, and a chain of triggers lines up as steps.' },
  cards: { name: 'Cards that fight', what: 'Every card fights in its own way: flyers dive, tramplers plough through, first strikers are quicker.' },
  lane: { name: 'Middle lane', what: 'Your board stays put. A lane opens in the middle, and damage runs down it from attacker to blocker, with the number on it.' },
  film: { name: 'Film camera', what: 'Big fights cut to a film: a moving camera, close-ups, split screens and subtitles.' },
  live: { name: 'Match broadcast', what: 'Your game as live sport: a floodlit pitch, a scoreboard, replays and red cards.' },
  arcade: { name: 'Arcade fighter', what: 'A versus screen, then your cards fight blow by blow with health bars until the K.O.' },
  comic: { name: 'Comic book', what: 'Big fights are drawn as a comic page, panel by panel. Whoever dies is torn out of it.' },
  art: { name: 'Living art', what: 'The art of both sides fills the table and fights over it. Damage pushes the line between them.' },
  field: { name: 'Standing battlefield', what: 'The table tips back into a landscape, and the cards stand up and fight on it in 3D.' },
  none: { name: 'No animations', what: 'Nothing moves. Arrows, labels and short lines of text say what happens.' },
};
export const ACTION_CHOICES: readonly ActionChoice[] = [...ACTION_STYLES, 'none'];

export const isActionStyle = (x: unknown): x is ActionStyle => (ACTION_STYLES as readonly unknown[]).includes(x);

/** What the one selector shows. */
export const choiceOf = (s: Pick<SettingsData, 'animations' | 'actionStyle'>): ActionChoice => (s.animations ? s.actionStyle : 'none');
/** What the selector saves. The last style is kept, so turning animations on again brings it back. */
export const choicePatch = (c: ActionChoice): Partial<Pick<SettingsData, 'animations' | 'actionStyle'>> => (c === 'none' ? { animations: false } : { animations: true, actionStyle: c });
