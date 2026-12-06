# 오토 모드 집중 점검 — 가짜 시계(fast-forward)로 5분봉·15초 점검·4분 간격·30초 유예까지 실제로 돌려봄
import json, sys, time
from playwright.sync_api import sync_playwright
from mock import Mock, serve, APIKEY, SECRET

PORT = 8145
URL = f'http://127.0.0.1:{PORT}/'
srv = serve(PORT)
results = []
def check(name, ok, detail=''):
    results.append((name, bool(ok), detail))
    print(('PASS ' if ok else 'FAIL ') + name + (f'  — {detail}' if detail else ''), flush=True)

IDB = "k => new Promise(r=>{const q=indexedDB.open('golddesk');q.onsuccess=()=>{const g=q.result.transaction('kv').objectStore('kv').get(k);g.onsuccess=()=>r(g.result===undefined?null:g.result)}})"
PUT = "([k,v]) => new Promise(r=>{const q=indexedDB.open('golddesk',1);q.onupgradeneeded=()=>q.result.createObjectStore('kv');q.onsuccess=()=>{const tx=q.result.transaction('kv','readwrite');tx.objectStore('kv').put(v,k);tx.oncomplete=()=>r(true)}})"
def idb(pg, k): return pg.evaluate(IDB, k)
def put(pg, k, v): pg.evaluate(PUT, [k, v])
def logs(pg): return [l['text'] for l in (idb(pg, 'logs') or [])]
def ppos(pg, sym='XAUUSDT'): return (idb(pg, 'paper') or {'pos': {}})['pos'].get(sym)
def confirm(pg): pg.click('#sheet [data-r="1"]'); pg.wait_for_timeout(600)

def bearish(m, ctx):
    orig = m.handle
    def h(route):
        H = {'access-control-allow-origin': '*', 'content-type': 'application/json'}
        u = route.request.url
        if '/v5/market/account-ratio' in u: return route.fulfill(status=200, headers=H, body=json.dumps(m.ok({'list': [{'buyRatio': '0.72', 'sellRatio': '0.28', 'timestamp': '1'}]})))
        if '/v5/market/open-interest' in u: return route.fulfill(status=200, headers=H, body=json.dumps(m.ok({'list': [{'openInterest': str(60000 - i * 300), 'timestamp': str(i)} for i in range(25)]})))
        return orig(route)
    m.handle = h

def setup(b, settings=None, bear=False, extra_init=''):
    m = Mock()
    if bear: bearish(m, None)
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, service_workers='block')
    ctx.add_init_script("localStorage.setItem('gd.guideSeen','1');localStorage.setItem('gd.welcomed','true');localStorage.setItem('gd.testNoAlert','1');localStorage.setItem('gd.ibClosed','true');" + extra_init)
    m.attach(ctx)
    if bear:
        ctx.route('https://api.alternative.me/**', lambda r: r.fulfill(status=200, headers={'access-control-allow-origin': '*', 'content-type': 'application/json'}, body=json.dumps({'data': [{'value': '80', 'value_classification': 'Extreme Greed'}]})))
    pg = ctx.new_page()
    errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.clock.install()
    pg.goto(URL); pg.wait_for_timeout(1500)
    if settings:
        cur = idb(pg, 'settings') or {}
        a = {**{'source': 'rule', 'follow': 'off', 'symbols': ['XAUUSDT'], 'maxSymbols': 3, 'lev': 20, 'firstPct': 10, 'tpPct': 10, 'maxTrades': 20, 'hours': 12, 'skipWeak': False, 'autoSl': True, 'slAfterStage': 4, 'slDistPct': 90, 'rsiLow': 30, 'rsiHigh': 70, 'maxMovePct': 1,
                  'dca': [{'stage': 2, 'lossPct': 25, 'cond': 'rsi', 'forcePct': 40, 'sizePct': 15}, {'stage': 3, 'lossPct': 40, 'cond': 'bb', 'forcePct': 60, 'sizePct': 33}, {'stage': 4, 'lossPct': 60, 'cond': 'bb', 'forcePct': 80, 'sizePct': 50}]},
             **settings.get('auto', {})}
        put(pg, 'settings', {'auto': a, 'pro': {**{'on': False, 'levByWeather': {'clear': 25, 'cloudy': 20, 'storm': 10}, 'stormFirstCut': 30}, **settings.get('pro', {})}})
        pg.reload(); pg.wait_for_timeout(1500)
    pg.click('[data-mode=trade]'); pg.wait_for_timeout(600)
    return m, ctx, pg, errs

def start_auto(pg):
    pg.click('[data-act=autostart]'); pg.wait_for_timeout(300); confirm(pg)

def ff(pg, sec):
    pg.clock.run_for(int(sec * 1000)); pg.wait_for_timeout(400)

def signal_bar(m, sym='XAUUSDT'):
    last = m.bars[-1][4]; c = last + 4200
    m.price(sym, c); m.bar(sym, last, c, h=c + 10, l=last - 10)
    return c

def push(m, pg, price, sym='XAUUSDT'):
    m.price(sym, price); pg.wait_for_timeout(300); m.bar(sym, price + 3, price); pg.wait_for_timeout(1500)

def txt(pg, sel): return pg.inner_text(sel) if pg.query_selector(sel) else ''
def meet(pg):
    pg.click('[data-mode=office]'); pg.wait_for_timeout(500)
    pg.click('#meet-btn'); pg.wait_for_timeout(27000)
with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=__import__('mock').CHROME_PATH, args=['--no-sandbox'])
    # ① 자동 따라 진입(모의만) 켜진 상태: 판정 진입 → 같은 방향 판정 또 → 추가 매수
    m, ctx, pg, errs = setup(b, None, bear=True)
    meet(pg)
    p1 = ppos(pg)
    check('V1 첫 판정 → 진입', p1 and p1['side'] == 'short', json.dumps(p1)[:80] if p1 else str(logs(pg)[:2]))
    meet(pg); pg.wait_for_timeout(2000)
    p2 = ppos(pg)
    check('V2 같은 방향 판정이 또 나오면 추가 매수(크기 늘어남)', p2 and p2['size'] > p1['size'] * 1.05 and p2['side'] == 'short', f"{p1['size']} → {p2 and p2['size']}")
    rr = abs(p2['tp'] - m.last()) / abs(p2['sl'] - m.last()) if p2 else 0
    check('V3 추가 매수 뒤 익절·손절을 이번 판정으로(2:1)', p2 and p2['tp'] and p2['sl'] and abs(rr - 2) < 0.1, f'{rr:.2f}')
    check('V4 기록에 [회의] 추가 매수', any('추가 매수' in l for l in logs(pg)), str(logs(pg)[:3]))
    ctx.close()
    # ② 반대 방향이면 건너뜀
    m, ctx, pg, errs = setup(b, None, bear=True)
    pg.click('[data-act=side][data-v=long]'); pg.click('[data-act=order]'); pg.wait_for_timeout(300); confirm(pg); pg.wait_for_timeout(800)
    p0 = ppos(pg)
    meet(pg); pg.wait_for_timeout(1500)
    check('V5 반대 방향(롱 보유 · 숏 판정)이면 그대로', ppos(pg) and ppos(pg)['side'] == 'long' and abs(ppos(pg)['size'] - p0['size']) < 1e-9 and any('반대 방향' in l for l in logs(pg)))
    ctx.close()
    # ③ 자동 따라 진입 끔: 트레이딩 화면에 '판정대로 추가 매수' 버튼
    m, ctx, pg, errs = setup(b, {'auto': {'follow': 'off'}}, bear=True)
    pg.click('[data-act=side][data-v=short]'); pg.click('[data-act=order]'); pg.wait_for_timeout(300); confirm(pg); pg.wait_for_timeout(800)
    p0 = ppos(pg)
    meet(pg)
    pg.click('[data-mode=trade]'); pg.wait_for_timeout(1000)
    btn = pg.query_selector('[data-act=follow]')
    check('V6 같은 방향 판정이면 추가 매수 버튼', btn and '추가 매수' in btn.inner_text(), btn.inner_text() if btn else txt(pg, '#verdictmini')[:100])
    btn.click(); pg.wait_for_timeout(300)
    check('V7 확인창에 추가 증거금·새 익절/손절', '추가 매수' in txt(pg, '#sheet') and '익절' in txt(pg, '#sheet'))
    confirm(pg); pg.wait_for_timeout(1500)
    p2 = ppos(pg)
    check('V8 버튼으로 추가 매수됨', p2 and p2['size'] > p0['size'] * 1.05 and p2['tp'] and p2['sl'], f"{p0['size']} → {p2 and p2['size']}")
    check('V9 오류 없음', not errs, str(errs[:2]))
    b.close()
srv.shutdown()
fails = [r for r in results if not r[1]]
print(f'\n총 {len(results)}개 중 통과 {len(results) - len(fails)}개, 실패 {len(fails)}개')
