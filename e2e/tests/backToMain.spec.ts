// Back to main phase, before attacking
import { expect, test, type Page } from './base';
import { decision, mockArt, startPracticeGame, watchErrors } from './helpers';

const shots = process.env.BACK_SHOTS;
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: `${shots}/${name}.png` }); };
const button = (page: Page, name = 'Back to main phase') => decision(page).getByRole('button', { name, exact: true });
/** The list of fixtures takes half a phone screen */
const noBar = (page: Page) => page.addStyleTag({ content: '.dev-bar { display: none !important; }' });

for (const size of [{ width: 1440, height: 900 }, { width: 1366, height: 768 }, { width: 390, height: 844 }]) {
  test.describe(`${size.width}x${size.height}`, () => {
    test.use({ viewport: size });
    for (const f of ['declareAttackers', 'priority', 'chooseTargets']) {
      test(`the button is in reach while you ${f}`, async ({ page }) => {
        const sent: string[] = [];
        page.on('console', (m) => { if (m.text().startsWith('[fixture undo]')) sent.push(m.text()); });
        await mockArt(page);
        await page.goto(`/dev/fixtures?f=${f}&back=now`);
        await expect(button(page)).toHaveCount(1);
        await noBar(page);
        await expect(button(page)).toBeInViewport({ ratio: 1 });
        await shot(page, `${f}-${size.width}`);
        await button(page).click();
        await expect.poll(() => sent).toEqual(['[fixture undo] back']);
        await page.goto(`/dev/fixtures?f=${f}&back=ask`);
        await expect(decision(page)).toBeVisible();
        await noBar(page);
        await expect(button(page, 'Ask to go back to main phase')).toBeInViewport({ ratio: 1 });
        await page.goto(`/dev/fixtures?f=${f}`);
        await expect(decision(page)).toBeVisible();
        await expect(page.locator('.back-to-main')).toHaveCount(0);
      });
    }
  });
}

for (const size of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  test.describe(`${size.width} wide`, () => {
    test.use({ viewport: size });
    test('in a game with a bot: to combat and back, twice in a row', async ({ page }) => {
      const errs = watchErrors(page);
      await mockArt(page);
      await page.addInitScript((deck) => {
        localStorage.setItem('commandery.decks.v1', JSON.stringify([deck]));
        localStorage.setItem('commandery.currentDeck', JSON.stringify(deck.id));
      }, { id: 'd1', name: 'Dog', format: 'commander', commanders: ['Isamaru, Hound of Konda'], cards: [{ name: 'Plains', count: 99 }], updatedAt: Date.now() });
      await startPracticeGame(page, 'Easy');
      const d = decision(page);
      const press = (name: RegExp) => d.getByRole('button', { name }).first().click({ timeout: 1000 }).then(() => true, () => false);
      const expand = async () => { await d.getByRole('button', { name: 'Expand decision panel' }).click({ timeout: 300 }).catch(() => {}); await d.locator('details.all-actions:not([open]) > summary').click({ timeout: 300 }).catch(() => {}); };
      let cast = false;
      for (let i = 0; i < 200 && !(await button(page).isVisible()); i++) {
        const text = await d.innerText({ timeout: 1000 }).catch(() => '');
        if (/^Pass without playing/.test(text)) { await page.waitForTimeout(400); await press(/^Yes, pass/); }
        else if (/^You have priority/.test(text)) {
          if (!cast) {
            await expand();
            if (await press(/^Cast Isamaru/)) cast = true;
            else if (!(await press(/^Play Plains/))) await press(/^Pass priority/);
          } else await press(/^Pass priority/);
        } else if (/^Declare attackers/.test(text)) { if (!(await button(page).waitFor({ timeout: 1000 }).then(() => true, () => false))) await press(/^No attackers/); }
        else if (/^(Discard|Choose)/.test(text)) { await page.locator('.hand-card, .wt-hand [data-card-id]').first().click({ timeout: 500 }).catch(() => {}); await press(/^(Confirm|Discard)/); }
        else await page.waitForTimeout(100);
      }
      const step = page.locator(size.width < 500 ? '.ph-bar' : '[aria-current=step]').first();
      for (let i = 0; i < 2; i++) {
        await expect(d).toContainText('Declare attackers');
        if (!i) await shot(page, `game-${size.width}`);
        await button(page).click();
        await expect(page.getByText('You are back in your main phase.').first()).toBeVisible();
        await expect(step).toHaveText(/Main 1/);
        await expect(d).toContainText('You have priority');
        await expect(button(page)).toHaveCount(0);
        await press(/^Pass priority/);
        await expect(d).toContainText(/Pass without playing|Declare attackers/);
        if (/Pass without/.test(await d.innerText())) { await page.waitForTimeout(400); await press(/^Yes, pass/); }
      }
      await press(/^No attackers/);
      await expect(button(page)).toHaveCount(0);
      expect(errs).toEqual([]);
    });
  });
}
