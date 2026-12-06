# 오토 탭 잠금: 다른 곳(다른 기기·서버·다른 창)에서 오토가 꺼져도 이 탭이 다시 켤 수 있는지
import json, sys, time
from playwright.sync_api import sync_playwright
from mock import Mock, serve, APIKEY, SECRET

PORT = 8193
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
        a = {**{'source': 'rule', 'follow': 'off', 'symbols': ['XAUUSDT'], 'maxSymbols': 3, 'lev': 20, 'firstPct': 10, 'tpPct': 10, 'maxTrades': 20, 'hours': 12, 'skipWeak': False, 'btcAlign': False, 'officeConfirm': 1, 'officeMinConf': 50, 'autoSl': True, 'slAfterStage': 4, 'slDistPct': 90, 'rsiLow': 30, 'rsiHigh': 70, 'maxMovePct': 1,
                  'dca': [{'stage': 2, 'lossPct': 25, 'cond': 'rsi', 'forcePct': 40, 'sizePct': 15}, {'stage': 3, 'lossPct': 40, 'cond': 'bb', 'forcePct': 60, 'sizePct': 33}, {'stage': 4, 'lossPct': 60, 'cond': 'bb', 'forcePct': 80, 'sizePct': 50}]},
             **settings.get('auto', {})}
        a = {k: v for k, v in a.items() if v is not None}  # None = 저장 안 된 칸(기본값을 씀)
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

OFF = "() => import('/js/state.js').then(s => { s.S.run.on = false; return s.saveRun(); })"  # 다른 곳에서 꺼진 것처럼(engine.stop을 안 거침)
HELD = "() => navigator.locks.query().then(q => q.held.filter(l => l.name === 'golddesk-engine').length)"
def toast(pg): return pg.evaluate("() => [...document.querySelectorAll('.toast,#toast')].map(e => e.textContent).join(' | ')")

with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=__import__('mock').CHROME_PATH, args=['--no-sandbox'])
    m, ctx, pg, errs = setup(b, {'auto': {}})
    start_auto(pg)
    r = idb(pg, 'run') or {}
    check('L1 처음 켜기', r.get('on') is True, toast(pg))
    check('L2 켜져 있는 동안 잠금을 잡음', pg.evaluate(HELD) == 1)
    pg.evaluate(OFF); pg.wait_for_timeout(300)
    start_auto(pg)
    r = idb(pg, 'run') or {}
    check('L3 다른 곳에서 꺼진 뒤 바로 다시 켜짐', r.get('on') is True and '다른 탭' not in toast(pg), toast(pg))
    pg.evaluate(OFF); pg.wait_for_timeout(300)
    ff(pg, 16)
    check('L4 꺼진 걸 알면 15초 안에 잠금을 놓음', pg.evaluate(HELD) == 0)
    # 다른 창: 잠금을 놓았으니 새 창(같은 기기)에서도 켤 수 있음
    pg2 = ctx.new_page(); pg2.goto(pg.url.split('#')[0]); pg2.wait_for_timeout(1500)
    got = pg2.evaluate("() => navigator.locks.request('golddesk-engine', {ifAvailable: true}, l => !!l).then(String, e => 'err ' + e)"); check('L5 놓은 잠금은 다른 창이 잡을 수 있음', got == 'true', f'{got} · 잡힌 것 {pg2.evaluate(HELD)}')
    pg2.close()
    start_auto(pg)
    pg.click('[data-act=autostop]'); pg.wait_for_timeout(400)
    check('L6 직접 끄면 잠금을 놓음', pg.evaluate(HELD) == 0 and (idb(pg, 'run') or {}).get('on') is False)
    check('L7 오류 없음', not errs, str(errs[:2]))
    b.close()
srv.shutdown()
print(f"\n총 {len(results)}개 중 통과 {sum(1 for r in results if r[1])}개")
