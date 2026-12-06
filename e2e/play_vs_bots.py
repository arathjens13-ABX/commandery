import asyncio, re, json, sys, os
W=int(sys.argv[1]) if len(sys.argv)>1 else 1500
H=int(sys.argv[2]) if len(sys.argv)>2 else 950
STEPS=int(sys.argv[3]) if len(sys.argv)>3 else 25
TAG=sys.argv[4] if len(sys.argv)>4 else 'play'
os.makedirs('e2e/out',exist_ok=True)
from playwright.async_api import async_playwright
U="http://localhost:8080"
async def clickt(scope, pattern):
    loc = scope.get_by_role("button", name=re.compile(pattern))
    n = await loc.count()
    for i in range(n):
        b = loc.nth(i)
        if await b.is_enabled() and await b.is_visible():
            await b.click(); return True
    return False
async def main():
    async with async_playwright() as p:
        br = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        pg = await br.new_page(viewport={"width":W,"height":H}, has_touch=(W<500), is_mobile=(W<500))
        errs=[]
        pg.on("pageerror", lambda e: errs.append(f"pageerror: {e}"))
        pg.on("console", lambda m: errs.append(f"{m.type}: {m.text}") if m.type=="error" and "TUNNEL" not in m.text else None)
        # Lobby "Play now" flow (round 2): one click from a cold start into a game vs 3 bots.
        await pg.goto(U+"/"); await pg.wait_for_timeout(3000)
        await pg.get_by_role("button", name=re.compile(r"^Play vs 3 bots$")).first.click()
        await pg.wait_for_url(re.compile(r"/game/"), timeout=30000)
        await pg.wait_for_timeout(3000)
        stats={}; vis=[]; SHOTS=set(); seen=set()
        shot=0
        for step in range(STEPS):
            d = pg.locator(".decision").first
            if await pg.locator("text=/ wins!|is a draw/").count() and step>5:
                break
            txt = (await d.inner_text()) if await d.count() else ""
            if await d.count():
                cls = (await d.get_attribute("class")) or ""
                m = re.search(r"decision-(\w+)", cls.replace("decision-wait","wait"))
                if m and m.group(1) not in ("wait","collapsed") and m.group(1) not in seen:
                    seen.add(m.group(1)); await pg.wait_for_timeout(250)
                    await pg.screenshot(path=f"e2e/out/{TAG}-kind-{m.group(1)}.png")
            head = txt.split("\n")[0][:60]
            done = False
            for pat in [r"^Keep hand", r"^Auto pay", r"^Attack with", r"^Attack all", r"^Confirm \d+ block", r"^No blocks", r"^Done$"]:
                if await clickt(d, pat): stats[pat]=stats.get(pat,0)+1; done=True; break
            if not done and "priority" in txt.lower():
                tiles = pg.locator(".hand-bar .tile.hl-playable")
                cnt = await tiles.count()
                tried = 0
                for i in range(cnt):
                    if tried>=2: break
                    t = tiles.nth(i); tried+=1
                    before = (await pg.locator(".decision").first.inner_text())[:80]
                    try: await t.click(timeout=2000)
                    except Exception: break
                    await pg.wait_for_timeout(350)
                    dd = pg.locator(".decision").first
                    now = (await dd.inner_text())[:80] if await dd.count() else ""
                    if now != before and not now.lower().startswith("you have priority"):
                        stats['playcast']=stats.get('playcast',0)+1; done=True; break   # one-click action ran
                    # several actions for this card: pick the first one in the action box
                    if await clickt(pg.locator(".action-box"), r"^(Play|Cast)"):
                        stats['playcast']=stats.get('playcast',0)+1; done=True; break
                if not done and await clickt(d, r"^Pass priority"): stats['pass']=stats.get('pass',0)+1; done=True
            if not done:
                modal = pg.locator(".modal").first
                if await modal.count() and await modal.locator(".tile").count():
                    m = re.search(r"choose (\d+)", txt)
                    need = int(m.group(1)) if m else 1
                    tiles = modal.locator(".tile")
                    for i in range(min(need, await tiles.count())):
                        await tiles.nth(i).click(); await pg.wait_for_timeout(120)
                    if await clickt(modal, r"^Confirm"): stats['cards']=stats.get('cards',0)+1; done=True
            if not done and "target" in txt.lower():
                t = pg.locator(".tile.hl-target")
                if await t.count():
                    await t.first.click(); await pg.wait_for_timeout(150)
                    if await clickt(d, r"^Confirm"): stats['targets']=stats.get('targets',0)+1; done=True
            if not done and await d.locator(".opt, button.btn:not(.btn-primary)").count() and re.search(r"choose", txt, re.I):
                # chooseOption: pick the first enabled option button that isn't Cancel/Hide
                btns = d.locator("button.btn:not(.btn-primary):not([disabled])")
                for i in range(await btns.count()):
                    lbl = (await btns.nth(i).inner_text()).strip()
                    if lbl not in ("Cancel","Hide","Clear","Reset","Show cards"):
                        await btns.nth(i).click(); await pg.wait_for_timeout(120); break
            if not done:
                # selection decisions: try to pick the first selectable option, then confirm
                opts = d.locator("button.btn:not(.btn-primary):not([disabled])")
                if await clickt(d, r"^Confirm") : stats['confirm']=stats.get('confirm',0)+1; done=True
                elif await clickt(d, r"^Cancel$"): stats['cancel']=stats.get('cancel',0)+1; done=True
                else:
                    stats['wait']=stats.get('wait',0)+1
                    if stats['wait'] % 15 == 0:
                        await pg.screenshot(path=f"e2e/out/{TAG}-stuck{shot}.png"); shot+=1
                        print("STUCK?", head, "|", txt[:240].replace("\n"," / "))
            await pg.wait_for_timeout(350)
            if W < 500 and step == 40 and await pg.locator(".ph-tab").count():
                for i, nm in enumerate(["you", "opps", "log"]):
                    await pg.locator(".ph-tab").nth(i).click(); await pg.wait_for_timeout(300)
                    await pg.screenshot(path=f"e2e/out/{TAG}-tab-{nm}.png")
            # layout check: my battlefield must be visible while a decision is open
            seat = pg.locator('.seat-you .bf, .seat-you .bf-empty').first
            if await seat.count():
                bb = await seat.bounding_box()
                if bb: vis.append((step, head[:30], round(bb['y']), round(bb['height']), bb['y']+min(bb['height'],24) <= H))
            if step in (10, 20, 60, 250, 500, 800) or step in SHOTS:
                await pg.screenshot(path=f"e2e/out/{TAG}-{step}.png")
        await pg.screenshot(path=f"e2e/out/{TAG}-end.png")
        if not await pg.locator("text=/ wins!|is a draw/").count():
            if not await pg.get_by_role("button", name="Concede").count() or not await pg.get_by_role("button", name="Concede").first.is_visible():
                await pg.get_by_role("button", name="Menu").click(); await pg.wait_for_timeout(300)
            await pg.get_by_role("button", name="Concede").first.click(); await pg.wait_for_timeout(500)
            await clickt(pg.locator(".modal").last, r"^(Concede|Yes|Confirm|OK)")
            await pg.wait_for_timeout(15000)
        await pg.screenshot(path=f"e2e/out/{TAG}-gameover.png")
        print("GAMEOVER", await pg.locator("text=/ wins!|is a draw/").count())
        turn = await pg.locator("text=/Turn \\d+/").first.inner_text()
        print("STATS", stats, turn)
        bad=[v for v in vis if not v[4]]
        print("SEAT VISIBLE", len(vis)-len(bad), "of", len(vis), "bad:", bad[:8])
        print("\n".join(errs[:20]))
        await br.close()
asyncio.run(main())
