// One steady card size per board. The size comes from the room a board has, not from what happens to be on it, so cards do not
// grow and shrink as permanents tap, fight, or come and go. Only a board that is really full steps down, and it stays there.

/** Card sizes a board may use, as shares of its normal size. */
export const SIZE_STEPS = [1, 0.86, 0.74, 0.63, 0.53, 0.45] as const;

/** Normal card width (px): one row of permanents, five or six wide, above one row of (smaller) lands. `zones` = labeled boxes, which need more room. */
export function steadyWidth(room: number, across: number, zones: boolean, max: number, min = 30): number {
  const w = Math.min(zones ? (room - 66) / 2.8 : (room - 20) / 2.44, (across - 38) / 5.5);
  return Math.round(Math.min(max, Math.max(min, w)));
}

/**
 * Which size step a board should use now. It steps down only when its cards no longer fit, and back up only once the board is
 * nearly cleared (one row left at the bigger size), so an ordinary turn never changes it.
 */
export function nextStep(cur: number, room: number, heightAt: (step: number) => number, steps: number = SIZE_STEPS.length): number {
  let need = 0;
  while (need < steps - 1 && heightAt(need) > room) need++;
  if (need >= cur) return need;
  return heightAt(need) <= room * 0.6 ? need : cur;
}
