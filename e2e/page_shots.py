import asyncio, sys
from playwright.async_api import async_playwright
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        pg = await b.new_page(viewport={"width":1440,"height":900})
        errs=[]
        pg.on("console", lambda m: errs.append(f"{m.type}: {m.text}") if m.type in ("error","warning") else None)
        pg.on("pageerror", lambda e: errs.append(f"pageerror: {e}"))
        for path,wait in [("/",4000),("/decks",15000),("/formats",3000),("/tiers",3000),("/ladder",2000),("/cards",4000),("/settings",1500)]:
            await pg.goto("http://localhost:8080"+path)
            await pg.wait_for_timeout(wait)
            await pg.screenshot(path=f"e2e/out/{path.strip('/') or 'home'}.png")
        print("\n".join(e[:300] for e in errs[:40]))
        await b.close()
asyncio.run(main())
