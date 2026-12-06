# 오토 모드 집중 점검 — 가짜 시계(fast-forward)로 5분봉·15초 점검·4분 간격·30초 유예까지 실제로 돌려봄
import json, sys, time
from playwright.sync_api import sync_playwright
from mock import Mock, serve, APIKEY, SECRET

PORT = 8140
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

with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=__import__('mock').CHROME_PATH, args=['--no-sandbox'])

    # ── 1. 규칙 신호 → 1~4차 물타기 → 4차 뒤 자동 손절 → 손절 체결 → 종료 1회 ──
    m, ctx, pg, errs = setup(b, {'auto': {}})
    start_auto(pg)
    c = signal_bar(m); pg.wait_for_timeout(2000)
    p1 = ppos(pg)
    check('1-1 신호 → 1차 진입', p1 and p1['side'] == 'long' and p1['tp'] > p1['avg'], json.dumps(p1)[:100] if p1 else '')
    check('1-2 기본 설정이면 1차에선 손절 없음(4차 뒤부터)', p1 and not p1['sl'])
    stages = []
    for k, roe in [(2, 45), (3, 65), (4, 85)]:
        ff(pg, 4 * 60 + 5)  # 4분 간격 지나게
        cur = ppos(pg)
        px = round(cur['avg'] * (1 - roe / 100 / 20), 1)
        push(m, pg, px)
        after = ppos(pg)
        run = idb(pg, 'run')
        st = run['trades'].get('XAUUSDT', {}).get('stage')
        stages.append(st)
        check(f'1-{k + 1} 손실 {roe}% → {k}차 추가 진입', after and st == k and after['size'] > cur['size'], f"stage {st} size {cur['size']:.3f}→{after['size']:.3f}" if after else '')
        check(f'1-{k + 1}b {k}차 뒤 익절을 새 평단 기준으로', after and abs(after['tp'] - after['avg'] * 1.005) < 2, f"tp {after['tp']} avg {after['avg']:.1f}" if after else '')
    p4 = ppos(pg)
    check('1-6 4차 뒤 자동 손절(청산가까지 90%)', p4 and p4['avg'] > p4['sl'] > 0, f"sl {p4['sl'] if p4 else ''}")
    run = idb(pg, 'run')
    check('1-7 단계 진행 2→3→4', stages == [2, 3, 4], str(stages))
    m.price('XAUUSDT', round(p4['sl'] - 5, 1)); pg.wait_for_timeout(1200)
    st = idb(pg, 'paper')
    check('1-8 손절가 닿으면 손절 체결(손실 기록)', 'XAUUSDT' not in st['pos'] and st['hist'][0]['reason'] == '손절' and st['hist'][0]['pnl'] < 0, st['hist'][0]['reason'] if st['hist'] else '')
    ff(pg, 50)
    run = idb(pg, 'run')
    fin = [l for l in logs(pg) if '종료' in l]
    check('1-9 매매 종료 1번만 처리(횟수 1)', run['count'] == 1 and len(fin) == 1, f"count {run['count']} / {fin}")
    check('1-10 종료 기록에 4차·손익', fin and '4차까지' in fin[0] and '손익 -' in fin[0], fin[0] if fin else '')
    # 같은 봉으로 다시 진입하지 않음
    pg.evaluate("document.dispatchEvent(new Event('visibilitychange'))"); pg.wait_for_timeout(2500)
    check('1-11 복귀 따라잡기: 같은 봉으로 재진입 안 함', not ppos(pg))
    check('1-12 오류 없음', not errs, str(errs[:2]))
    ctx.close()

    # ── 2. 회의 판정 모드 · 여러 번 매매 · 횟수 끝나면 자동 멈춤 · 관망 기록 도배 없음 ──
    m, ctx, pg, errs = setup(b, {'auto': {'source': 'office', 'maxTrades': 2}}, bear=True)
    start_auto(pg)
    for n in range(2):
        cur = m.last()
        m.bar('XAUUSDT', cur + 3, cur); pg.wait_for_timeout(4000)
        p = ppos(pg)
        check(f'2-{n * 2 + 1} 회의 판정 SHORT → {n + 1}번째 진입', p and p['side'] == 'short', json.dumps(p)[:90] if p else str(logs(pg)[:3]))
        if not p: break
        m.price('XAUUSDT', round(p['tp'] - 5, 1)); pg.wait_for_timeout(1200)
        ff(pg, 50)
        run = idb(pg, 'run')
        check(f'2-{n * 2 + 2} 익절 → 종료 {n + 1}회', run['count'] == n + 1 and not ppos(pg), f"count {run['count']}")
        m.price('XAUUSDT', round(m.last(), 1))
    ff(pg, 20)
    run = idb(pg, 'run')
    check('2-5 하루 횟수(2회) 끝 → 오토는 켜진 채 오늘 새 진입만 쉼', run['on'] and any('오늘 오토 매매 2회를 다 했어요' in l for l in logs(pg)), str(logs(pg)[:2]))
    cur = m.last(); m.bar('XAUUSDT', cur + 3, cur); pg.wait_for_timeout(4000)
    check('2-5b 횟수 끝난 날엔 신호가 와도 진입 안 함', not ppos(pg), json.dumps(ppos(pg))[:80])
    pg.evaluate("document.querySelector('[data-act=autostop]') && document.querySelector('[data-act=autostop]').click()"); pg.wait_for_timeout(800)
    start_auto(pg); pg.wait_for_timeout(800)
    run = idb(pg, 'run')
    check('2-5c 오토를 다시 켜도 오늘 횟수 이어서(2/2)', run['on'] and run['count'] == 2, f"on {run['on']} count {run['count']}")
    pg.clock.fast_forward(26 * 3600 * 1000); ff(pg, 20)
    run = idb(pg, 'run')
    check('2-5d 한국 시간 0시 지나면 0부터 다시', run['count'] == 0 and any('새 날' in l for l in logs(pg)), f"count {run['count']} {logs(pg)[:2]}")
    check('2-6 회의 SHORT 기록만 남음(관망 도배 없음)', all('관망' not in l for l in logs(pg) if l.startswith('[회의]')))
    check('2-7 오류 없음', not errs, str(errs[:2]))
    ctx.close()

    # ── 3. 시간 끝 → 자동 멈춤 ──
    m, ctx, pg, errs = setup(b, {'auto': {'hours': 1}})
    start_auto(pg)
    ff(pg, 61 * 60)
    run = idb(pg, 'run')
    check('3-1 정한 시간(1시간) 끝 → 자동 멈춤', not run['on'] and any('시간' in l for l in logs(pg)), str(logs(pg)[:2]))
    ctx.close()

    # ── 4. 직접 연 포지션은 건드리지 않음 ──
    m, ctx, pg, errs = setup(b, {'auto': {}})
    pg.click('[data-act=tpp][data-v="0"]'); pg.wait_for_timeout(200)
    pg.click('[data-act=order]'); pg.wait_for_timeout(300); confirm(pg); pg.wait_for_timeout(500)
    man = ppos(pg)
    start_auto(pg)
    signal_bar(m); pg.wait_for_timeout(1500)
    ff(pg, 4 * 60 + 5)
    push(m, pg, round(man['avg'] * (1 - 0.45 / 20), 1))
    after = ppos(pg)
    check('4-1 직접 연 포지션: 신호 와도 추가 진입·물타기 안 함', after and abs(after['size'] - man['size']) < 1e-9 and not idb(pg, 'run')['trades'], f"size {after['size'] if after else ''}")
    ctx.close()

    # ── 5. 멈췄다 다시 켜도 오토 포지션 이어서 관리 ──
    m, ctx, pg, errs = setup(b, {'auto': {}})
    start_auto(pg)
    signal_bar(m); pg.wait_for_timeout(2000)
    p = ppos(pg)
    pg.click('[data-act=autostop]'); pg.wait_for_timeout(500)
    start_auto(pg); pg.wait_for_timeout(800)
    run = idb(pg, 'run')
    check('5-1 다시 켜면 이전 오토 포지션 이어받음', 'XAUUSDT' in run['trades'] and any('이어서 관리' in l for l in logs(pg)), str(run['trades']))
    ff(pg, 4 * 60 + 5)
    push(m, pg, round(p['avg'] * (1 - 0.45 / 20), 1))
    check('5-2 이어받은 포지션 물타기 정상', idb(pg, 'run')['trades']['XAUUSDT']['stage'] == 2)
    # ── 6. 새로고침해도 이어서 실행 ──
    pg.reload(); pg.wait_for_timeout(2500)
    run = idb(pg, 'run')
    check('6-1 새로고침 → 오토 이어서 실행', run['on'] and any('이어서 실행' in l for l in logs(pg)))
    p2 = ppos(pg)
    ff(pg, 4 * 60 + 5)
    push(m, pg, round(p2['avg'] * (1 - 0.65 / 20), 1))
    check('6-2 새로고침 뒤에도 3차 물타기', idb(pg, 'run')['trades']['XAUUSDT']['stage'] == 3)
    check('6-3 오류 없음', not errs, str(errs[:2]))
    ctx.close()

    # ── 7. 약한 신호 건너뛰기 / 신호 뒤 가격 급변 건너뛰기 ──
    m, ctx, pg, errs = setup(b, {'auto': {'skipWeak': True}})
    start_auto(pg)
    signal_bar(m); pg.wait_for_timeout(1500)
    check('7-1 추세 반대(약한) 신호 건너뜀', not ppos(pg) and any('약한 신호' in l for l in logs(pg)))
    ctx.close()
    m, ctx, pg, errs = setup(b, {'auto': {}})
    start_auto(pg)
    last = m.bars[-1][4]; c = last + 4200
    m.price('XAUUSDT', c * 1.02); m.bar('XAUUSDT', last, c, h=c + 10, l=last - 10); pg.wait_for_timeout(1500)
    check('7-2 신호 뒤 가격이 1% 넘게 움직이면 건너뜀', not ppos(pg) and any('너무 움직여' in l for l in logs(pg)))
    ctx.close()

    # ── 8. 프로 모드: 날씨별 배율·폭풍 때 비중 줄임 ──
    m, ctx, pg, errs = setup(b, {'auto': {}, 'pro': {'on': True}})
    start_auto(pg)
    signal_bar(m); pg.wait_for_timeout(2000)
    p = ppos(pg)
    wx = pg.evaluate("document.querySelector('.wx') ? document.querySelector('.wx').innerText : ''")
    exp_lev = 10 if '폭풍' in wx else 20 if '흐림' in wx else 25
    margin = p['size'] * p['avg'] / p['lev'] if p else 0
    exp_margin = 10000 * 0.10 * (0.7 if exp_lev == 10 else 1)
    check('8-1 프로 모드 날씨별 배율', p and p['lev'] == exp_lev, f"날씨 {wx} → {p['lev'] if p else ''}배 (기대 {exp_lev})")
    check('8-2 폭풍이면 1차 비중 30% 줄임', p and abs(margin - exp_margin) / exp_margin < 0.02, f"증거금 {margin:.2f} (기대 {exp_margin:.2f})")
    ctx.close()

    # ── 9. 실전: 바이비트가 포지션을 늦게 보여줘도 진입 직후 '끝남'으로 오판 안 함 ──
    m = Mock()
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, service_workers='block')
    ctx.add_init_script("localStorage.setItem('gd.guideSeen','1');localStorage.setItem('gd.welcomed','true');localStorage.setItem('gd.testNoAlert','1');localStorage.setItem('gd.ibClosed','true')")
    m.attach(ctx)
    hidden = {'until': 0}
    orig = m.handle
    def lag(route):
        if '/v5/position/list' in route.request.url and time.time() < hidden['until']:
            return route.fulfill(status=200, headers={'access-control-allow-origin': '*', 'content-type': 'application/json'}, body=json.dumps(m.ok({'list': []})))
        return orig(route)
    m.handle = lag
    pg = ctx.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.clock.install()
    pg.goto(URL + '#keys'); pg.wait_for_timeout(1500)
    pg.fill('#ak', APIKEY); pg.fill('#as', SECRET); pg.click('[data-act=connect]'); pg.wait_for_timeout(1500); confirm(pg); pg.wait_for_timeout(1500)
    pg.goto(URL + '#auto'); pg.wait_for_timeout(800); pg.uncheck('#f-btcalign'); pg.click('[data-act=save]'); pg.wait_for_timeout(400)
    pg.click('[data-mode=trade]'); pg.wait_for_timeout(600)
    start_auto(pg)
    orig_create = m.handle
    hidden['until'] = time.time() + 1e9  # 주문 뒤 포지션 조회가 한동안 비어 보이게
    signal_bar(m); pg.wait_for_timeout(1500)
    ff(pg, 16); ff(pg, 1)
    run = idb(pg, 'run')
    check('9-1 실전 주문 들어감', m.orders and m.orders[-1]['side'] == 'Buy')
    check('9-2 포지션이 늦게 보여도 30초 안엔 종료 처리 안 함', 'XAUUSDT' in run['trades'] and run['count'] == 0, f"trades {list(run['trades'])} count {run['count']}")
    hidden['until'] = 0
    ff(pg, 40)
    run = idb(pg, 'run')
    check('9-3 포지션 보이면 계속 관리(종료 안 됨)', 'XAUUSDT' in run['trades'] and run['count'] == 0)
    m.pos = None; ff(pg, 20)
    run = idb(pg, 'run')
    check('9-4 실제로 닫히면 종료 1회', 'XAUUSDT' not in run['trades'] and run['count'] == 1, f"count {run['count']}")
    check('9-5 오류 없음', not errs, str(errs[:2]))
    ctx.close()
    b.close()
srv.shutdown()
fails = [r for r in results if not r[1]]
print(f'\n총 {len(results)}개 중 통과 {len(results) - len(fails)}개, 실패 {len(fails)}개')
for f in fails: print('  FAIL', f[0], f[2])
