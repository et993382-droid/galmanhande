#!/usr/bin/env python3
"""OG 이미지(1200×630) 렌더 — 측정 주 2026-53 기준.
실행: python3 scripts/render-og.py  → public/og-image.png
"""
import pathlib
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "public" / "og-image.png"
CHROME = "/workspace/.cache/pw/chromium_headless_shell-1259/chrome-headless-shell-linux64/chrome-headless-shell"

HTML = """<!doctype html>
<html lang="ko"><head><meta charset="utf-8">
<link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: 1200px; height: 630px; background: #ffffff; }
  body { font-family: 'Pretendard Variable', Pretendard, 'Noto Sans CJK KR', 'Noto Sans KR', sans-serif;
         color: #111827; padding: 46px 56px; display: flex; flex-direction: column; letter-spacing: -0.02em; }
  .top { display: flex; align-items: center; justify-content: space-between; }
  .brand { font-size: 42px; font-weight: 800; letter-spacing: -0.04em; }
  .tag { font-size: 19px; font-weight: 700; color: #1d4ed8; background: #eff6ff; border: 1.5px solid #bfdbfe; border-radius: 8px; padding: 7px 14px; }
  .headline { margin-top: 26px; font-size: 56px; font-weight: 800; line-height: 1.18; letter-spacing: -0.045em; }
  .headline em { font-style: normal; color: #0f172a; }
  .sub { margin-top: 12px; font-size: 23px; font-weight: 600; color: #4b5563; line-height: 1.4; }
  .card { margin-top: 26px; border: 1.5px solid #e5e7eb; border-radius: 18px; padding: 20px 26px; background: #f9fafb; }
  .who { font-size: 19px; font-weight: 700; color: #6b7280; margin-bottom: 10px; }
  .row { display: flex; align-items: center; gap: 16px; padding: 9px 0; border-top: 1.5px solid #e5e7eb; }
  .row:first-of-type { border-top: none; }
  .key { width: 48px; height: 0; border-top: 5px solid #2563eb; border-radius: 3px; }
  .key.ai { border-top: 5px dotted #c2410c; }
  .name { font-size: 25px; font-weight: 700; color: #374151; }
  .val { margin-left: auto; font-size: 31px; font-weight: 800; color: #111827; white-space: nowrap; }
  .diff { margin-top: 8px; font-size: 20px; font-weight: 600; color: #6b7280; padding-left: 2px; }
  .diff b { color: #111827; }
  .foot { margin-top: auto; display: flex; justify-content: space-between; align-items: center; font-size: 18px; font-weight: 600; color: #6b7280; border-top: 1.5px solid #e5e7eb; padding-top: 14px; }
  .foot b { color: #1d4ed8; }
</style></head>
<body>
  <div class="top"><div class="brand">갈만한데</div><div class="tag">측정 주 2026-53 · 출처: GenRank.com</div></div>
  <div class="headline">서울 인기 코스 vs <em>내 동네 동선</em>을<br>같은 출발지에서 나란히.</div>
  <div class="sub">금요일 밤 9시, 내일 갈 곳 정하는 부모님을 위한 출발지 기준 주말 코스 비교</div>
  <div class="card">
    <div class="who">상도동 출발 · 아이랑 · 유치·초등저 (5~9세)</div>
    <div class="row"><span class="key"></span><span class="name">내 동네 동선</span><span class="val">4.6km · 27분</span></div>
    <div class="row"><span class="key ai"></span><span class="name">서울 인기 코스</span><span class="val">18km · 1시간 3분</span></div>
    <div class="diff">같은 출발지 기준 <b>36분 · 13km</b> 짧습니다 (편도 추정)</div>
  </div>
  <div class="foot"><span>GenRank 가중 코스 선택 · 데이터 발견 4건 · 캘린더(.ics) · 길찾기</span><span><b>GenRank.com</b> 2026-53</span></div>
</body></html>"""

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=CHROME, args=["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage"])
    page = browser.new_page(viewport={"width": 1200, "height": 630}, device_scale_factor=1)
    page.set_content(HTML, wait_until="networkidle")
    page.evaluate("document.fonts.ready")
    page.wait_for_timeout(400)
    page.screenshot(path=str(OUT), clip={"x": 0, "y": 0, "width": 1200, "height": 630})
    browser.close()
print("wrote", OUT, OUT.stat().st_size)
