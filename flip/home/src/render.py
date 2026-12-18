"""Рендер полос из pages.html в картинки для флипбука (нужен playwright: pip install playwright).
Запуск из корня репозитория: python3 flip/home/src/render.py"""
import io, os, pathlib
from PIL import Image
from playwright.sync_api import sync_playwright

src = pathlib.Path(__file__).resolve().parent
out = {"cover": "home/cover", "imprint": "home/p1", "letter": "home/p2", "toc": "home/p3",
       "iv": "home/p4", "quote": "home/p5", "drop": "home/p6", "back": "home/back", "magback": "mag-back"}

with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get("CHROME") or None)
    pg = b.new_page(viewport={"width": 900, "height": 1200}, device_scale_factor=1.5)
    pg.goto((src / "pages.html").as_uri())
    pg.wait_for_load_state("networkidle")
    pg.evaluate("document.fonts.ready")
    for sel, name in out.items():
        png = pg.locator("#" + sel).screenshot()
        im = Image.open(io.BytesIO(png)).convert("RGB").resize((1241, 1754), Image.LANCZOS)
        im.save(src.parent.parent / f"{name}.webp", quality=86, method=5)
        print(name)
    b.close()
