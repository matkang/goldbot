# 칸 안 숫자가 '…' 없이 다 보이는지(폭 360·390) + 숫자 바뀔 때 흔들림 없는지
import sys
from playwright.sync_api import sync_playwright
from mock import Mock, serve
PORT = 8178; URL = f'http://127.0.0.1:{PORT}/'
srv = serve(PORT); res = []
def check(n, ok, d=''): res.append(ok); print(('PASS ' if ok else 'FAIL ') + n + (f'  — {d}' if d else ''), flush=True)
SYMS = ['XAUUSDT', 'XAGUSDT', 'CLUSDT']
PUT = "([k,v]) => new Promise(r=>{const q=indexedDB.open('golddesk',1);q.onupgradeneeded=()=>q.result.createObjectStore('kv');q.onsuccess=()=>{const tx=q.result.transaction('kv','readwrite');tx.objectStore('kv').put(v,k);tx.oncomplete=()=>r(true)}})"
SEL = '.vb-cell b, .bc-grid b, .pc b, .pc.now em, .pnl-row b, .roe-big span, .roe-big b, .pb-row b, .pb-row .pb-u, .pb-row .pb-s'
OVER = "(sel) => [...document.querySelectorAll(sel)].filter(e => e.offsetParent && e.clientWidth && (()=>{const r=document.createRange();r.selectNodeContents(e);const cs=getComputedStyle(e);return r.getBoundingClientRect().width > e.clientWidth-parseFloat(cs.paddingLeft)-parseFloat(cs.paddingRight)+0.01})()).map(e => e.className + ':' + e.textContent + ' ' + e.scrollWidth + '>' + e.clientWidth)"
HT = "(sel) => [...document.querySelectorAll(sel)].filter(e => e.offsetParent).map(e => Math.round(e.getBoundingClientRect().height))"
base = {'XAUUSDT': 53547.85, 'XAGUSDT': 1555.37, 'CLUSDT': 66.123}
for width in [int(x) for x in sys.argv[1:]] or [360, 390]:
    with sync_playwright() as pw:
        b = pw.chromium.launch(executable_path=__import__('mock').CHROME_PATH, args=['--no-sandbox'])
        m = Mock(); ctx = b.new_context(viewport={'width': width, 'height': 900}, service_workers='block')
        ctx.add_init_script("localStorage.setItem('gd.guideSeen','1');localStorage.setItem('gd.welcomed','true');localStorage.setItem('gd.ibClosed','true');localStorage.setItem('gd.testNoAlert','1');"); m.attach(ctx)
        pg = ctx.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.goto(URL + 'manifest.webmanifest')
        pos = {s: {'side': 'short', 'size': 8000 / base[s], 'avg': base[s] * 1.0013, 'firstAvg': base[s], 'lev': 10, 'tp': round(base[s] * 0.9342, 6), 'sl': round(base[s] * 1.0329, 6), 'realized': 0, 'exitValue': 0, 'exitQty': 0, 'openedAt': 1.79e12, 'adds': 0, 'maxSize': 1, 'maxMargin': 800} for s in SYMS}
        pg.evaluate(PUT, ['paper', {'start': 1000000, 'balance': 1012345.67, 'pos': pos, 'levs': {}, 'hist': [], 'at': 1}])
        pg.goto(URL); pg.wait_for_timeout(2500)
        for panel in ['office', 'trade']:
            pg.click(f'[data-mode={panel}]'); pg.wait_for_timeout(1500)
            hs = []
            for f in [1.0, 0.93, 1.0467, 0.999]:
                for s in SYMS: m.price(s, round(base[s] * f, 6))
                pg.wait_for_timeout(1300)
                ov = pg.evaluate(OVER, SEL); hs.append(pg.evaluate(HT, SEL))
                check(f'{width}px {panel} 가격×{f}: 잘린 칸 없음', not ov, str(ov[:4]))
            hs2 = [h for h in hs if len(h) == len(hs[-1])]
            check(f'{width}px {panel} 칸 높이 그대로', all(h == hs2[0] for h in hs2), str(hs2))
            print('   줄인 칸:', pg.evaluate("(sel) => [...document.querySelectorAll(sel)].filter(e => e.style.fontSize).map(e => e.className + ' ' + e.textContent.trim() + ' ' + e.style.fontSize)", SEL))
            n = pg.evaluate(f"() => document.querySelectorAll('{SEL}').length")
            print(f'   ({panel} 확인한 칸 {n}개)')
        # 사무실 이름표: 대표실 고양이는 책상 앞 금색 'CEO' 명패 · '대표실' 칸 · 이름표끼리 안 겹침
        pg.click('[data-mode=office]'); pg.wait_for_timeout(800)
        tg = pg.evaluate("() => [...document.querySelectorAll('.office-wrap .ov.tag, .office-wrap .ov.zone')].map(e => { const r = e.getBoundingClientRect(); return [e.textContent.trim(), r.left, r.right, r.top, r.bottom, e.className]; })")
        plate = [t for t in tg if 'plate' in t[5]]
        check(f'{width}px 대표실 고양이 = 금색 CEO 명패 · ◆ 대표실 ◆ 칸', len(plate) == 1 and plate[0][0] == 'CEO' and any(t[0] == '◆ 대표실 ◆' for t in tg) and not any('Boss' in t[0] for t in tg), str(plate))
        # 이름표끼리 + 새로 넣은 CEO 명패·대표실 칸은 아무것과도(다른 칸 이름이 이름표 바로 밑에 붙는 건 예전부터 그대로)
        hit = lambda a, c: a[1] < c[2] - 0.5 and c[1] < a[2] - 0.5 and a[3] < c[4] - 0.5 and c[3] < a[4] - 0.5
        new = lambda t: 'plate' in t[5] or t[0] == '◆ 대표실 ◆'
        ov = [(a[0], c[0]) for i, a in enumerate(tg) for c in tg[i + 1:] if hit(a, c) and (new(a) or new(c) or ('tag' in a[5] and 'tag' in c[5]))]
        check(f'{width}px 사무실 이름표끼리·CEO 명패·대표실 칸 안 겹침', not ov, str(ov[:3]))
        check(f'{width}px 오류 없음', not errs, str(errs[:2]))
        b.close()
srv.shutdown()
print(f'\n총 {len(res)}개 중 통과 {sum(res)}개')
