export const SIZE_STEPS = [1, 0.86, 0.74, 0.63, 0.53, 0.45] as const;

export function steadyWidth(room: number, across: number, zones: boolean, max: number, min = 30): number {
  const w = Math.min(zones ? (room - 66) / 2.8 : (room - 20) / 2.44, (across - 38) / 5.5);
  return Math.round(Math.min(max, Math.max(min, w)));
}

export function nextStep(cur: number, room: number, heightAt: (step: number) => number, steps: number = SIZE_STEPS.length): number {
  let need = 0;
  while (need < steps - 1 && heightAt(need) > room) need++;
  if (need >= cur) return need;
  return heightAt(need) <= room * 0.6 ? need : cur;
}
