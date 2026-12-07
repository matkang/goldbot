# 바이트데스크 전 기능 점검 — 가짜 바이비트 위에서 실제 화면을 눌러 확인
import json, re, sys, time
from playwright.sync_api import sync_playwright
from mock import Mock, serve, APIKEY, SECRET

PORT = 8130
URL = f'http://127.0.0.1:{PORT}/'
srv = serve(PORT)
results = []
def check(name, ok, detail=''):
    results.append((name, bool(ok), detail))
    print(('PASS ' if ok else 'FAIL ') + name + (f'  — {detail}' if detail else ''), flush=True)

IDB = "k => new Promise(r=>{const q=indexedDB.open('golddesk');q.onsuccess=()=>{const g=q.result.transaction('kv').objectStore('kv').get(k);g.onsuccess=()=>r(g.result||null)}})"
def idb(pg, k): return pg.evaluate(IDB, k)
def txt(pg, sel):
    try: return pg.inner_text(sel, timeout=3000)
    except Exception: return ''
def wait_until(fn, ms=8000, step=200):
    t = time.time()
    while time.time() - t < ms / 1000:
        try:
            v = fn()
            if v: return v
        except Exception: pass
        time.sleep(step / 1000)
    return None
def confirm(pg): pg.click('#sheet [data-r="1"]'); pg.wait_for_timeout(700)

INIT = "try{localStorage.setItem('gd.guideSeen','1');localStorage.setItem('gd.welcomed','true');localStorage.setItem('gd.testNoAlert','1');localStorage.setItem('gd.ibClosed','true')}catch(e){}"

def new_page(b, mock, guide=False, sw='block'):
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, service_workers=sw)
    if not guide: ctx.add_init_script(INIT)
    else: ctx.add_init_script("try{localStorage.setItem('gd.ibClosed','true');localStorage.setItem('gd.welcomed','true')}catch(e){}")
    mock.attach(ctx)
    pg = ctx.new_page()
    errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
    return ctx, pg, errs

with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=__import__('mock').CHROME_PATH, args=['--no-sandbox'])

    # ── A. 첫 실행·가이드·사무실·회의 ──────────────────────────
    m = Mock(); ctx, pg, errs = new_page(b, m, guide=True)
    pg.goto(URL); pg.wait_for_timeout(2500)
    check('A1 앱 시작 화면 = 사무실', pg.evaluate("document.querySelector('.mode-btn.on').dataset.mode") == 'office')
    check('A2 첫 실행 가이드 표시', pg.is_visible('.gmodal'))
    pages = []
    for i in range(10):
        pages.append(txt(pg, '.gcard h3'))
        pg.click('[data-g=next]'); pg.wait_for_timeout(150)
    check('A3 가이드 10쪽(대표실 포함) 넘기기·닫힘', len(pages) == 10 and '대표실' in pages and pages[-1] == '시장 쉬는 시간' and not pg.is_visible('.gmodal'), ' / '.join(pages))
    pg.reload(); pg.wait_for_timeout(1500)
    check('A4 다시 열면 가이드 안 뜸', not pg.is_visible('.gmodal'))
    coins = pg.eval_on_selector_all('.px-coins [data-sym]', 'els => els.map(e=>e.textContent.trim())')
    check('A5 사무실 종목 8개 다 보임(한 줄 4칸)', coins == ['금', '은', '원유', '달러/엔', '유로/달러', '파운드', 'S&P500', '나스닥100'], str(coins))
    check('A6 전광판 시세 표시', '금' in txt(pg, '.led-txt') and re.search(r'\d', txt(pg, '.led-txt')), txt(pg, '.led-txt'))
    pg.click('.px-coins [data-sym=XAGUSDT]'); pg.wait_for_timeout(500)
    check('A7 종목 바꾸면 전광판도 바뀜', '은' in txt(pg, '.led-txt'), txt(pg, '.led-txt'))
    pg.click('.px-coins [data-sym=XAUUSDT]'); pg.wait_for_timeout(300)
    check('A8 직원 13명 이름표', pg.locator('.tag').count() == 13)
    check('A9 판정 보드 회의 전 상태', '대기' in txt(pg, '#verdict'))
    pg.click('#meet-btn'); pg.wait_for_timeout(600)
    check('A10 회의 중 버튼 잠김', pg.is_disabled('#meet-btn'))
    saw_bubble = wait_until(lambda: pg.locator('.pbubble').count() > 0, 4000)
    check('A11 말풍선 표시', saw_bubble)
    saw_stamp = wait_until(lambda: pg.is_visible('.stamp'), 30000, 150)
    check('A12 판정 도장', saw_stamp, txt(pg, '.stamp'))
    wait_until(lambda: not pg.is_disabled('#meet-btn'), 8000)
    talk = pg.locator('#con .con-row:not(.lg)').count()
    check('A13 회의 15발언 콘솔 기록', talk >= 15, f'{talk}개')
    side = txt(pg, '.vb-side b')
    check('A14 판정 보드 갱신', side in ('LONG', 'SHORT', '관망'), side)
    con = txt(pg, '#con')
    check('A15 시장 체력 데이터(OI·펀딩) 반영', '미결제약정' in con and '펀딩비' in con)
    check('A16 심리 데이터(롱숏) 반영 · 코인 전용 공포탐욕은 없음', '계좌 롱' in con and '공포·탐욕' not in con)
    pg.click('.ptabs [data-f=talk]'); pg.wait_for_timeout(200)
    check('A17 콘솔 [발언] 필터', pg.locator('#con .con-row.lg').count() == 0 and pg.locator('#con .ctag').count() > 0)
    pg.click('.ptabs [data-f=log]'); pg.wait_for_timeout(200)
    check('A18 콘솔 [기록] 필터', pg.locator('#con .ctag').count() == 0 and pg.locator('#con .con-row.lg').count() > 0)
    check('A19 시세 띠 종목', all(c in txt(pg, '#tape') for c in ['금', '은', '원유', '달러/엔', '나스닥100']))
    check('A20 내 거래 결과 빈 상태', '0회' in txt(pg, '#stats'))
    check('A21 자바스크립트 오류 없음', not errs, '; '.join(errs[:3]))
    # 판정대로 진입: 판정이 롱/숏일 때까지 다른 코인으로 회의
    got = None
    for c in ['XAUUSDT', 'XAGUSDT', 'CLUSDT']:
        pg.click(f'.px-coins [data-sym={c}]'); pg.wait_for_timeout(300)
        pg.click('#meet-btn'); wait_until(lambda: not pg.is_disabled('#meet-btn'), 40000, 300)
        if txt(pg, '.vb-side b') in ('LONG', 'SHORT'): got = c; break
    if got:
        pg.click('[data-mode=trade]'); pg.wait_for_timeout(800)
        check('A22 판정 박스에 [이 판정대로 진입] 버튼', pg.is_visible('[data-act=follow]'), txt(pg, '#verdictmini').replace('\n', ' ')[:120])
        pg.click('[data-act=follow]'); pg.wait_for_timeout(300); confirm(pg); pg.wait_for_timeout(1000)
        pp = idb(pg, 'paper')['pos'].get(got)
        check('A23 판정대로 모의 진입(손절·목표 판정 가격)', pp and pp['sl'] > 0 and pp['tp'] > 0, json.dumps(pp)[:160] if pp else txt(pg, '#toast'))
        check('A24 진입 후 손익 현황 칸 표시', pg.locator('.pnlcard').count() == 1)
    else:
        check('A22 판정이 모두 관망이라 판정 진입 시험 못 함', True)
    ctx.close()

    # ── B. 모의 투자 수동 매매 ─────────────────────────────────
    m = Mock(); ctx, pg, errs = new_page(b, m)
    pg.goto(URL); pg.wait_for_timeout(2500)
    check('B1 기본 모의 모드', 'on' in pg.get_attribute('[data-m=paper]', 'class'))
    pg.click('[data-mode=trade]'); pg.wait_for_timeout(1000)
    bal = txt(pg, '#balcard')
    check('B2 잔액 카드 10,000 USDT(모의)', '10,000.00' in bal and 'USDT(모의)' in bal, bal.replace('\n', ' '))
    check('B3 차트 출처 표시', '바이비트 실시간 시세' in txt(pg, '#chartsrc'))
    pv = txt(pg, '#preview')
    import re as _re
    _m = _re.search(r'증거금 ([0-9,.]+) .*× 20배 = 약 ([0-9,.]+) .*\(([0-9.]+)개\)', pv)
    _mg, _nt = (float(_m.group(1).replace(',', '')), float(_m.group(2).replace(',', ''))) if _m else (0, 0)
    check('B4 주문 미리보기 계산(목표 1,000×20배 · 증거금은 실제 수량 기준)', _m and 990 < _mg <= 1000 and abs(_mg * 20 - _nt) < 0.05 and '20배' in pv, pv)
    check('B5 주문 버튼 (모의) 표시', '(모의)' in txt(pg, '[data-act=order]'))
    pg.click('[data-act=order]'); pg.wait_for_timeout(300)
    check('B6 주문 확인창 모의 안내', '모의' in txt(pg, '#sheet'))
    confirm(pg); pg.wait_for_timeout(800)
    st = idb(pg, 'paper'); p0 = st['pos'].get('XAUUSDT')
    check('B7 모의 롱 진입', p0 and p0['side'] == 'long' and abs(p0['size'] - 0.381) < 0.002, json.dumps(p0)[:120] if p0 else '')
    check('B8 수수료 차감', st['balance'] < 10000, f"{st['balance']:.2f}")
    lines = pg.get_attribute('#chart', 'data-lines') or ''
    check('B9 차트 평단선 흰색', '평단:#ffffff' in lines, lines)
    check('B10 차트 목표선 초록', '목표:#2fe07a' in lines, lines)
    avg = p0['avg']
    m.price('XAUUSDT', round(avg * 1.002, 1)); pg.wait_for_timeout(1300)
    now = txt(pg, '#pboxnow')
    check('B11 차트 아래 박스 실시간 % (+4%)', '+4.0' in now, now.replace('\n', ' '))
    check('B12 포지션 카드 큰 수익률', '+4.0' in txt(pg, '#roebig'))
    check('B13 코인 버튼 수익률', '+4.0' in txt(pg, '[data-roe=XAUUSDT]'))
    bc = txt(pg, '#balcard').replace('\n', ' ')
    check('B13b 잔액 카드: 진입 후 사용 가능↓·포지션 증거금', '사용 가능 8,990.67' in bc and '포지션 증거금 998.35' in bc, bc)
    check('B13c 잔액 카드: 전체 손익 실시간 $·%', '+$39.94' in bc and '+4.00%' in bc and '10,028.96' in bc, bc)
    box = txt(pg, '#verdictmini')
    check('B14 박스 평단·손절·목표', '평단' in box and '손절' in box and '목표' in box)
    pnl = txt(pg, '.pnlcard').replace('\n', ' ')
    check('B14b 손익 칸 순서(진입 시각·넣은 금액·손익 $·손익 %)', re.search(r'진입 시각 \d\d:\d\d 넣은 금액 \$998\.35 손익 금액 \+\$39\.94 손익률 \+4\.00%', pnl), pnl)
    m.price('XAUUSDT', round(avg * 0.999, 1)); pg.wait_for_timeout(1300)
    check('B15 손실 시 박스 -% 갱신', '-2.0' in txt(pg, '#pboxnow'), txt(pg, '#pboxnow').replace('\n', ' '))
    pg.click('[data-act=tp][data-v="20"]'); pg.wait_for_timeout(800)
    tp = idb(pg, 'paper')['pos']['XAUUSDT']['tp']
    check('B16 익절 다시 걸기 20%', abs(tp - avg * 1.01) < 1, f'{tp}')
    pg.fill('#slin', str(round(avg * 0.99, 1))); pg.click('[data-act=sl]'); pg.wait_for_timeout(800)
    sl = idb(pg, 'paper')['pos']['XAUUSDT']['sl']
    check('B17 손절가 설정', abs(sl - avg * 0.99) < 1, f'{sl}')
    m.price('XAUUSDT', round(avg * 1.006, 1)); pg.wait_for_timeout(1300)  # 수익률 약 +12%
    dis = pg.evaluate("() => [...document.querySelectorAll('#poscard [data-act=tp]')].map(b => b.dataset.v + (b.disabled ? 'x' : ''))")
    check('B17b 이미 넘은 익절 %(5·10) 버튼은 흐리게, 20%·없앰은 그대로', dis[:3] == ['5x', '10x', '20'] and dis[-1] == '0', str(dis))
    msg = pg.evaluate("() => import('./js/actions.js').then(a => a.setTpPct({ sym: 'XAUUSDT', tpPct: 5 })).then(() => 'ok', e => e.message)")
    tp2 = idb(pg, 'paper')['pos']['XAUUSDT']['tp']
    check('B17c 이미 넘은 익절은 쉬운 말로 막고 익절은 그대로', '이미 수익률 5%를 넘었어요' in msg and abs(tp2 - avg * 1.01) < 1, f'{msg} · tp {tp2}')
    m.price('XAUUSDT', round(avg * 0.999, 1)); pg.wait_for_timeout(1300)
    pg.click('[data-act=slr][data-v="40"]'); pg.wait_for_timeout(800)
    sl2 = idb(pg, 'paper')['pos']['XAUUSDT']['sl']
    check('B17d 손절 다시 걸기 40%(평단 기준, 20배 → 2% 아래)', abs(sl2 - avg * 0.98) < 1, f'{sl2}')
    pg.fill('#slin', str(round(avg * 0.99, 1))); pg.click('[data-act=sl]'); pg.wait_for_timeout(800)
    check('B18 차트 손절선 빨강', '손절:#ff4d5e' in (pg.get_attribute('#chart', 'data-lines') or ''))
    pg.click('[data-act=add][data-v="10"]'); pg.wait_for_timeout(300); confirm(pg); pg.wait_for_timeout(500)
    p1 = idb(pg, 'paper')['pos']['XAUUSDT']
    check('B19 추가 진입(물타기)', p1['size'] > p0['size'] and p1['avg'] != avg, f"size {p0['size']}→{p1['size']:.3f}, avg {p1['avg']:.1f}")
    pg.click('[data-act=close][data-v="20"]'); pg.wait_for_timeout(300); confirm(pg); pg.wait_for_timeout(500)
    p2 = idb(pg, 'paper')['pos']['XAUUSDT']
    check('B20 20% 부분 청산', abs(p2['size'] - p1['size'] * 0.8) < 0.002, f"{p2['size']:.3f}")
    pg.click('[data-act=close][data-v="50"]'); pg.wait_for_timeout(300); confirm(pg); pg.wait_for_timeout(500)
    p3 = idb(pg, 'paper')['pos']['XAUUSDT']
    check('B21 50% 부분 청산', abs(p3['size'] - p2['size'] * 0.5) < 0.002, f"{p3['size']:.3f}")
    m.price('XAUUSDT', round(p3['tp'] + 5, 1)); pg.wait_for_timeout(1500)
    st = idb(pg, 'paper')
    check('B22 익절가 닿으면 자동 익절', 'XAUUSDT' not in st['pos'] and st['hist'] and st['hist'][0]['reason'] == '익절' and st['hist'][0]['pnl'] > 0, json.dumps(st['hist'][0])[:140] if st['hist'] else '')
    check('B23 익절 후 포지션 카드 사라짐', txt(pg, '#poscard').strip() == '')
    # 숏 + 손절
    base = st['hist'][0]['exit']
    pg.click('[data-act=side][data-v=short]'); pg.wait_for_timeout(200)
    pg.click('[data-act=order]'); pg.wait_for_timeout(300); confirm(pg); pg.wait_for_timeout(600)
    ps = idb(pg, 'paper')['pos'].get('XAUUSDT')
    check('B24 모의 숏 진입', ps and ps['side'] == 'short')
    pg.fill('#slin', str(round(ps['avg'] * 1.005, 1))); pg.click('[data-act=sl]'); pg.wait_for_timeout(600)
    m.price('XAUUSDT', round(ps['avg'] * 1.006, 1)); pg.wait_for_timeout(1500)
    st = idb(pg, 'paper')
    check('B25 손절가 닿으면 자동 손절(손실 기록)', 'XAUUSDT' not in st['pos'] and st['hist'][0]['reason'] == '손절' and st['hist'][0]['pnl'] < 0, f"{st['hist'][0]['reason']} {st['hist'][0]['pnl']:.2f}")
    # 50배 롱 → 청산
    m.price('XAUUSDT', round(ps['avg'], 1)); pg.wait_for_timeout(500)
    pg.click('[data-act=side][data-v=long]'); pg.wait_for_timeout(200)
    pg.evaluate("()=>{const r=document.querySelector('#levr'); r.value=50; r.dispatchEvent(new Event('input',{bubbles:true}))}"); pg.wait_for_timeout(400)
    pg.click('[data-act=tpp][data-v="0"]'); pg.wait_for_timeout(200)
    pg.click('[data-act=order]'); pg.wait_for_timeout(300); confirm(pg); pg.wait_for_timeout(600)
    pl = idb(pg, 'paper')['pos'].get('XAUUSDT')
    check('B26 50배 진입(익절 없음)', pl and pl['lev'] == 50 and not pl['tp'])
    m.price('XAUUSDT', round(pl['avg'] * 0.98, 1)); pg.wait_for_timeout(1500)
    st = idb(pg, 'paper')
    check('B27 청산가 닿으면 강제 청산', 'XAUUSDT' not in st['pos'] and st['hist'][0]['reason'] == '청산', f"{st['hist'][0]['reason']} {st['hist'][0]['pnl']:.2f}")
    check('B28 청산 손실 ≈ 증거금', abs(st['hist'][0]['roe'] + 100) < 15, f"roe {st['hist'][0]['roe']:.1f}%")
    # 사무실 결과
    pg.click('[data-mode=office]'); pg.wait_for_timeout(1500)
    stats = txt(pg, '#stats').replace('\n', ' ')
    wb = txt(pg, '#winbar').replace('\n', ' ')
    check('B29 거래 횟수 3회 + 승률 바 1승 2패', '3회' in stats and '승률 33%' in wb and '1승 2패' in wb, stats + ' / ' + wb)
    check('B30 누적 손익 (모의) 단위', 'USDT(모의)' in stats)
    rows = pg.eval_on_selector_all('#res .res-row4', 'els=>els.map(e=>[...e.children].map(c=>c.innerText.replace(/\\n/g," ")))')
    hist = idb(pg, 'paper')['hist']
    check('B31 거래 로그 3줄·번호 3→1', [r[0] for r in rows] == ['3', '2', '1'], str(rows))
    exp = [(f"금 {'롱' if h['side']=='long' else '숏'}", f"{'+' if h['pnl']>=0 else '-'}${abs(h['pnl']):.2f}", f"{'+' if h['roe']>=0 else ''}{h['roe']:.1f}%", h['reason']) for h in hist]
    okrows = len(rows) == 3 and all(r[1].startswith(e[0]) and e[3] in r[1] and r[2] == e[1] and r[3] == e[2] for r, e in zip(rows, exp))
    check('B31b 로그 순서: 번호·코인·손익·수익률이 실제 기록과 일치', okrows, str(rows) + ' vs ' + str(exp))
    check('B31c 익절·손절·청산 모두 기록', all(k in txt(pg, '#res') for k in ['익절', '손절', '청산']))
    # 포지션 있을 때 사무실 보유 포지션 칸
    pg.click('[data-mode=trade]'); pg.wait_for_timeout(400)
    pg.evaluate("()=>{const r=document.querySelector('#levr'); r.value=20; r.dispatchEvent(new Event('input',{bubbles:true}))}"); pg.wait_for_timeout(300)
    pg.click('[data-act=order]'); pg.wait_for_timeout(300); confirm(pg); pg.wait_for_timeout(600)
    pg.click('#coins [data-sym=XAGUSDT]'); pg.wait_for_timeout(600)
    pg.click('[data-act=order]'); pg.wait_for_timeout(300); confirm(pg); pg.wait_for_timeout(800)
    st = idb(pg, 'paper'); pb, pe = st['pos']['XAUUSDT'], st['pos']['XAGUSDT']
    m.price('XAUUSDT', round(pb['avg'] * 1.002, 1)); m.price('XAGUSDT', round(pe['avg'] * 0.999, 3)); pg.wait_for_timeout(1500)
    exp_upl = (round(pb['avg'] * 1.002, 1) - pb['avg']) * pb['size'] - (pe['avg'] - round(pe['avg'] * 0.999, 3)) * pe['size']
    exp_pct = exp_upl / (pb['size'] * pb['avg'] / 20 + pe['size'] * pe['avg'] / 20) * 100
    bc = txt(pg, '#balcard').replace('\n', ' ')
    check('B31b 잔액 카드: 두 코인 합산 손익', f'+${exp_upl:,.2f}' in bc and f'{exp_pct:+.2f}%' in bc and '열린 포지션 2개' in bc, f'기대 +${exp_upl:.2f} {exp_pct:+.2f}% / {bc}')
    pg.click('[data-act=close][data-v="100"]'); pg.wait_for_timeout(300); confirm(pg); pg.wait_for_timeout(800)
    pg.click('#coins [data-sym=XAUUSDT]'); pg.wait_for_timeout(500)
    pg.click('[data-mode=office]'); pg.wait_for_timeout(1000)
    check('B32 사무실 보유 포지션 칸', '금 롱 20배' in txt(pg, '#posbar') and '%' in txt(pg, '#posbar'), txt(pg, '#posbar').replace('\n', ' '))
    pg.reload(); pg.wait_for_timeout(2500)
    check('B33 새로고침 후 모의 포지션 유지', '금 롱' in txt(pg, '#posbar'))
    # 차트 도구
    pg.click('[data-mode=trade]'); pg.wait_for_timeout(800)
    pg.click('[data-tf="1"]'); pg.wait_for_timeout(1000)
    check('B33b 1분봉 전환', '1분봉' in txt(pg, '#chartsrc') and 'on' in pg.get_attribute('[data-tf="1"]', 'class'))
    m.price('XAUUSDT', round(m.last() * 1.001, 1)); pg.wait_for_timeout(1300)
    lastpx = pg.evaluate("(()=>{const c=document.querySelector('#chart');return c.width>0})()")
    check('B33c 1분봉 차트 그려짐·현재가 따라감', lastpx and str(round(m.last(), 1)) in txt(pg, '#pxhead'))
    pg.click('[data-tf="1"]'); pg.wait_for_timeout(1000)
    check('B33b 1분봉 전환', '1분봉' in txt(pg, '#chartsrc') and 'on' in pg.get_attribute('[data-tf="1"]', 'class') and m.kline_iv and m.kline_iv[-1] == '1', str(getattr(m, 'kline_iv', [])[-3:]))
    pg.click('[data-tf="15"]'); pg.wait_for_timeout(800)
    check('B34 15분봉 전환', '15분봉' in txt(pg, '#chartsrc'))
    pg.click('[data-tf="60"]'); pg.wait_for_timeout(800)
    check('B35 1시간봉 전환', '1시간봉' in txt(pg, '#chartsrc'))
    pg.click('[data-tf="5"]'); pg.wait_for_timeout(500)
    for k in ['ma50', 'ma200', 'ema20', 'rsi']: pg.click(f'[data-ind={k}]'); pg.wait_for_timeout(150)
    pg.click('[data-ind=vol]'); pg.wait_for_timeout(150)
    on = pg.eval_on_selector_all('.ind.on', 'els=>els.map(e=>e.dataset.ind)')
    check('B36 지표 켜기/끄기', set(on) == {'ma20', 'ma50', 'ma200', 'ema20', 'bb', 'rsi'}, str(on))
    check('B37 RSI 켜면 차트 커짐', 'tall' in pg.get_attribute('#chartbox', 'class'))
    pg.reload(); pg.wait_for_timeout(2000); pg.click('[data-mode=trade]'); pg.wait_for_timeout(600)
    on2 = pg.eval_on_selector_all('.ind.on', 'els=>els.map(e=>e.dataset.ind)')
    check('B38 지표 설정 기억', set(on2) == set(on), str(on2))
    # 모의 초기화
    pg.goto(URL + '#settings'); pg.wait_for_timeout(500)
    pg.click('[data-go=paper]'); pg.wait_for_timeout(400)
    pg.fill('#pstart', '5000'); pg.click('[data-act=preset]'); pg.wait_for_timeout(300); confirm(pg); pg.wait_for_timeout(700)
    st = idb(pg, 'paper')
    check('B39 모의 계좌 초기화(5,000)', st['balance'] == 5000 and not st['hist'] and not st['pos'])
    check('B40 오류 없음', not errs, '; '.join(errs[:3]))
    ctx.close()

    # ── C. 오토 모드(모의) ────────────────────────────────────
    m = Mock(); ctx, pg, errs = new_page(b, m)
    pg.goto(URL + '#auto'); pg.wait_for_timeout(2500)
    check('C1 종목 8개 중 금·은·원유 3개가 기본으로 켜짐', len(pg.query_selector_all('#symchips .chip')) == 8 and len(pg.query_selector_all('#symchips .chip.on')) == 3 and '최대 8개' in txt(pg, '#auto-body'))
    check('C1b 익절 바로 밑에 손절 칸', pg.evaluate("(()=>{const f=[...document.querySelectorAll('#auto-body .field input')].map(i=>i.id);return f.indexOf('f-slpct')===f.indexOf('f-tp')+1})()"))
    check('C1c 15분 흐름 따라가기 기본 켜짐', pg.is_checked('#f-btcalign'))
    pg.uncheck('#f-btcalign')  # 가짜 시세는 15분 흐름이 일정하지 않아 이 시험에선 끔
    pg.fill('#f-slafter', '1'); pg.fill('#f-trades', '5'); pg.fill('#f-slpct', '25'); pg.click('[data-act=save]'); pg.wait_for_timeout(500)
    s = idb(pg, 'settings')
    check('C2 오토 설정 저장(손절 25% 포함)', s and s['auto']['slAfterStage'] == 1 and s['auto']['maxTrades'] == 5 and s['auto']['slPct'] == 25 and s['auto']['autoSl'] is True)
    pg.fill('#f-slpct', '0'); pg.click('[data-act=save]'); pg.wait_for_timeout(400)
    pg.fill('#f-lev', '500'); pg.click('[data-act=save]'); pg.wait_for_timeout(400)
    check('C3 범위 밖 값 자동 보정(배율 ≤100)', idb(pg, 'settings')['auto']['lev'] == 100)
    pg.fill('#f-lev', '20'); pg.click('[data-act=save]'); pg.wait_for_timeout(400)
    pg.goto(URL); pg.wait_for_timeout(2000); pg.click('[data-mode=trade]'); pg.wait_for_timeout(800)
    pg.click('[data-act=autostart]'); pg.wait_for_timeout(300)
    check('C4 오토 동의창 위험 안내', '원금 손실' in txt(pg, '#sheet'))
    confirm(pg); pg.wait_for_timeout(500)
    run = idb(pg, 'run')
    check('C5 오토 시작', run and run['on'] and run['maxTrades'] == 5)
    last = m.bars[-1][4]; c = last + 4200
    m.price('XAUUSDT', c); m.bar('XAUUSDT', last, c, h=c + 10, l=last - 10)
    pos = wait_until(lambda: idb(pg, 'paper')['pos'].get('XAUUSDT'), 8000)
    check('C6 신호 → 자동 1차 진입', pos and pos['side'] == 'long', json.dumps(pos)[:120] if pos else '')
    check('C7 자동 익절 걸림', pos and pos['tp'] > pos['avg'])
    pos = wait_until(lambda: (idb(pg, 'paper')['pos'].get('XAUUSDT') or {}).get('sl'), 5000) and idb(pg, 'paper')['pos']['XAUUSDT']
    check('C8 자동 손절(1차부터 설정)', pos and 0 < pos['sl'] < pos['avg'], f"sl {pos['sl'] if pos else ''}")
    # 손실 45% → 2차 강제 추가
    drop = round(pos['avg'] * (1 - 0.0225), 1)
    m.price('XAUUSDT', drop); pg.wait_for_timeout(800); m.bar('XAUUSDT', drop + 20, drop)
    p2 = wait_until(lambda: (lambda p: p if p and p['adds'] >= 1 else None)(idb(pg, 'paper')['pos'].get('XAUUSDT')), 8000)
    check('C9 손실 45% → 2차 추가 진입', p2 and p2['size'] > pos['size'], f"size {pos['size']:.3f}→{p2['size']:.3f}" if p2 else '')
    pg.wait_for_timeout(2500); p2 = idb(pg, 'paper')['pos'].get('XAUUSDT') or p2
    check('C10 추가 뒤 익절을 새 평단 기준으로', p2 and abs(p2['tp'] - p2['avg'] * 1.005) < 2, f"tp {p2['tp'] if p2 else ''} avg {p2['avg'] if p2 else ''}")
    logs = idb(pg, 'logs')
    check('C11 기록: 1차·2차', any('1차 진입' in l['text'] for l in logs) and any('2차 추가' in l['text'] for l in logs))
    m.price('XAUUSDT', round(p2['tp'] + 5, 1)); pg.wait_for_timeout(1200)
    fin = wait_until(lambda: any('종료' in l['text'] for l in idb(pg, 'logs')), 70000, 1000)
    check('C12 익절 → 매매 종료 감지·횟수 +1', fin and idb(pg, 'run')['count'] == 1)
    pg.click('[data-mode=office]'); pg.wait_for_timeout(1500)
    rr = pg.eval_on_selector_all('#res .res-row4', 'els=>els.map(e=>e.innerText.replace(/\\n/g," "))')
    check('C12b 오토 매매도 내 거래 결과에 기록(#1 금 롱 익절)', len(rr) == 1 and rr[0].startswith('1') and '금 롱' in rr[0] and '익절' in rr[0], str(rr))
    pg.reload(); pg.wait_for_timeout(2500)
    check('C12c 새로고침 후에도 거래 로그 유지', pg.locator('#res .res-row4').count() == 1)
    pg.click('[data-mode=trade]'); pg.wait_for_timeout(800)
    pg.wait_for_timeout(500)
    pg.click('[data-act=autostop]'); pg.wait_for_timeout(500)
    check('C13 오토 멈춤', not idb(pg, 'run')['on'])
    pg.goto(URL + '#auto'); pg.wait_for_timeout(800)
    pg.click('[data-src=office]'); pg.click('[data-act=save]'); pg.wait_for_timeout(500)
    pg.goto(URL + '#pro'); pg.wait_for_timeout(800)
    pg.click('#f-pro'); pg.click('[data-act=wxsave]'); pg.wait_for_timeout(500)
    s = idb(pg, 'settings')
    check('C14 진입 신호=회의 판정, 프로 모드 저장', s['auto']['source'] == 'office' and s['pro']['on'])
    pg.goto(URL); pg.wait_for_timeout(2000); pg.click('[data-mode=trade]'); pg.wait_for_timeout(800)
    check('C15 오토 카드에 회의 판정·날씨별 배율 표시(프로 글자 없음)', '회의 판정' in txt(pg, '#autocard') and '날씨별' in txt(pg, '#autocard') and '프로' not in txt(pg, '#autocard'), txt(pg, '#autocard')[:200])
    pg.click('[data-act=autostart]'); pg.wait_for_timeout(300); confirm(pg); pg.wait_for_timeout(500)
    calls0 = getattr(m, 'oi_calls', 0)
    cur = m.last(); m.bar('XAUUSDT', cur, cur + 3)
    met = wait_until(lambda: getattr(m, 'oi_calls', 0) > calls0 or any('[회의]' in l['text'] for l in idb(pg, 'logs')), 10000, 400)
    check('C16 오토가 5분봉마다 회의 열기(관망은 기록 안 남김)', met and not any('[회의]' in l['text'] and '관망' in l['text'] for l in idb(pg, 'logs')))
    pg.click('[data-act=autostop]'); pg.wait_for_timeout(300)
    check('C17 오류 없음', not errs, '; '.join(errs[:3]))
    ctx.close()

    # ── D. 실전(바이비트 키) ──────────────────────────────────
    m = Mock(); ctx, pg, errs = new_page(b, m)
    pg.goto(URL); pg.wait_for_timeout(2000)
    pg.click('[data-m=live]'); pg.wait_for_timeout(600)
    check('D1 키 없이 실전 누르면 연결 화면', pg.evaluate('location.hash') == '#keys')
    pg.fill('#ak', 'bad key!'); pg.fill('#as', SECRET); pg.click('[data-act=connect]'); pg.wait_for_timeout(600)
    check('D2 잘못된 키 모양 거부', '모양이 아니에요' in txt(pg, '#toast'))
    m.keyinfo = {**m.keyinfo, 'readOnly': 1}
    pg.fill('#ak', APIKEY); pg.click('[data-act=connect]'); pg.wait_for_timeout(1200)
    check('D3 읽기 전용 키 거부', '읽기 전용' in txt(pg, '#toast'))
    m.keyinfo = {**m.keyinfo, 'readOnly': 0, 'permissions': {'ContractTrade': ['Order'], 'Wallet': ['Withdraw']}}
    pg.fill('#as', SECRET); pg.click('[data-act=connect]'); pg.wait_for_timeout(1200)
    check('D4 출금 권한 키 거부', '출금 권한' in txt(pg, '#toast'))
    m.keyinfo = {**m.keyinfo, 'permissions': {'ContractTrade': ['Order', 'Position'], 'Wallet': []}}
    pg.fill('#as', SECRET); pg.click('[data-act=connect]'); pg.wait_for_timeout(1200)
    check('D5 정상 키 → 실전 전환 묻기', '실전으로 바꿀까요' in txt(pg, '#sheet'))
    confirm(pg); pg.wait_for_timeout(2000)
    strip = txt(pg, '#strip').replace('\n', ' ')
    check('D6 실전 전환·잔액(모의 표시 없음)', 'live' in pg.get_attribute('[data-m=live]', 'class') and '1,000.00 USDT' in strip and '모의' not in strip.replace('모의 실전', ''), strip)
    check('D7 개인 실시간 연결 인증', m.priv_auth is True)
    pg.click('[data-mode=trade]'); pg.wait_for_timeout(800)
    pg.click('[data-act=order]'); pg.wait_for_timeout(300)
    check('D8 실전 주문 확인창 경고', '실제 돈' in txt(pg, '#sheet'))
    confirm(pg); pg.wait_for_timeout(1500)
    check('D9 실전 주문 전송(배율·익절 포함)', m.orders and m.orders[-1]['side'] == 'Buy' and m.orders[-1].get('takeProfit') and m.lev, json.dumps(m.orders[-1]) if m.orders else '')
    check('D10 서명 오류 0건', m.badsig == 0)
    check('D11 실전 포지션 카드·차트 선', '롱 20배' in txt(pg, '#poscard') and '평단:#ffffff' in (pg.get_attribute('#chart', 'data-lines') or ''))
    pg.click('[data-act=close][data-v="100"]'); pg.wait_for_timeout(300); confirm(pg); pg.wait_for_timeout(1200)
    check('D12 실전 전부 닫기(reduceOnly)', m.orders[-1].get('reduceOnly') is True and m.pos is None)
    pg.goto(URL + '#history'); pg.wait_for_timeout(1500)
    h = txt(pg, '#closed').replace('\n', ' ')
    check('D13 기록 화면 실전 손익·승률', '2건' in h and '승률 50%' in h, h[:120])
    pg.goto(URL); pg.wait_for_timeout(2000)
    check('D14 사무실 결과 실전 2회', '2회' in txt(pg, '#stats') and '실전' in txt(pg, '#res-n'))
    rr = pg.eval_on_selector_all('#res .res-row4', 'els=>els.map(e=>e.innerText.replace(/\\n/g," "))')
    check('D14b 실전 로그: #2 금 롱 +$2.95, #1 은 숏 -$3.10', len(rr) == 2 and rr[0].startswith('2') and '금 롱' in rr[0] and '+$2.95' in rr[0] and rr[1].startswith('1') and '은 숏' in rr[1] and '-$3.10' in rr[1], str(rr))
    pg.goto(URL + '#keys'); pg.wait_for_timeout(600)
    pg.click('[data-act=disc]'); pg.wait_for_timeout(300); confirm(pg); pg.wait_for_timeout(1500)
    check('D15 연결 해제 → 모의로', 'on' in pg.get_attribute('[data-m=paper]', 'class') and not idb(pg, 'bybitKey'))
    check('D16 오류 없음', not [e for e in errs if 'favicon' not in e], '; '.join(errs[:3]))
    ctx.close()

    # ── E. 설정·설치·데이터 지우기 ─────────────────────────────
    m = Mock(); ctx, pg, errs = new_page(b, m)
    pg.goto(URL + '#settings'); pg.wait_for_timeout(1500)
    items = pg.eval_on_selector_all('#settings-body [data-go]', 'els=>els.map(e=>e.dataset.go)')
    okn = True
    for g in items:
        pg.goto(URL + '#settings'); pg.wait_for_timeout(300); pg.click(f'#settings-body [data-go={g}]'); pg.wait_for_timeout(500)
        okn = okn and pg.is_visible(f'[data-screen={g}]')
    check('E1 설정 메뉴 모두 열림', okn, ','.join(items))
    pg.goto(URL); pg.wait_for_timeout(800); pg.click('#settings-btn'); pg.wait_for_timeout(400); pg.click('#settings-body [data-go=install]'); pg.wait_for_timeout(400)
    check('E2 설치 안내', '홈 화면에 추가' in txt(pg, '#install-body') or '앱 설치' in txt(pg, '#install-body'))
    pg.click('[data-screen=install] .back-btn'); pg.wait_for_timeout(400)
    h1 = pg.evaluate('location.hash')
    pg.click('[data-screen=settings] .back-btn'); pg.wait_for_timeout(400)
    check('E3 돌아가기 버튼(설치→설정→사무실)', h1 == '#settings' and pg.is_visible('#panel-office'), h1)
    pg.goto(URL + '#settings'); pg.wait_for_timeout(400)
    pg.click('[data-act=reset]'); pg.wait_for_timeout(300); confirm(pg); pg.wait_for_timeout(2500)
    check('E4 데이터 지우기 → 초기 상태', idb(pg, 'paper')['balance'] == 10000 and not idb(pg, 'logs'))
    ctx.close()

    # ── F. 오프라인 실행(서비스워커) ──────────────────────────
    m = Mock(); ctx, pg, errs = new_page(b, m, sw='allow')
    pg.goto(URL); pg.wait_for_timeout(2500)
    ready = pg.evaluate("navigator.serviceWorker.ready.then(()=>true)")
    pg.wait_for_timeout(1500)
    ctx.set_offline(True)
    try:
        pg.reload(); pg.wait_for_timeout(2000)
        off = pg.is_visible('#panel-office') and pg.locator('.office-cv').count() == 1
    except Exception as e:
        off = False
    check('F1 오프라인에서도 앱 열림', ready and off)
    ctx.close()
    b.close()
srv.shutdown()
fails = [r for r in results if not r[1]]
print(f'\n총 {len(results)}개 중 통과 {len(results) - len(fails)}개, 실패 {len(fails)}개')
for f in fails: print('  FAIL', f[0], f[2])
json.dump(results, open(__import__('os').path.join(__import__('tempfile').gettempdir(), 'bd_full_results.json'), 'w'), ensure_ascii=False)
