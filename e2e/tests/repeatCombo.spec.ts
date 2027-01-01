import { expect, test, type Page } from './base';
import { decision, mockArt, watchErrors } from './helpers';

const sent = (page: Page) => {
  const out: string[] = [];
  page.on('console', (m) => { if (m.text().startsWith('[fixture input]')) out.push(m.text()); });
  return out;
};
async function open(page: Page, query: string): Promise<void> {
  await mockArt(page);
  await page.goto(`/dev/fixtures?${query}`);
  await expect(decision(page)).toBeVisible();
}
const button = (page: Page, name: string | RegExp) => decision(page).getByRole('button', { name });

for (const size of [{ width: 1366, height: 768 }, { width: 820, height: 1180 }, { width: 390, height: 844 }]) {
  test.describe(`${size.width}x${size.height}`, () => {
    test.use({ viewport: size });

    test('a combo you played once can be repeated', async ({ page }) => {
      const errs = watchErrors(page);
      const out = sent(page);
      await open(page, 'f=priority&note=smaug');
      const again = button(page, /Repeat this combo/);
      await expect(again).toBeInViewport();
      await expect(again).toContainText('Each time: You: -1 life');
      await again.click();
      await expect.poll(() => out.join()).toContain('"again"');
      expect(errs).toEqual([]);
    });

    test('until everyone else is at 1 life', async ({ page }) => {
      const out = sent(page);
      await open(page, 'f=chooseNumber&note=smaug');
      const stop = button(page, /everyone else is at 1 life/);
      await expect(stop).toBeInViewport();
      await expect(stop).toContainText('39 times');
      await stop.click();
      await expect.poll(() => out.join()).toContain('"value":39');
    });

    test('any number of times', async ({ page }) => {
      const out = sent(page);
      await open(page, 'f=chooseNumber&note=combo');
      await expect(button(page, 'Repeat 10 times')).toBeVisible();
      await expect(decision(page)).toContainText('Each time');
      const more = button(page, /^More/);
      if (await more.isVisible()) await more.click();
      await page.getByLabel('How many times').fill('250');
      await button(page, 'Repeat 250 times').click();
      await expect.poll(() => out.join()).toContain('"value":250');
    });

    test('a very full mana pool still fits', async ({ page }) => {
      await open(page, 'f=priority&note=combo');
      const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(wide).toBeLessThanOrEqual(0);
      await expect(page.getByTitle(/^2000000 /).first()).toHaveText('2M');
    });
  });
}
