# 오토 모드 집중 점검 — 가짜 시계(fast-forward)로 5분봉·15초 점검·4분 간격·30초 유예까지 실제로 돌려봄
import json, sys, time
from playwright.sync_api import sync_playwright
from mock import Mock, serve, APIKEY, SECRET

PORT = 8141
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
        a = {**{'source': 'rule', 'follow': 'off', 'symbols': ['XAUUSDT'], 'maxSymbols': 3, 'lev': 20, 'firstPct': 10, 'tpPct': 10, 'maxTrades': 20, 'hours': 12, 'skipWeak': False, 'btcAlign': False, 'autoSl': True, 'slAfterStage': 4, 'slDistPct': 90, 'rsiLow': 30, 'rsiHigh': 70, 'maxMovePct': 1,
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

with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=__import__('mock').CHROME_PATH, args=['--no-sandbox'])
    # ── 10. 손절 30% → 진입 때 손절 걸림 → 닿으면 손절 ──
    m, ctx, pg, errs = setup(b, {'auto': {'slPct': 30}})
    start_auto(pg)
    signal_bar(m); pg.wait_for_timeout(2000)
    p = ppos(pg)
    exp = p['avg'] * (1 - 0.30 / 20) if p else 0
    check('10-1 진입하자마자 손절(증거금 -30%) 걸림', p and abs(p['sl'] - exp) < 1, f"sl {p['sl'] if p else ''} 기대 {exp:.1f}")
    check('10-2 오토 카드에 손절 30% 표시', '손절 30%' in pg.inner_text('#autocard'))
    m.price('XAUUSDT', round(p['sl'] - 3, 1)); pg.wait_for_timeout(1200)
    st = idb(pg, 'paper')
    check('10-3 손절가 닿으면 손절(약 -30%)', 'XAUUSDT' not in st['pos'] and st['hist'][0]['reason'] == '손절' and -35 < st['hist'][0]['roe'] < -28, f"{st['hist'][0]['roe']:.1f}%" if st['hist'] else '')
    ff(pg, 50)
    check('10-4 종료 1회 처리', idb(pg, 'run')['count'] == 1)
    check('10-5 오류 없음', not errs, str(errs[:2]))
    ctx.close()
    # ── 11. 손절 60% + 물타기: 평단 바뀌면 손절 다시 계산 ──
    m, ctx, pg, errs = setup(b, {'auto': {'slPct': 60}})
    start_auto(pg)
    signal_bar(m); pg.wait_for_timeout(2000)
    p1 = ppos(pg)
    ff(pg, 4 * 60 + 5)
    push(m, pg, round(p1['avg'] * (1 - 0.45 / 20), 1))
    p2 = ppos(pg)
    exp2 = p2['avg'] * (1 - 0.60 / 20) if p2 else 0
    check('11-1 2차 물타기 뒤 손절을 새 평단 기준으로', p2 and idb(pg, 'run')['trades']['XAUUSDT']['stage'] == 2 and abs(p2['sl'] - exp2) < 1, f"sl {p2['sl'] if p2 else ''} 기대 {exp2:.1f}")
    ctx.close()
    # ── 12. 손절 % + 자동 손절(1차부터) 둘 다 → 더 빨리 끊는 쪽 ──
    m, ctx, pg, errs = setup(b, {'auto': {'slPct': 50, 'slAfterStage': 1}})
    start_auto(pg)
    signal_bar(m); pg.wait_for_timeout(2500)
    p = ppos(pg)
    fixed = p['avg'] * (1 - 0.5 / 20)
    liq = p['avg'] * (1 - (1 / 20 - 0.005))
    auto = p['avg'] + (liq - p['avg']) * 0.9
    check('12-1 둘 중 평단에 가까운 손절 사용', p and abs(p['sl'] - max(fixed, auto)) < 1, f"sl {p['sl']} (손절% {fixed:.1f} / 자동 {auto:.1f})")
    ctx.close()
    # ── 13. 손절 0 = 기존처럼(4차 전엔 손절 없음) ──
    m, ctx, pg, errs = setup(b, {'auto': {'slPct': 0}})
    start_auto(pg)
    signal_bar(m); pg.wait_for_timeout(2000)
    check('13-1 손절 0이면 진입 때 손절 없음', ppos(pg) and not ppos(pg)['sl'])
    ctx.close()
    b.close()
srv.shutdown()
fails = [r for r in results if not r[1]]
print(f'\n총 {len(results)}개 중 통과 {len(results) - len(fails)}개, 실패 {len(fails)}개')
