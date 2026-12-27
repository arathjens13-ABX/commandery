import { expect, type Page } from '@playwright/test';
import type { ClientCard, GameView } from '@commandery/shared';

/** Card art comes from Scryfall in real use; tests answer with blank placeholders so they never touch the network. */
export async function mockArt(page: Page): Promise<void> {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="488" height="680"><rect width="488" height="680" fill="#4a5568"/></svg>';
  await page.route(/scryfall\.(com|io)/, async (r) => {
    if (r.request().url().includes('/cards/collection')) return r.fulfill({ status: 200, contentType: 'application/json', body: '{"object":"list","data":[],"not_found":[]}' });
    return r.fulfill({ status: 200, contentType: 'image/svg+xml', body: svg });
  });
}

/** Collects page errors and console errors; assert it is empty at the end of a test. */
export function watchErrors(page: Page): string[] {
  const errs: string[] = [];
  // WebKit words a download that is cut off by leaving the page like a refused one. A real refusal shows in Chromium and Firefox too.
  const webkit = page.context().browser()?.browserType().name() === 'webkit';
  // Firefox's test driver (Playwright's "juggler", chrome://juggler/...) sometimes logs its own aborted worker fetch on a
  // page change: that is the browser's automation layer, not the site.
  const add = (t: string) => { if (!(webkit && /due to access control checks/.test(t)) && !/chrome:\/\/juggler\//.test(t)) errs.push(t); };
  page.on('pageerror', (e) => add(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    // the address says which file it was: "Failed to load resource" alone does not
    if (m.type() === 'error') add(`console: ${m.text()}${/Failed to load/.test(m.text()) ? ` ${m.location().url}` : ''}`);
  });
  return errs;
}

/** Says yes in the "are you sure" window. The decision panel can have a Confirm of its own, and a slow machine needs a while. */
export const confirmDialog = (page: Page) => page.getByRole('dialog').getByRole('button', { name: 'Confirm', exact: true }).click({ timeout: 30_000 });

/** The card list has arrived. Wait for it before leaving a page: WebKit logs an error for a download that is cut off. */
export const cardsLoaded = (page: Page) => expect(page.locator('html')).toHaveAttribute('data-cards', 'ready', { timeout: 30_000 });

export const decision = (page: Page) => page.locator('.decision').first();

/** Starts a practice game against one bot from the lobby and keeps the opening hand. An easy bot never casts anything
 *  on your turn, for tests that a removal spell or a counterspell would upset. */
export async function startPracticeGame(page: Page, bot: 'Easy' | 'Normal' = 'Normal'): Promise<void> {
  await page.goto('/');
  await page.getByRole('button', { name: 'Practice options' }).click();
  await page.getByRole('group', { name: 'Opponents' }).getByRole('button', { name: '1' }).click();
  if (bot === 'Easy') await page.getByRole('group', { name: 'Bot difficulty' }).getByRole('button', { name: 'Easy' }).click();
  await page.getByRole('button', { name: /^Play vs 1 (easy |hard )?bot/ }).click();
  await page.waitForURL(/\/game\//);
  await expect(decision(page)).toContainText(/Keep this hand/, { timeout: 30_000 });
  await decision(page).getByRole('button', { name: /^Keep hand/ }).click();
}

async function atMyMain(page: Page): Promise<boolean> {
  const head = ((await decision(page).innerText({ timeout: 1000 }).catch(() => '')) ?? '').split('\n')[0]?.trim() ?? '';
  const mine = /^Your turn/.test((await page.locator('.wt-turn-who').innerText({ timeout: 1000 }).catch(() => '')) ?? '');
  const step = ((await page.locator('[aria-current=step]').first().innerText({ timeout: 1000 }).catch(() => '')) ?? '').trim();
  return mine && step === 'Main 1' && head === 'You have priority';
}

/** Passes priority (and answers any other prompt with its first choice) until it is your own first main phase,
 *  the stack is empty and you hold priority. Checks twice so a view that is still updating is not mistaken for it. */
export async function untilMyMain(page: Page, maxSteps = 150): Promise<void> {
  for (let i = 0; i < maxSteps; i++) {
    if ((await atMyMain(page)) && (await page.waitForTimeout(500), await atMyMain(page))) return;
    const d = decision(page);
    const head = ((await d.innerText({ timeout: 1000 }).catch(() => '')) ?? '').split('\n')[0] ?? '';
    const before = head;
    if (/^You have priority/.test(head)) await d.getByRole('button', { name: /^Pass priority/ }).click({ timeout: 2000 }).catch(() => {});
    else if (/^Pass without playing/.test(head)) {
      await page.waitForTimeout(400); // the check ignores a double click
      await d.getByRole('button', { name: /^Yes, pass/ }).click({ timeout: 2000 }).catch(() => {});
    }
    else if (/is (deciding|choosing)|has priority|^Waiting/.test(head) || !head) await page.waitForTimeout(300);
    else if (await page.locator('.tile.hl-legal').count()) {
      // choose cards (discard to hand size and the like): pick the first legal card, then confirm
      await page.locator('.tile.hl-legal').first().click({ timeout: 2000 }).catch(() => {});
      await d.getByRole('button', { name: /^Confirm/ }).first().click({ timeout: 2000 }).catch(() => {});
    } else {
      const named = d.getByRole('button', { name: /^(Keep hand|No attackers|No blocks|Auto pay|Done|OK|Confirm)/ });
      if (await named.count()) await named.first().click({ timeout: 2000 }).catch(() => {});
      else await d.locator('.opt-list button, button.btn:not(.btn-ghost)').first().click({ timeout: 2000 }).catch(() => {});
    }
    await expect.poll(async () => ((await d.innerText({ timeout: 1000 }).catch(() => '')) ?? '').split('\n')[0] !== before || (await atMyMain(page)), { timeout: 5000 }).toBe(true).catch(() => {});
  }
  throw new Error('never reached my main phase');
}

/** The site's card data. Cards on the table are pictures, so their text is not on the page. */
export const cardData = async (page: Page) => (await (await page.request.get('/data/cards.client.json')).json()) as ClientCard[];

export async function handNames(page: Page): Promise<string[]> {
  return page.locator('.hand-card').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? ''));
}

/** Fills in the open sign-in window and sends it: with an existing account, or as somebody new. */
export async function signIn(page: Page, name: string, password: string, how: 'register' | 'login' = 'register'): Promise<void> {
  if (how === 'register') await page.getByRole('dialog', { name: 'Sign in' }).getByRole('button', { name: "I'm new" }).click();
  const form = page.getByRole('dialog', { name: how === 'register' ? 'Create an account' : 'Sign in' });
  await expect(form).toBeInViewport({ ratio: 1 });
  await form.getByLabel('Username').fill(name);
  await form.getByLabel('Password').fill(password);
  await form.getByRole('button', { name: how === 'register' ? 'Create account' : 'Log in' }).click();
  await expect(form).toHaveCount(0);
}

/** A player without a browser, for the parts of a real game this test isn't about. */
export async function seat(origin: string) {
  const ws = new WebSocket(`${origin.replace(/^http/, 'ws')}/ws`);
  let rid = 0;
  let view: GameView | null = null;
  const replies = new Map<number, (m: never) => void>();
  ws.onmessage = (e) => {
    const m = JSON.parse(String(e.data));
    if (m.t === 'gameView') view = m.view;
    replies.get(m.rid)?.(m as never);
  };
  await new Promise((r) => (ws.onopen = r));
  const req = <T,>(m: object) => new Promise<T>((r) => { replies.set(++rid, r as never); ws.send(JSON.stringify({ ...m, rid })); });
  const { token } = await req<{ token: string }>({ t: 'hello' });
  return { req, token, view: () => view, close: () => ws.close() };
}

export const creature = (v: GameView, pid: string, name: string) => Object.values(v.objects).find((o) => o.controller === pid && o.zone === 'battlefield' && o.name?.startsWith(name))?.id;
