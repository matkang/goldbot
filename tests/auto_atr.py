# 오토 모드 집중 점검 — 가짜 시계(fast-forward)로 5분봉·15초 점검·4분 간격·30초 유예까지 실제로 돌려봄
import json, sys, time
from playwright.sync_api import sync_playwright
from mock import Mock, serve, APIKEY, SECRET

PORT = 8142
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
    m, ctx, pg, errs = setup(b, {'auto': {'exit': 'atr', 'slAtr': 1.5, 'tpAtr': 3, 'riskPct': 1, 'lev': 10}})
    check('R0 오토 카드에 ATR 방식 요약', 'ATR' in pg.inner_text('#autocard') and '1회 위험 1%' in pg.inner_text('#autocard'), pg.inner_text('#autocard')[:120])
    bal0 = idb(pg, 'paper')['balance']
    start_auto(pg)
    signal_bar(m); pg.wait_for_timeout(2500)
    p = ppos(pg)
    ok = p and p['tp'] and p['sl'] and abs((p['tp'] - p['avg']) / (p['avg'] - p['sl']) - 2) < 0.02
    check('R1 진입: 익절 3 ATR · 손절 1.5 ATR (2:1)', ok, json.dumps({k: p[k] for k in ['avg', 'tp', 'sl', 'size']}) if p else '')
    risk = (p['avg'] - p['sl']) * p['size']
    check('R2 손절 나면 잃는 돈 ≈ 잔고 1%', abs(risk / bal0 * 100 - 1) < 0.05, f'{risk:.2f} / {bal0:.2f}')
    run = idb(pg, 'run')['trades']['XAUUSDT']
    check('R3 매매 기록에 익절·손절 가격 저장', run.get('sl') and run.get('tp'))
    mid = round(p['avg'] - (p['avg'] - p['sl']) * 0.8, 1)
    ff(pg, 5 * 60); push(m, pg, mid)
    check('R4 손실이 커져도 물타기 안 함', idb(pg, 'run')['trades']['XAUUSDT']['stage'] == 1 and abs(ppos(pg)['size'] - p['size']) < 1e-9)
    m.price('XAUUSDT', round(p['sl'] - 5, 1)); pg.wait_for_timeout(1500)
    st = idb(pg, 'paper')
    h = st['hist'][0] if st['hist'] else {}
    check('R5 손절 체결 → 약 1% + 수수료만 잃음', 'XAUUSDT' not in st['pos'] and h.get('reason') == '손절' and -1.3 < h['pnl'] / bal0 * 100 < -0.9, f"{h.get('pnl', 0):.2f}")
    ff(pg, 50)
    check('R6 종료 처리 1회', idb(pg, 'run')['count'] == 1)
    check('R7 오류 없음', not errs, str(errs[:2]))
    ctx.close()
    # 1시간 흐름이 필요한 규칙이면 1시간봉을 받아 봄
    m, ctx, pg, errs = setup(b, {'auto': {'rule': 'rsibb_htf', 'exit': 'atr'}})
    m.kline_iv = []
    start_auto(pg); signal_bar(m); pg.wait_for_timeout(2500)
    check('R8 추세 규칙: 1시간봉을 받아 큰 흐름 판단', '60' in (m.kline_iv or []), str(m.kline_iv[-4:]))
    check('R9 오류 없음', not errs, str(errs[:2]))
    b.close()
srv.shutdown()
fails = [r for r in results if not r[1]]
print(f'\n총 {len(results)}개 중 통과 {len(results) - len(fails)}개, 실패 {len(fails)}개')
