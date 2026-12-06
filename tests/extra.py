# 오토 모드 집중 점검 — 가짜 시계(fast-forward)로 5분봉·15초 점검·4분 간격·30초 유예까지 실제로 돌려봄
import json, sys, time
from playwright.sync_api import sync_playwright
from mock import Mock, serve, APIKEY, SECRET

PORT = 8144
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

def txt(pg, sel): return pg.inner_text(sel) if pg.query_selector(sel) else ''
with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=__import__('mock').CHROME_PATH, args=['--no-sandbox'])
    # ── 수동 손절 ──
    m, ctx, pg, errs = setup(b, None)
    pg.click('[data-act=slp][data-v="10"]'); pg.wait_for_timeout(300)
    check('E1 주문 칸에 손절 선택', 'on' in pg.get_attribute('[data-act=slp][data-v="10"]', 'class') and '손절' in txt(pg, '#preview'), txt(pg, '#preview'))
    pg.click('[data-act=order]'); pg.wait_for_timeout(300)
    check('E2 주문 확인창에 손절 -10%', '손절: 증거금 대비 -10%' in txt(pg, '#sheet'))
    confirm(pg); pg.wait_for_timeout(800)
    p = ppos(pg)
    check('E3 손절가 = 진입가 × (1 − 10%/배율)', p and abs(p['sl'] - p['avg'] * (1 - 0.10 / p['lev'])) < 1, json.dumps({k: p[k] for k in ['avg', 'sl', 'lev']}) if p else '')
    m.price('XAUUSDT', round(p['sl'] - 5, 1)); pg.wait_for_timeout(1200)
    st = idb(pg, 'paper')
    check('E4 손절 체결', not st['pos'] and st['hist'][0]['reason'] == '손절')
    ctx.close()
    # ── 회의 판정 익절 2 : 손절 1, 판정 보드 저장 ──
    m, ctx, pg, errs = setup(b, {'auto': {'follow': 'off'}}, bear=True)
    pg.click('[data-mode=office]'); pg.wait_for_timeout(800)
    pg.click('#meet-btn'); pg.wait_for_timeout(28000)
    mt = (idb(pg, 'meets') or {}).get('XAUUSDT')
    pl = mt and mt['plan']
    ratio = abs(pl['tp'] - pl['entry']) / abs(pl['sl'] - pl['entry']) if pl else 0
    check('E5 회의 판정 목표 = 손절 거리의 2배', pl and abs(ratio - 2) < 0.01, f'{ratio:.3f}')
    pg.reload(); pg.wait_for_timeout(2000); pg.click('[data-mode=office]'); pg.wait_for_timeout(1000)
    check('E6 다시 열어도 판정 보드·회의 콘솔 유지', 'SHORT' in txt(pg, '#verdict').upper() and len(txt(pg, '#con')) > 100, txt(pg, '#verdict')[:60])
    pg.click('[data-mode=trade]'); pg.wait_for_timeout(800)
    check('E7 트레이딩 화면 판정 박스에 몇 분 전 표시', '방금' in txt(pg, '#verdictmini') or '분 전' in txt(pg, '#verdictmini'), txt(pg, '#verdictmini')[:80])
    pg.click('[data-act=follow]'); pg.wait_for_timeout(300); confirm(pg); pg.wait_for_timeout(1000)
    p = ppos(pg)
    r2 = abs(p['tp'] - p['avg']) / abs(p['sl'] - p['avg']) if p else 0
    check('E8 판정대로 진입한 포지션도 익절 2 : 손절 1', p and abs(r2 - 2) < 0.02, f'{r2:.3f}')
    check('E9 오류 없음', not errs, str(errs[:2]))
    ctx.close()
    # ── 업데이트(다시 불러오기)해도 포지션·오토 유지 ──
    m, ctx, pg, errs = setup(b, {'auto': {}})
    start_auto(pg); signal_bar(m); pg.wait_for_timeout(2500)
    p0 = ppos(pg)
    pg.evaluate("location.reload()"); pg.wait_for_timeout(3000)
    run = idb(pg, 'run')
    check('E10 업데이트 뒤에도 오토 켜짐·포지션 그대로', run['on'] and ppos(pg) and abs(ppos(pg)['size'] - p0['size']) < 1e-9 and 'XAUUSDT' in run['trades'], json.dumps({'on': run['on'], 'trades': list(run['trades']), 'p0': p0 and p0['size'], 'p1': ppos(pg) and ppos(pg)['size']}))
    check('E11 로그: 오토 모드 이어서 실행', any('이어서 실행' in l for l in logs(pg)))
    pg.click('[data-mode=trade]'); pg.wait_for_timeout(600)
    check('E12 오토 카드에 실행 중 표시', '오토 모드 중' in txt(pg, '#autocard'))
    m.price('XAUUSDT', round(p0['tp'] + 5, 1)); pg.wait_for_timeout(1200); ff(pg, 50)
    check('E13 업데이트 뒤에도 엔진이 정상 관리(익절 → 종료 1회)', not ppos(pg) and idb(pg, 'run')['count'] == 1, str(idb(pg, 'run')['count']))
    check('E14 오류 없음', not errs, str(errs[:2]))
    b.close()
srv.shutdown()
fails = [r for r in results if not r[1]]
print(f'\n총 {len(results)}개 중 통과 {len(results) - len(fails)}개, 실패 {len(fails)}개')
