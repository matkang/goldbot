# 오토 모드 집중 점검 — 가짜 시계(fast-forward)로 5분봉·15초 점검·4분 간격·30초 유예까지 실제로 돌려봄
import json, sys, time
from playwright.sync_api import sync_playwright
from mock import Mock, serve, APIKEY, SECRET

PORT = 8143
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
    m, ctx, pg, errs = setup(b, {'auto': {'source': 'both', 'tf': '5', 'officeTf': '5', 'maxTrades': 10, 'follow': 'off'}}, bear=True)
    check('B0 오토 카드 태그 규칙+회의', '규칙+회의' in txt(pg, '#autocard'))
    start_auto(pg)
    cur = m.last(); m.bar('XAUUSDT', cur + 3, cur); pg.wait_for_timeout(4000)
    p = ppos(pg); t = (idb(pg, 'run')['trades'] or {}).get('XAUUSDT', {})
    check('B1 규칙 신호 없을 때 회의 SHORT → 회의로 진입', p and p['side'] == 'short' and t.get('src') == 'office' and p['tp'] and p['sl'], json.dumps(t)[:120])
    tags = idb(pg, 'tags') or []
    check('B2 진입 기록에 회의 태그', tags and tags[-1]['src'] == 'office')
    pg.wait_for_timeout(1500)
    check('B3n 오토 회의 진입도 진입 알림(회의로 표시)', any(l.startswith('[알림] 금 숏 진입') and '회의' in l for l in logs(pg)), str([l for l in logs(pg) if l.startswith('[알림]')][:2]))
    check('B3 로그에 [회의] 표시', any(l.startswith('[회의]') and '진입' in l for l in logs(pg)), str(logs(pg)[:3]))
    m.price('XAUUSDT', round(p['tp'] - 5, 1)); pg.wait_for_timeout(1200); ff(pg, 50)
    check('B4 회의 매매 익절 → 종료', not ppos(pg) and idb(pg, 'run')['count'] == 1)
    m.price('XAUUSDT', round(m.last(), 1)); pg.wait_for_timeout(500)
    ff(pg, 5 * 60)
    signal_bar(m); pg.wait_for_timeout(4000)
    p = ppos(pg); t = (idb(pg, 'run')['trades'] or {}).get('XAUUSDT', {})
    check('B5 규칙 신호가 나면 규칙이 먼저 → 규칙으로 진입', p and p['side'] == 'long' and t.get('src') == 'rule', json.dumps(t)[:120] + str(logs(pg)[:3]))
    cur = m.last(); m.bar('XAUUSDT', cur + 3, cur); pg.wait_for_timeout(3000)
    check('B6 포지션 있으면 회의 SHORT가 나와도 안 들어감(한 코인 하나)', ppos(pg) and ppos(pg)['side'] == 'long')
    m.price('XAUUSDT', round(p['tp'] + 5, 1)); pg.wait_for_timeout(1200); ff(pg, 50)
    check('B7 규칙 매매 익절 → 종료 2회', not ppos(pg) and idb(pg, 'run')['count'] == 2, str(idb(pg, 'run')['count']))
    pg.click('[data-act=autostop]'); pg.wait_for_timeout(500)
    # 수동 주문 하나
    pg.click('[data-act=order]'); pg.wait_for_timeout(300); confirm(pg); pg.wait_for_timeout(800)
    pg.click('[data-act=close][data-v="100"]'); pg.wait_for_timeout(300); confirm(pg); pg.wait_for_timeout(800)
    pg.click('[data-mode=office]'); pg.wait_for_timeout(2500)
    check('B8 내 거래 결과에 규칙/회의/수동 탭', pg.is_visible('#srctabs'))
    allrows = len(pg.query_selector_all('#res .res-row4'))
    badges = [e.inner_text() for e in pg.query_selector_all('#res .srcb')]
    check('B9 전체 3건, 각 줄에 출처 표시', allrows == 3 and sorted(badges) == ['규칙', '수동', '회의'], f'{allrows} {badges}')
    pg.click('[data-rs=rule]'); pg.wait_for_timeout(800)
    r1 = len(pg.query_selector_all('#res .res-row4')); s1 = txt(pg, '#stats')
    pg.click('[data-rs=office]'); pg.wait_for_timeout(800)
    r2 = len(pg.query_selector_all('#res .res-row4')); b2 = [e.inner_text() for e in pg.query_selector_all('#res .srcb')]
    check('B10 규칙 탭 1건 · 회의 탭 1건(따로 집계)', r1 == 1 and r2 == 1 and b2 == ['회의'] and '1회' in s1, f'{r1} {r2} {b2} {s1[:40]}')
    pg.click('[data-rs=manual]'); pg.wait_for_timeout(800)
    check('B11 수동 탭 1건', len(pg.query_selector_all('#res .res-row4')) == 1)
    pg.goto(URL + '#history'); pg.wait_for_timeout(1500)
    h = txt(pg, '#history-body')
    check('B12 매매 기록 화면에 규칙·회의·수동 따로 합계', h.count('승률') >= 4 and '규칙' in h and '회의' in h, h[:200].replace(chr(10), ' '))
    check('B13 오류 없음', not errs, str(errs[:2]))
    ctx.close()
    # 회의 주기 1분: 5분봉 없이도 1분마다 회의
    m, ctx, pg, errs = setup(b, {'auto': {'source': 'both', 'tf': '60', 'officeTf': '1', 'maxTrades': 10, 'follow': 'off'}}, bear=True)
    pg.goto(URL + '#auto'); pg.wait_for_timeout(500)
    check('B14 회의 주기에 1분 선택지', pg.query_selector('[data-otf="1"]') and 'on' in pg.get_attribute('[data-otf="1"]', 'class'))
    pg.click('[data-mode=trade]'); pg.wait_for_timeout(600)
    start_auto(pg)
    ff(pg, 20); pg.wait_for_timeout(4000)
    t = (idb(pg, 'run')['trades'] or {}).get('XAUUSDT', {})
    check('B15 5분봉이 안 닫혀도 1분 주기 회의로 진입', t.get('src') == 'office', json.dumps(t)[:100] + str(logs(pg)[:2]))
    meets0 = sum(1 for l in logs(pg) if l.startswith('[회의]') and '숏 진입' in l)  # 같은 판정 말은 10분에 한 번만 남아서 진입 기록으로 셈
    m.price('XAUUSDT', round(ppos(pg)['tp'] - 5, 1)); pg.wait_for_timeout(1200)
    ff(pg, 65); pg.wait_for_timeout(2000); ff(pg, 65); pg.wait_for_timeout(4000)
    meets1 = sum(1 for l in logs(pg) if l.startswith('[회의]') and '숏 진입' in l)
    check('B16 1분 뒤 다시 회의 → 다시 진입', meets1 > meets0 and ppos(pg), f'{meets0}→{meets1} ' + str(logs(pg)[:8]))
    check('B17 오류 없음', not errs, str(errs[:2]))
    b.close()
srv.shutdown()
fails = [r for r in results if not r[1]]
print(f'\n총 {len(results)}개 중 통과 {len(results) - len(fails)}개, 실패 {len(fails)}개')
