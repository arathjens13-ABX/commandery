import { describe, expect, it } from 'vitest';
import { loudness, peak, RATE } from './dsp';
import { SOUND_NAMES, SOUND_SETS, takes } from './names';
import { render } from './sets';

describe.each(SOUND_SETS)('the %s sounds', (set) => {
  it('are all audible, short, clean and never clip', () => {
    const odd: string[] = [];
    for (const name of SOUND_NAMES) for (let k = 0; k < takes(name); k++) {
      const s = render(set, name, k);
      const secs = s.l.length / RATE;
      const say = (why: string) => odd.push(`${name}/${k}: ${why}`);
      if (s.l.some((v) => !Number.isFinite(v)) || s.r.some((v) => !Number.isFinite(v))) say('not a number');
      if (peak(s) > 0.9) say(`peak ${peak(s)}`);
      const db = loudness(s);
      if (db < -40 || db > -8) say(`${db.toFixed(1)} dB`);
      if (secs < 0.03 || secs > 4.1) say(`${secs} s`);
      if (Math.abs(s.l.at(-1)!) > 0.002) say('ends with a click');
      const first = s.l.findIndex((v) => Math.abs(v) > 0.01);
      if (first / RATE > 0.12) say(`starts late: ${(first / RATE).toFixed(2)}`);
      const mean = s.l.reduce((a, b) => a + b, 0) / s.l.length;
      if (Math.abs(mean) > 0.02) say(`off centre ${mean}`);
    }
    expect(odd).toEqual([]);
  });
});
