# 내 거래 결과 스크롤
import json
from playwright.sync_api import sync_playwright
from mock import Mock, serve
PORT = 8166; URL = f'http://127.0.0.1:{PORT}/'
srv = serve(PORT); ok_all = []
PUT = "([k,v]) => new Promise(r=>{const q=indexedDB.open('golddesk',1);q.onupgradeneeded=()=>q.result.createObjectStore('kv');q.onsuccess=()=>{const tx=q.result.transaction('kv','readwrite');tx.objectStore('kv').put(v,k);tx.oncomplete=()=>r(true)}})"
def check(n, ok, d=''): ok_all.append(ok); print(('PASS ' if ok else 'FAIL ') + n + (f'  — {d}' if d else ''))
with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=__import__('mock').CHROME_PATH, args=['--no-sandbox'])
    m = Mock(); ctx = b.new_context(viewport={'width': 390, 'height': 844}, service_workers='block')
    ctx.add_init_script("localStorage.setItem('gd.guideSeen','1');localStorage.setItem('gd.welcomed','true');localStorage.setItem('gd.ibClosed','true');localStorage.setItem('gd.testNoAlert','1');"); m.attach(ctx)
    pg = ctx.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(URL + 'manifest.webmanifest')
    hist = [{'symbol': 'XAUUSDT', 'side': 'long', 'lev': 20, 'entry': 100, 'avg': 100, 'exit': 101, 'qty': 1, 'pnl': (i % 3 - 1) * 10.0, 'roe': (i % 3 - 1) * 5.0, 'reason': '익절', 'openedAt': 1.79e12 + i, 'at': 1.79e12 + i * 1000, 'adds': 0} for i in range(80)]
    pg.evaluate(PUT, ['paper', {'start': 10000, 'balance': 10000, 'pos': {}, 'levs': {}, 'hist': hist, 'at': 1}])
    pg.goto(URL); pg.wait_for_timeout(2500)
    rows = len(pg.query_selector_all('#res .res-row4'))
    box = pg.eval_on_selector('#res .res-scroll', 'e => ({h: e.clientHeight, sh: e.scrollHeight, ov: getComputedStyle(e).overflowY})')
    check('R1 거래 80건 모두 목록에(30건 제한 없앰)', rows == 80, str(rows))
    check('R2 목록은 정해진 높이 안에서 스크롤', box['h'] <= 340 and box['sh'] > box['h'] * 3 and box['ov'] == 'auto', json.dumps(box))
    y0 = pg.evaluate('document.documentElement.scrollHeight')
    check('R3 화면 전체 길이가 거래 수만큼 늘지 않음', y0 < 3200, str(y0))
    pg.eval_on_selector('#res .res-scroll', 'e => e.scrollTop = 99999'); pg.wait_for_timeout(200)
    check('R4 맨 아래(1번 거래)까지 스크롤됨', pg.eval_on_selector('#res .res-scroll', 'e => e.scrollTop') > 0 and pg.is_visible('#res .res-row4:last-child'))
    check('R5 오류 없음', not errs, str(errs[:2]))
    b.close()
srv.shutdown()
print(f'\n총 {len(ok_all)}개 중 통과 {sum(ok_all)}개')
