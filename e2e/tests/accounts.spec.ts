// Accounts: decks and settings that follow a player, password change, recovery code, deleting the account.
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { cardsLoaded, mockArt, startPracticeGame, watchErrors } from './helpers';

const COMPUTER = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const PW = 'correct horse battery';
let n = 0;
const newName = () => `Acc${Date.now() % 1e7}${n++}`;

const opened: BrowserContext[] = [];
async function device(browser: Browser, viewport = COMPUTER): Promise<Page> {
  const ctx = await browser.newContext({ viewport });
  opened.push(ctx);
  const page = await ctx.newPage();
  await mockArt(page);
  return page;
}
// Left open, these pages would stay online, and use the computer, during every later test.
test.afterEach(async () => {
  for (const ctx of opened.splice(0)) await ctx.close();
});
const dialog = (page: Page, name: string) => page.getByRole('dialog', { name });

/** From the Account section of the Settings page. Returns the recovery code when registering. */
async function enter(page: Page, name: string, how: 'Register' | 'Log in', password = PW): Promise<string> {
  await openSettings(page);
  await page.getByRole('button', { name: 'Sign in or register' }).click();
  const form = dialog(page, 'Sign in');
  await form.getByLabel('Username').fill(name);
  await form.getByLabel('Password').fill(password);
  await form.getByRole('button', { name: how }).click();
  let code = '';
  if (how === 'Register') {
    const saved = dialog(page, 'Save your recovery code');
    await expect(saved).toBeInViewport({ ratio: 1 });
    code = await saved.locator('output').innerText();
    await saved.getByRole('button', { name: 'I saved it' }).click();
    await expect(saved).toHaveCount(0);
  }
  await expect(page.locator('.account-panel')).toContainText(`Signed in as ${name}`);
  await expect(page.locator('.account-panel')).toContainText('Saved to your account.');
  return code;
}

/** Lets a download of the card list finish, if this page needs one: WebKit logs an error for one that is cut off. */
async function calm(page: Page): Promise<void> {
  if (await page.locator('.deck-item').count()) await cardsLoaded(page);
}
async function openSettings(page: Page): Promise<void> {
  await calm(page);
  await page.goto('/settings');
}
async function openDecks(page: Page): Promise<void> {
  await calm(page);
  await page.goto('/decks');
  await listOfDecks(page);
}
/** On a phone the list is one of four tabs. */
async function listOfDecks(page: Page): Promise<void> {
  await expect(page.locator('.deck-tabs, .deck-list').first()).toBeAttached();
  const tab = page.locator('.dtab', { hasText: 'Decks' });
  if (await tab.isVisible()) await tab.click();
  await expect(page.locator('.deck-list').getByRole('button', { name: 'New deck' })).toBeVisible();
  await calm(page);
}
async function newDeck(page: Page, name: string): Promise<void> {
  await openDecks(page);
  await page.locator('.deck-list').getByRole('button', { name: 'New deck' }).click();
  await listOfDecks(page);
  await rename(page, name);
}
async function rename(page: Page, name: string): Promise<void> {
  await page.getByRole('button', { name: 'Rename' }).click();
  await dialog(page, 'Rename deck').getByRole('textbox').fill(name);
  await page.getByRole('button', { name: 'OK' }).click();
  await expect(page.locator('.di-name').first()).toHaveText(name);
}
const deckNames = (page: Page) => page.locator('.di-name');
const saved = (page: Page) => expect(page.locator('.deck-list')).toContainText('Saved to your account.');

test('decks, stars and settings made as a guest follow the player to a phone and back', async ({ browser }) => {
  const pc = await device(browser);
  const errs = watchErrors(pc);
  const name = newName();
  await newDeck(pc, 'Guest brew');
  await expect(pc.locator('.deck-list')).toContainText('stored in this browser only');
  await openSettings(pc);
  await pc.getByLabel('Turn banner').selectOption('off');
  await enter(pc, name, 'Register');

  const phone = await device(browser, PHONE);
  const phoneErrs = watchErrors(phone);
  await enter(phone, name, 'Log in');
  await expect(phone.getByLabel('Turn banner')).toHaveValue('off');
  await openDecks(phone);
  await expect(deckNames(phone)).toHaveText(['Guest brew']);
  await saved(phone);

  // the computer now waits; an edit on the phone is there once it is used again
  await expect(pc.getByText('on another device')).toBeVisible();
  await rename(phone, 'Edited on the phone');
  await newDeck(phone, 'Second');
  await saved(phone);
  await pc.getByRole('button', { name: 'Use here' }).click();
  await openDecks(pc);
  await expect(deckNames(pc)).toHaveText(['Second', 'Edited on the phone']);

  // deleting on the computer deletes on the phone
  await pc.locator('.deck-item', { hasText: 'Second' }).click();
  await pc.getByRole('button', { name: 'Delete', exact: true }).click();
  await pc.getByRole('button', { name: 'Confirm' }).click();
  await saved(pc);
  await phone.getByRole('button', { name: 'Use here' }).click();
  await expect(deckNames(phone)).toHaveText(['Edited on the phone']);
  await phone.reload();
  await cardsLoaded(phone);
  await expect(deckNames(phone)).toHaveText(['Edited on the phone']);
  expect([...errs, ...phoneErrs]).toEqual([]);
});

test('edits made while the server is out of reach are kept, and saved when it is back', async ({ browser }) => {
  const page = await device(browser);
  let cut = false;
  let ws: { close(): Promise<void> } | undefined;
  await page.routeWebSocket(/\/ws$/, (s) => {
    if (cut) return void s.close();
    s.connectToServer();
    ws = s;
  });
  const name = newName();
  await enter(page, name, 'Register');
  await openDecks(page);
  cut = true;
  await ws!.close();
  await page.locator('.deck-list').getByRole('button', { name: 'New deck' }).click();
  await expect(page.locator('.deck-list')).toContainText('Changes are kept in this browser');
  await expect(page.getByRole('button', { name: 'Log out' })).toBeDisabled();
  await page.reload();
  await expect(deckNames(page)).toHaveText(['New deck']);
  cut = false;
  await saved(page); // the site keeps trying by itself
  const other = await device(browser);
  await enter(other, name, 'Log in');
  await openDecks(other);
  await expect(deckNames(other)).toHaveText(['New deck']);
});

test('two tabs of one browser do not undo each other', async ({ browser }) => {
  const a = await device(browser);
  await enter(a, newName(), 'Register');
  await newDeck(a, 'First');
  await saved(a);
  const b = await a.context().newPage();
  await mockArt(b);
  await openDecks(b);
  await expect(deckNames(b)).toHaveText(['First']);
  await newDeck(b, 'Second');
  await expect(deckNames(a)).toHaveText(['Second', 'First']); // the waiting tab follows
  await a.locator('.deck-item', { hasText: 'First' }).click();
  await a.getByRole('button', { name: 'Rename' }).click();
  await dialog(a, 'Rename deck').getByRole('textbox').fill('First, renamed');
  await a.getByRole('button', { name: 'OK' }).click();
  await expect(deckNames(b)).toContainText(['First, renamed']);
  await expect(deckNames(b)).toHaveCount(2);
  await saved(b);
});

for (const [size, viewport] of [['computer', COMPUTER], ['phone', PHONE]] as const) {
  test(`change the password, forget it, and get back in with the recovery code (${size})`, async ({ browser }) => {
    const page = await device(browser, viewport);
    const errs = watchErrors(page);
    const name = newName();
    const code = await enter(page, name, 'Register');
    await page.getByRole('button', { name: 'Change password' }).click();
    const change = dialog(page, 'Change password');
    await expect(change).toBeInViewport({ ratio: 1 });
    await change.getByLabel('Current password').fill('not this one');
    await change.getByLabel('New password').fill('a second password');
    await change.getByRole('button', { name: 'Change password' }).click();
    await expect(change.getByRole('alert')).toHaveText('Wrong password.');
    await change.getByLabel('Current password').fill(PW);
    await change.getByRole('button', { name: 'Change password' }).click();
    await expect(change).toHaveCount(0);

    const other = await device(browser, viewport);
    await openSettings(other);
    await other.getByRole('button', { name: 'Sign in or register' }).click();
    await dialog(other, 'Sign in').getByLabel('Username').fill(name);
    await dialog(other, 'Sign in').getByLabel('Password').fill(PW);
    await dialog(other, 'Sign in').getByRole('button', { name: 'Log in' }).click();
    await expect(dialog(other, 'Sign in').getByRole('alert')).toHaveText('Wrong name or password.');
    await dialog(other, 'Sign in').getByRole('button', { name: 'Forgot your password?' }).click();
    const forgot = dialog(other, 'Forgotten password');
    await expect(forgot).toBeInViewport({ ratio: 1 });
    await expect(forgot.getByLabel('Username')).toHaveValue(name);
    await forgot.getByLabel('New password').fill('a third password');
    await forgot.getByLabel('Recovery code').fill('AAAAA-AAAAA-AAAAA-AAAAA');
    await forgot.getByRole('button', { name: 'Set new password' }).click();
    await expect(forgot.getByRole('alert')).toHaveText('Wrong name or recovery code.');
    await forgot.getByLabel('Recovery code').fill(code.toLowerCase());
    await forgot.getByRole('button', { name: 'Set new password' }).click();
    const next = dialog(other, 'Save your recovery code');
    await expect(next.locator('output')).not.toHaveText(code);
    await next.getByRole('button', { name: 'I saved it' }).click();
    await expect(other.locator('.account-panel')).toContainText(`Signed in as ${name}`);

    // the first device was signed out; it says so and keeps its decks
    await page.getByRole('button', { name: 'Use here' }).click();
    await expect(page.getByText('You are signed out.')).toBeVisible();

    await other.getByRole('button', { name: 'New recovery code' }).click();
    await dialog(other, 'New recovery code').getByLabel('Your password').fill('a third password');
    await dialog(other, 'New recovery code').getByRole('button', { name: 'Make a new code' }).click();
    await expect(dialog(other, 'Save your recovery code')).toBeVisible();
    const file = other.waitForEvent('download');
    await dialog(other, 'Save your recovery code').getByRole('button', { name: 'Download' }).click();
    expect((await file).suggestedFilename()).toBe('commandery-recovery-code.txt');
    expect(errs).toEqual([]);
  });

  test(`log out leaves no decks behind, and an account can be deleted (${size})`, async ({ browser }) => {
    const page = await device(browser, viewport);
    const errs = watchErrors(page);
    const name = newName();
    await enter(page, name, 'Register');
    await newDeck(page, 'Mine');
    await openSettings(page);
    await page.locator('.account-panel').getByRole('button', { name: 'Log out' }).click();
    await expect(page.getByText('Logged out. Your decks are saved')).toBeVisible();
    await openDecks(page);
    await expect(deckNames(page)).toHaveCount(0);
    await page.getByRole('button', { name: 'Sign in', exact: true }).last().click(); // the one in the deck list
    await dialog(page, 'Sign in').getByLabel('Username').fill(name);
    await dialog(page, 'Sign in').getByLabel('Password').fill(PW);
    await dialog(page, 'Sign in').getByRole('button', { name: 'Log in' }).click();
    await expect(deckNames(page)).toHaveText(['Mine']);

    await openSettings(page);
    await page.getByRole('button', { name: 'Delete account' }).click();
    const del = dialog(page, 'Delete account');
    await expect(del).toBeInViewport({ ratio: 1 });
    await del.getByLabel('Your password').fill('nope nope');
    await del.getByRole('button', { name: 'Delete my account' }).click();
    await expect(del.getByRole('alert')).toHaveText('Wrong password.');
    await del.getByLabel('Your password').fill(PW);
    await del.getByRole('button', { name: 'Delete my account' }).click();
    await expect(page.locator('.account-panel')).toContainText('playing as a guest');
    await openDecks(page);
    await expect(deckNames(page)).toHaveText(['Mine']); // kept in this browser
    await enter(page, name, 'Register'); // the name is free again
    expect(errs).toEqual([]);
  });
}

test('logging out during a game is refused, and works after conceding', async ({ browser }) => {
  const page = await device(browser);
  const name = newName();
  await enter(page, name, 'Register');
  await startPracticeGame(page);
  await openSettings(page);
  await page.locator('.account-panel').getByRole('button', { name: 'Log out' }).click();
  await expect(page.getByText('Finish or concede your game first.')).toBeVisible();
  await expect(page.locator('.account-panel')).toContainText(`Signed in as ${name}`);

  await page.getByRole('link', { name: /Return to game/ }).click();
  const concede = page.getByRole('button', { name: 'Concede' }).first();
  if (!(await concede.isVisible())) await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await concede.click();
  await page.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Game over' })).toBeVisible();
  await openSettings(page);
  await page.locator('.account-panel').getByRole('button', { name: 'Log out' }).click();
  await expect(page.locator('.account-panel')).toContainText('playing as a guest');
});
