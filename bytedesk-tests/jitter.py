# 숫자가 바뀔 때 화면이 들썩이는지(줄바꿈·높이·위치 변화) 찾기
import json, sys
from playwright.sync_api import sync_playwright
from mock import Mock, serve
PORT = 8173; URL = f'http://127.0.0.1:{PORT}/'
srv = serve(PORT)
SYMS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'XRPUSDT', 'DOGEUSDT']
PUT = "([k,v]) => new Promise(r=>{const q=indexedDB.open('bytedesk',1);q.onupgradeneeded=()=>q.result.createObjectStore('kv');q.onsuccess=()=>{const tx=q.result.transaction('kv','readwrite');tx.objectStore('kv').put(v,k);tx.oncomplete=()=>r(true)}})"
MEASURE = """(root) => { const out = {}; const els = document.querySelectorAll(root + ' *');
  let i = 0; for (const e of els) { const r = e.getBoundingClientRect(); if (!r.width || !r.height) continue;
    const key = (e.id ? '#' + e.id : '') + e.tagName + '.' + (e.className && e.className.baseVal === undefined ? String(e.className).split(' ')[0] : '') + ':' + (i++);
    out[key] = [Math.round(r.top), Math.round(r.height)]; } return out; }"""
def run(width):
    with sync_playwright() as pw:
        b = pw.chromium.launch(executable_path=__import__('mock').CHROME_PATH, args=['--no-sandbox'])
        m = Mock(); ctx = b.new_context(viewport={'width': width, 'height': 900}, service_workers='block')
        ctx.add_init_script("localStorage.setItem('guideSeen','1');localStorage.setItem('ibClosed','true');localStorage.setItem('testNoAlert','1');"); m.attach(ctx)
        pg = ctx.new_page()
        pg.goto(URL + 'manifest.webmanifest')
        base = {'BTCUSDT': 60000, 'ETHUSDT': 3000, 'SOLUSDT': 3000, 'XRPUSDT': 3000, 'DOGEUSDT': 3000}
        pos = {s: {'side': 'short', 'size': 1000 / base[s] * 10 / 10, 'avg': base[s], 'firstAvg': base[s], 'lev': 10, 'tp': 0, 'sl': 0, 'realized': 0, 'exitValue': 0, 'exitQty': 0, 'openedAt': 1.79e12, 'adds': 0, 'maxSize': 1, 'maxMargin': 100} for s in SYMS}
        for s in SYMS: pos[s]['size'] = 1000 / base[s]
        pg.evaluate(PUT, ['paper', {'start': 10000, 'balance': 10000, 'pos': pos, 'levs': {}, 'hist': [], 'at': 1}])
        pg.goto(URL); pg.wait_for_timeout(2500)
        issues = {}
        for panel, click in [('#panel-office', 'office'), ('#panel-trade', 'trade')]:
            pg.click(f'[data-mode={click}]'); pg.wait_for_timeout(1200)
            snaps = []
            # 손익 크기를 바꿔 가며(작은 수 ↔ 큰 수, +/-) 화면 재기
            for f in [1.0001, 0.93, 1.0267, 0.95, 1.07, 0.999, 0.9905]:
                for s in SYMS: m.price(s, round(base[s] * f * (1 if s != 'ETHUSDT' else (2 - f)), 4))
                pg.wait_for_timeout(1300)
                snaps.append(pg.evaluate(MEASURE, panel))
            keys = set(snaps[0])
            for k in keys:
                vals = [sn.get(k) for sn in snaps]
                if None in vals: continue
                hs = {v[1] for v in vals}; ts = {v[0] for v in vals}
                if len(hs) > 1 or len(ts) > 1:
                    issues.setdefault(panel, []).append((k, sorted(hs), sorted(ts)[:2] + (['…'] if len(ts) > 2 else [])))
        b.close()
        return issues
srv_w = [int(x) for x in sys.argv[1:]] or [375, 390, 430]
for w in srv_w:
    iss = run(w)
    print(f'== 폭 {w}px')
    for p, lst in iss.items():
        # 높이가 바뀐 것(줄바꿈)만 먼저
        hl = [x for x in lst if len(x[1]) > 1]
        print(f'  {p}: 높이 변함 {len(hl)}개 / 위치 변함 {len(lst)}개')
        for x in hl[:12]: print('   H', x)
srv.shutdown()
