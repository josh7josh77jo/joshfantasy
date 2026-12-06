"""Headless UI test: opens every page of the site against an in-memory stand-in database (tests/mock_supabase.js)
and fails on any script error. Screenshots go to tests/shots/. Run: python3 tests/ui_test.py"""
import os, sys
from playwright.sync_api import sync_playwright
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MOCK = open(os.path.join(ROOT, 'tests', 'mock_supabase.js')).read()
OUT = os.path.join(ROOT, 'tests', 'shots'); os.makedirs(OUT, exist_ok=True)
pages = sys.argv[1:] or ['#/', '#/leagues', '#/create', '#/find', '#/join/ABC12C', '#/games', '#/games/bid', '#/games/bid/1', '#/games/bid/2', '#/games/pickem', '#/shop', '#/players', '#/account',
  '#/l/A/home', '#/l/A/matchup', '#/l/A/schedule', '#/l/A/team', '#/l/A/players', '#/l/A/trades', '#/l/A/settings', '#/l/A/draft',
  '#/l/B/draft', '#/l/B/home', '#/l/C/home', '#/l/C/settings', '#/l/D/draft']
errs = []
with sync_playwright() as p:
    b = p.chromium.launch()
    pg = b.new_page(viewport={'width': 1500, 'height': 1000})
    pg.on('pageerror', lambda e: errs.append(('pageerror', pg.url, str(e))))
    pg.on('console', lambda m: m.type == 'error' and not 'Failed to load resource' in m.text and errs.append(('console', pg.url, m.text)))
    def route(r):
        u = r.request.url
        if 'supabase-js' in u: return r.fulfill(body=MOCK, content_type='application/javascript')
        if u.startswith('file://'): return r.continue_()
        return r.abort()
    pg.route('**/*', route)
    pg.goto('file://' + ROOT + '/index.html')
    pg.wait_for_timeout(800)
    for h in pages:
        pg.evaluate(f"location.hash={h!r}")
        pg.wait_for_timeout(700)
        name = h.replace('#/', '').replace('/', '_') or 'home'
        pg.screenshot(path=f'{OUT}/{name}.png', full_page=True)
        txt = pg.inner_text('#view')[:int(__import__('os').environ.get('TXT','160'))].replace('\n', ' | ')
        print(f'{h:22} {txt}')
    b.close()
print('ERRORS:', errs if errs else 'none')
sys.exit(1 if errs else 0)
