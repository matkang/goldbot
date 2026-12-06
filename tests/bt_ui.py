# 백테스트 화면·15분봉 오토 점검
import json, time
from playwright.sync_api import sync_playwright
from mock import Mock, serve
PORT = 8160
URL = f'http://127.0.0.1:{PORT}/'
srv = serve(PORT)
results = []
def check(name, ok, detail=''):
    results.append((name, bool(ok), detail))
    print(('PASS ' if ok else 'FAIL ') + name + (f'  — {detail}' if detail else ''), flush=True)
IDB = "k => new Promise(r=>{const q=indexedDB.open('golddesk');q.onsuccess=()=>{const g=q.result.transaction('kv').objectStore('kv').get(k);g.onsuccess=()=>r(g.result===undefined?null:g.result)}})"
def idb(pg, k): return pg.evaluate(IDB, k)
def txt(pg, sel): return pg.inner_text(sel) if pg.query_selector(sel) else ''
def confirm(pg): pg.click('#sheet [data-r="1"]'); pg.wait_for_timeout(600)
def wait_done(pg, sec=90):
    for _ in range(sec * 2):
        if not pg.query_selector('[data-act=btrun][disabled]') and ('끝' in txt(pg, '#bt-prog') or '실패' in txt(pg, '#bt-prog')): return True
        pg.wait_for_timeout(500)
    return False

with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=__import__('mock').CHROME_PATH, args=['--no-sandbox'])
    m = Mock()
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, service_workers='block')
    ctx.add_init_script("localStorage.setItem('gd.guideSeen','1');localStorage.setItem('gd.welcomed','true');localStorage.setItem('gd.testNoAlert','1');localStorage.setItem('gd.ibClosed','true');")
    m.attach(ctx)
    pg = ctx.new_page(); errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(URL); pg.wait_for_timeout(1500)
    pg.goto(URL + '#settings'); pg.wait_for_timeout(400)
    check('T0 설정 메뉴에 백테스트', '백테스트' in txt(pg, '#settings-body'))
    pg.click('[data-go=backtest]'); pg.wait_for_timeout(500)
    check('T1 기본: 15분봉 · 1년 · 오토 코인', 'on' in pg.get_attribute('[data-btf="15"]', 'class') and 'on' in pg.get_attribute('[data-bdays="365"]', 'class') and 'on' in pg.get_attribute('[data-bsym=XAUUSDT]', 'class'))
    t0 = time.time()
    pg.click('[data-act=btrun]')
    ok = wait_done(pg)
    el = time.time() - t0
    check('T2 1년 15분봉 3종목(기본) 백테스트 끝남', ok and '끝' in txt(pg, '#bt-prog'), f"{el:.0f}초 · {txt(pg, '#bt-prog')}")
    rc = getattr(m, 'range_calls', 0) - getattr(m, 'min_calls', 0)
    check('T3 1년치를 1000개씩 나눠 받음(종목당 약 36번 × 3종목)', 100 <= rc <= 115, f'{rc}번')
    check('T4 펀딩비 기록도 받음', getattr(m, 'fund_calls', 0) >= 3, str(getattr(m, 'fund_calls', 0)))
    st = txt(pg, '#bt-detail')
    check('T5 수익률·승률·최대 낙폭·거래 표시', all(k in st for k in ['수익률', '승률', '최대 낙폭', '거래', '손익비', '수수료', '펀딩비', '최장 연패']), st[:200].replace('\n', ' '))
    check('T6 거래가 실제로 생김', pg.evaluate("(()=>{const t=[...document.querySelectorAll('.bt4 b')].map(b=>b.textContent);return parseInt(t[3])})()") > 0)
    blank = pg.evaluate("(()=>{const c=document.getElementById('bt-curve');const d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let n=0;for(let i=3;i<d.length;i+=4)if(d[i])n++;return n})()")
    check('T7 자산 곡선 그려짐', blank > 500, str(blank))
    check('T8 월별 수익률(파산하면 그 달까지)', len(pg.query_selector_all('.bt-mon')) >= (2 if '중간에 멈췄' in txt(pg, '#bt-detail') else 12), str(len(pg.query_selector_all('.bt-mon'))))
    reg = txt(pg, '#bt-out')
    check('T9r 장세별 성적(상승·하락·횡보) 표시', '장세별 성적' in reg and all(k in reg for k in ['상승장', '하락장', '횡보장']) and '기간의' in reg, reg[reg.find('장세별'):reg.find('장세별') + 120].replace(chr(10), ' '))
    check('T9 앞 절반·뒤 절반 · 종목별', '앞 절반' in txt(pg, '#bt-out') and '원유' in txt(pg, '#bt-out'))
    rc0 = rc
    pg.click('[data-act=btcmp]'); ok = wait_done(pg)
    rows = pg.query_selector_all('.bt-cmp tbody tr')
    check('T10 10가지 설정 비교 표', ok and len(rows) == 10 and '🏆' in txt(pg, '.bt-cmp'), f'{len(rows)}줄')
    check('T11 두 번째 실행은 저장해둔 차트로(다시 안 받음)', getattr(m, 'range_calls', 0) - getattr(m, 'min_calls', 0) == rc0, f"{getattr(m, 'range_calls', 0)}")
    pg.click('.bt-cmp tbody tr:nth-child(10)'); pg.wait_for_timeout(400)
    check('T12 줄 누르면 그 설정 자세히', '안전 조합' in txt(pg, '#bt-detail'))
    pg.click('[data-bapply]'); pg.wait_for_timeout(300)
    check('T13 적용 확인창에 15분봉 안내', '15분봉' in txt(pg, '#sheet'), txt(pg, '#sheet')[:120])
    confirm(pg)
    a = idb(pg, 'settings')['auto']
    check('T14 오토 설정 바뀜(10배·익절15·손절40·2차까지·약한신호 제외·15분봉)', a['tf'] == '15' and a['lev'] == 10 and a['tpPct'] == 15 and a['slPct'] == 40 and a['skipWeak'] and a['dca'][1]['sizePct'] == 0, json.dumps({k: a[k] for k in ['tf', 'lev', 'tpPct', 'slPct', 'skipWeak']}))
    pg.goto(URL + '#auto'); pg.wait_for_timeout(500)
    check('T15 오토 설정 화면에 15분봉 선택됨', 'on' in pg.get_attribute('[data-atf="15"]', 'class'))
    pg.click('[data-atf="5"]'); pg.click('[data-act=save]'); pg.wait_for_timeout(400)
    check('T16 5분봉으로 되돌려 저장', idb(pg, 'settings')['auto']['tf'] == '5')
    pg.click('[data-atf="15"]'); pg.click('[data-act=save]'); pg.wait_for_timeout(400)
    # 15분봉 오토: 5분봉 닫힐 때 15분 경계에서만 판단
    pg.goto(URL + '#trade'); pg.wait_for_timeout(800)
    check('T17 오토 카드에 15분봉 표시', '15분봉' in txt(pg, '#autocard'))
    pg.click('[data-act=autostart]'); pg.wait_for_timeout(300); confirm(pg); pg.wait_for_timeout(1500)
    k0 = getattr(m, 'k15', 0)
    marks = []
    for j in range(3):
        last = m.bars[-1]; tnext = last[0] + 300000 * (1 + getattr(m, '_n', 0))
        m.bar('XAUUSDT', 60000, 60001); pg.wait_for_timeout(1500)
        marks.append(((tnext + 300000) % 900000 == 0, getattr(m, 'k15', 0)))
    calls = [marks[0][1] - k0] + [marks[i][1] - marks[i - 1][1] for i in (1, 2)]
    good = all((c > 0) == bnd for (bnd, _), c in zip(marks, calls))
    check('T18 15분봉이 닫힐 때만 15분봉을 받아 판단', good and sum(1 for bnd, _ in marks if bnd) == 1, f'경계 {[x[0] for x in marks]} · 요청 {calls}')
    check('T19 오류 없음', not errs, str(errs[:3]))
    # 2년 · 3종목 · 5분봉 큰 계산도 버티는지
    pg.goto(URL + '#backtest'); pg.wait_for_timeout(400)
    pg.click('[data-btf="5"]')
    check('T19b 5분봉은 6개월까지만', not pg.query_selector('[data-bdays="365"]') and 'on' in pg.get_attribute('[data-bdays="180"]', 'class'))
    for s in ['XAGUSDT', 'CLUSDT']:  # 3종목이 기본으로 켜져 있음 — 꺼져 있을 때만 켬
        if 'on' not in (pg.get_attribute(f'[data-bsym={s}]', 'class') or ''): pg.click(f'[data-bsym={s}]')
    m.range_calls = 0
    t0 = time.time(); pg.click('[data-act=btcmp]'); ok = wait_done(pg, 240)
    check('T20 최대 조건(5분봉 6개월·3종목·8설정)도 끝남', ok and '끝' in txt(pg, '#bt-prog') and len(pg.query_selector_all('.bt-cmp tbody tr')) == 10, f'{time.time() - t0:.0f}초 · {txt(pg, "#bt-prog")}')
    pg.click('[data-btf="15"]'); pg.click('[data-bdays="730"]'); t0 = time.time(); pg.click('[data-act=btrun]'); ok = wait_done(pg, 240)
    check('T21 15분봉 2년·3종목', ok and '끝' in txt(pg, '#bt-prog') and ('70,0' in txt(pg, '#bt-prog') or '210,' in txt(pg, '#bt-prog')), f'{time.time() - t0:.0f}초 · {txt(pg, "#bt-prog")}')
    # 1개월(3.3.4): 1시간봉에도 1개월 · 지표 준비 봉은 앞에 더 받고 매매·표시는 고른 한 달만
    pg.click('[data-btf="60"]'); pg.wait_for_timeout(200)
    check('T21b 1시간봉 기간에 1개월', pg.query_selector('[data-bdays="30"]') is not None and pg.query_selector('[data-bdays="730"]') is not None)
    pg.click('[data-bdays="30"]'); t0 = time.time(); pg.click('[data-act=btrun]'); ok = wait_done(pg, 240)
    prog = txt(pg, '#bt-prog'); import re as _re
    nb = int(_re.search(r'1시간봉 ([0-9,]+)개', prog).group(1).replace(',', '')) if _re.search(r'1시간봉 ([0-9,]+)개', prog) else 0
    check('T21c 1시간봉 1개월 백테스트 끝남 · 한 달 치 봉만 셈(종목당 약 720개)', ok and '끝' in prog and 3 * 700 <= nb <= 3 * 730 and '1개월' in txt(pg, '#bt-detail'), f'{nb} · {prog}')
    pg.click('[data-btf="15"]'); pg.wait_for_timeout(200)
    # 진입 규칙 7가지 비교 → 돌파 20봉 적용
    pg.click('[data-bdays="365"]') if pg.query_selector('[data-bdays="365"]') else None
    pg.click('[data-act=btrules]'); ok = wait_done(pg, 300)
    rows = pg.query_selector_all('.bt-cmp tbody tr')
    check('T25 진입 규칙 7가지 비교 표', ok and len(rows) == 7 and '돌파 20봉' in txt(pg, '.bt-cmp') and '눌림목' in txt(pg, '.bt-cmp'), txt(pg, '#bt-prog'))
    pg.click('.bt-cmp tbody tr:nth-child(4)'); pg.wait_for_timeout(400)
    check('T26 돌파 20봉 자세히', '돌파 20봉' in txt(pg, '#bt-detail') and '1.5 ATR' in txt(pg, '#bt-detail'))
    pg.click('[data-bapply]'); pg.wait_for_timeout(300); confirm(pg)
    a = idb(pg, 'settings')['auto']
    check('T27 오토 설정에 돌파·ATR 적용', a['rule'] == 'breakout' and a['exit'] == 'atr' and a['brkN'] == 20 and a['tpAtr'] == 3 and a['lev'] == 10, json.dumps({k: a.get(k) for k in ['rule', 'exit', 'brkN', 'slAtr', 'tpAtr', 'riskPct', 'lev']}))
    pg.goto(URL + '#auto'); pg.wait_for_timeout(500)
    check('T28 오토 설정 화면에 규칙·청산 방식 표시', pg.eval_on_selector('#f-rule', 'e=>e.value') == 'breakout' and 'on' in pg.get_attribute('[data-exit=atr]', 'class'))
    pg.select_option('#f-rule', 'pullback'); pg.click('[data-exit=roe]'); pg.click('[data-act=save]'); pg.wait_for_timeout(400)
    a = idb(pg, 'settings')['auto']
    check('T29 규칙·청산 방식 바꿔 저장', a['rule'] == 'pullback' and a['exit'] == 'roe')
    pg.select_option('#f-rule', 'rsibb'); pg.click('[data-act=save]'); pg.wait_for_timeout(300)
    # 형처럼 손절을 좁게(5%) 걸면 한 봉 안 겹침이 많음 → 1분봉으로 확인
    pg.goto(URL + '#auto'); pg.wait_for_timeout(500)
    pg.fill('#f-slpct', '5'); pg.fill('#f-tp', '10'); pg.fill('#f-lev', '20'); pg.click('[data-act=save]'); pg.wait_for_timeout(400)
    pg.goto(URL + '#backtest'); pg.wait_for_timeout(400)
    pg.click('[data-bdays="365"]'); pg.click('[data-bsym=XAGUSDT]'); pg.click('[data-bsym=CLUSDT]')
    m.min_calls = 0; t0 = time.time(); pg.click('[data-act=btrun]'); ok = wait_done(pg, 400)
    det = txt(pg, '#bt-detail')
    seg = det[det.find('겹침'):det.find('겹침') + 50].replace(chr(10), ' ')
    check('T22 좁은 손절: 겹친 봉을 1분봉으로 다 확인', ok and getattr(m, 'min_calls', 0) > 20 and '확인 못 함' not in det, f"{time.time() - t0:.0f}초 · 1분봉 요청 {getattr(m, 'min_calls', 0)} · {seg}")
    c1 = m.min_calls; pg.click('[data-act=btrun]'); ok = wait_done(pg, 200)
    check('T23 다시 돌리면 1분봉도 저장본 사용', ok and m.min_calls == c1, f'{m.min_calls - c1}번 더')
    # 1시간봉 오토: 1시간봉이 닫힐 때만 판단, 추세 규칙이면 4시간봉 흐름
    pg.goto(URL + '#trade'); pg.wait_for_timeout(600)
    if pg.query_selector('[data-act=autostop]'): pg.click('[data-act=autostop]'); pg.wait_for_timeout(500)
    pg.goto(URL + '#auto'); pg.wait_for_timeout(500)
    pg.click('[data-atf="60"]'); pg.select_option('#f-rule', 'rsibb_htf'); pg.click('[data-act=save]'); pg.wait_for_timeout(400)
    check('T30 오토 1시간봉 저장', idb(pg, 'settings')['auto']['tf'] == '60')
    pg.goto(URL + '#trade'); pg.wait_for_timeout(800)
    check('T31 오토 카드에 1시간봉', '1시간봉' in txt(pg, '#autocard'))
    pg.click('[data-act=autostart]'); pg.wait_for_timeout(300); confirm(pg); pg.wait_for_timeout(1200)
    marks = []
    for j in range(13):
        last = m.bars[-1]; tnext = last[0] + 300000 * (1 + getattr(m, '_n', 0))
        a0, b0 = getattr(m, 'k60', 0), getattr(m, 'k240', 0)
        m.bar('XAUUSDT', 60000, 60001); pg.wait_for_timeout(700)
        marks.append(((tnext + 300000) % 3600000 == 0, getattr(m, 'k60', 0) - a0, getattr(m, 'k240', 0) - b0))
    good = all((c > 0) == bnd and (d > 0) == bnd for bnd, c, d in marks)
    check('T32 1시간봉이 닫힐 때만 1시간봉·4시간봉을 받아 판단', good and sum(1 for x in marks if x[0]) == 1, str([x for x in marks if x[0] or x[1] or x[2]]))
    check('T24 오류 없음', not errs, str(errs[:3]))
    b.close()
srv.shutdown()
fails = [r for r in results if not r[1]]
print(f'\n총 {len(results)}개 중 통과 {len(results) - len(fails)}개, 실패 {len(fails)}개')
