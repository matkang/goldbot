# 오토 모드 집중 점검 — 가짜 시계(fast-forward)로 5분봉·15초 점검·4분 간격·30초 유예까지 실제로 돌려봄
import json, sys, time
from playwright.sync_api import sync_playwright
from mock import Mock, serve, APIKEY, SECRET

PORT = 8147
URL = f'http://127.0.0.1:{PORT}/'
srv = serve(PORT)
results = []
def check(name, ok, detail=''):
    results.append((name, bool(ok), detail))
    print(('PASS ' if ok else 'FAIL ') + name + (f'  — {detail}' if detail else ''), flush=True)

IDB = "k => new Promise(r=>{const q=indexedDB.open('bytedesk');q.onsuccess=()=>{const g=q.result.transaction('kv').objectStore('kv').get(k);g.onsuccess=()=>r(g.result===undefined?null:g.result)}})"
PUT = "([k,v]) => new Promise(r=>{const q=indexedDB.open('bytedesk',1);q.onupgradeneeded=()=>q.result.createObjectStore('kv');q.onsuccess=()=>{const tx=q.result.transaction('kv','readwrite');tx.objectStore('kv').put(v,k);tx.oncomplete=()=>r(true)}})"
def idb(pg, k): return pg.evaluate(IDB, k)
def put(pg, k, v): pg.evaluate(PUT, [k, v])
def logs(pg): return [l['text'] for l in (idb(pg, 'logs') or [])]
def ppos(pg, sym='BTCUSDT'): return (idb(pg, 'paper') or {'pos': {}})['pos'].get(sym)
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
    ctx.add_init_script("localStorage.setItem('guideSeen','1');localStorage.setItem('testNoAlert','1');localStorage.setItem('ibClosed','true');" + extra_init)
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
        a = {**{'source': 'rule', 'follow': 'off', 'symbols': ['BTCUSDT'], 'maxSymbols': 3, 'lev': 20, 'firstPct': 10, 'tpPct': 10, 'maxTrades': 20, 'hours': 12, 'skipWeak': False, 'btcAlign': False, 'officeConfirm': 1, 'officeMinConf': 50, 'autoSl': True, 'slAfterStage': 4, 'slDistPct': 90, 'rsiLow': 30, 'rsiHigh': 70, 'maxMovePct': 1,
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

def signal_bar(m, sym='BTCUSDT'):
    last = m.bars[-1][4]; c = last + 4200
    m.price(sym, c); m.bar(sym, last, c, h=c + 10, l=last - 10)
    return c

def push(m, pg, price, sym='BTCUSDT'):
    m.price(sym, price); pg.wait_for_timeout(300); m.bar(sym, price + 3, price); pg.wait_for_timeout(1500)

def txt(pg, sel): return pg.inner_text(sel) if pg.query_selector(sel) else ''
with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=__import__('mock').CHROME_PATH, args=['--no-sandbox'])
    # 기본 기준(65% · 2번 연속) — 회의만
    m, ctx, pg, errs = setup(b, {'auto': {'source': 'office', 'tf': '5', 'maxTrades': 10, 'follow': 'off', 'officeConfirm': 2, 'officeMinConf': 65}}, bear=True)
    check('G0 오토 설명에 회의 기준 표시', '회의 확신 65%↑·2번 연속' in txt(pg, '#autocard'), txt(pg, '#autocard')[:200])
    pg.click('[data-act=autostart]'); pg.wait_for_timeout(300); sh = txt(pg, '#sheet'); pg.click('#sheet [data-r="0"]'); pg.wait_for_timeout(400)
    check('G0b 서버 연결 안 됨 → 켜기 안내에 이 기기가 판단(화면 켜져 있을 때만)', '이 기기가 판단해요' in sh and '회의 판정이 나오면' in sh, sh[:300])
    start_auto(pg)
    cur = m.last(); m.bar('BTCUSDT', cur + 3, cur); pg.wait_for_timeout(4000)
    check('G1 첫 SHORT 판정 → 아직 진입 안 함(1/2번)', not ppos(pg) and any('판정 1/2번' in l for l in logs(pg)), str(logs(pg)[:3]))
    ff(pg, 5 * 60); cur = m.last(); m.bar('BTCUSDT', cur + 3, cur); pg.wait_for_timeout(4000)
    p = ppos(pg); tags = idb(pg, 'tags') or []
    check('G2 다음 회의도 SHORT → 진입', p and p['side'] == 'short', str(logs(pg)[:3]))
    check('G3 진입 기록에 확신도·연속 횟수 저장', tags and tags[-1].get('src') == 'office' and tags[-1].get('conf') and tags[-1].get('votes') == 2, json.dumps(tags[-1:]))
    check('G3b 진입 뒤 연속 판정 기록은 지움', not (idb(pg, 'run').get('ovote') or {}).get('BTCUSDT'), json.dumps(idb(pg, 'run').get('ovote')))
    m.price('BTCUSDT', round(p['tp'] - 5, 1)); pg.wait_for_timeout(1200); ff(pg, 50)
    check('G4 익절로 종료', not ppos(pg))
    pg.click('[data-act=autostop]'); pg.wait_for_timeout(500)
    pg.click('[data-mode=office]'); pg.wait_for_timeout(2500)
    row = txt(pg, '#res')
    check('G5 거래 결과 줄에 확신도 표시', '확신' in row and '%' in row, row[:160])
    ctx.close()
    # 확신도 기준을 높이면(95%) 진입 안 함
    m, ctx, pg, errs2 = setup(b, {'auto': {'source': 'office', 'tf': '5', 'maxTrades': 10, 'follow': 'off', 'officeConfirm': 1, 'officeMinConf': 95}}, bear=True)
    start_auto(pg)
    cur = m.last(); m.bar('BTCUSDT', cur + 3, cur); pg.wait_for_timeout(4000)
    check('G6 확신도가 기준 미만이면 진입 안 함 + 이유 기록', not ppos(pg) and any('라 진입 안 함(진입은 95% 이상)' in l for l in logs(pg)), str(logs(pg)[:3]))
    # 설정 화면에 두 칸
    pg.goto(URL + '#auto'); pg.wait_for_timeout(1200)
    check('G7 설정에 회의 진입 확신도·연속 판정 칸', pg.query_selector('#f-oconf') is not None and pg.query_selector('#f-ocnt') is not None)
    check('G8 오류 없음', not errs and not errs2, str((errs + errs2)[:2]))
    b.close()
srv.shutdown()
n = len(results); ok = sum(1 for r in results if r[1])
print(f'총 {n}개 중 통과 {ok}개, 실패 {n - ok}개')
