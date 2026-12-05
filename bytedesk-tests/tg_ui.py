# 텔레그램 카드 · 서버 누적 성적(가짜 서버 응답) — 실제 서버는 계정이 하나라 화면만 따로 확인
import json, time
from playwright.sync_api import sync_playwright
from mock import Mock, serve
PORT = 8177; URL = f'http://127.0.0.1:{PORT}/'
srv = serve(PORT); res = []
BASE = 'https://ywpdwcnzkykbbqocgzew.supabase.co'
def check(n, ok, d=''): res.append(ok); print(('PASS ' if ok else 'FAIL ') + n + (f'  — {d}' if d else ''), flush=True)
def txt(pg, sel): return pg.inner_text(sel) if pg.query_selector(sel) and pg.is_visible(sel) else ''
now = int(time.time() * 1000)
hist = [{'symbol': 'BTCUSDT', 'side': 'long', 'qty': 0.01, 'avg': 50000, 'exit': 50500, 'pnl': 5, 'roe': 10, 'lev': 10, 'reason': '익절', 'at': now - i * 600000, 'openedAt': now - i * 600000 - 300000} for i in range(3)]
paper = {'start': 10000, 'balance': 10500, 'pos': {}, 'levs': {}, 'hist': hist, 'at': now}
kv = [{'key': 'paper', 'value': paper, 'rev': 5}, {'key': 'beat', 'value': {'at': now, 'ms': 900, 'note': '{}'}, 'rev': 3}]
trades = [{'sym': h['symbol'], 'side': h['side'], 'qty': h['qty'], 'entry': h['avg'], 'exit': h['exit'], 'pnl': h['pnl'], 'lev': h['lev'], 'at': h['at'], 'roe': h['roe'], 'reason': h['reason'], 'src': 'office' if i % 2 else 'manual'} for i, h in enumerate(hist)]
agg = [{'src': 'manual', 'n': 300, 'wins': 200, 'pnl': 400.5}, {'src': 'office', 'n': 150, 'wins': 60, 'pnl': -100.25}]
ops = []; tg = {'on': False}
def handle(route):
    req = route.request; u = req.url
    def ok(v, st=200): route.fulfill(status=st, content_type='application/json', body=json.dumps(v), headers={'access-control-allow-origin': '*', 'access-control-allow-headers': '*'})
    if req.method == 'OPTIONS': return ok({})
    if '/rest/v1/kv' in u: return ok(kv)
    if '/rest/v1/trades' in u: return ok(trades)
    if '/rest/v1/rpc/trade_stats' in u: return ok(agg)
    if '/functions/v1/bd/act' in u:
        body = json.loads(req.post_data or '{}'); o = body.get('ops', []); ops.extend(o)
        out = {'ok': True, 'results': []}
        for x in o:
            if x['op'] == 'tgStatus': out['tg'] = dict(tg)
            if x['op'] == 'tgSetup':
                if not x.get('token', '').startswith('123456:'): return ok({'error': '봇 토큰 모양이 아니에요'}, 400)
                tg.update(on=True, bot='my_bd_bot', opts={}); out['tg'] = dict(tg)
            if x['op'] == 'tgOff': tg.clear(); tg['on'] = False; out['tg'] = {'on': False}
        if any(not x['op'].startswith('tg') and x['op'] != 'trades' for x in o): out['kv'] = kv
        return ok(out)
    return ok({})
with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=__import__('mock').CHROME_PATH, args=['--no-sandbox'])
    m = Mock(); ctx = b.new_context(viewport={'width': 390, 'height': 844}, service_workers='block')
    sess = json.dumps({'access': 'x', 'refresh': 'y', 'exp': now + 86400000, 'email': 'me@example.com'})
    ctx.add_init_script(f"localStorage.setItem('guideSeen','1');localStorage.setItem('ibClosed','true');localStorage.setItem('testNoAlert','1');localStorage.setItem('cloudSess', JSON.stringify({sess}));localStorage.setItem('cloudOn','1');")
    m.attach(ctx); ctx.route(BASE + '/**', handle)
    pg = ctx.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(URL); pg.wait_for_timeout(3500)
    check('T0 서버 연결 상태로 열림', '☁' in txt(pg, '#strip'), txt(pg, '#strip'))
    # 사무실 결과: 서버 누적(450건)
    pg.click('[data-mode=office]'); pg.wait_for_timeout(2000)
    stats = txt(pg, '#stats').replace('\n', ' '); wb = txt(pg, '#winbar').replace('\n', ' ')
    check('T1 거래 횟수 = 서버 전체 450회', '450회' in stats, stats)
    check('T2 승률 = 서버 전체 기준(260/450=58%)', '승률 58%' in wb and '260승 190패' in wb, wb)
    check('T3 누적 손익 = 서버 합계 +300.25', '+$300.25' in stats, stats)
    rows = pg.eval_on_selector_all('#res .res-row4 .rn', 'els=>els.map(e=>e.innerText)')
    check('T4 번호가 전체 기준(450,449,448)', rows == ['450', '449', '448'], str(rows))
    check('T5 "최근 3건만 · 전체 450건 기준" 안내', '전체 450건 기준' in txt(pg, '#res'))
    tabs = pg.query_selector('#srctabs')
    if tabs and tabs.is_visible():
        pg.click('[data-rs=office]'); pg.wait_for_timeout(1200)
        s2 = txt(pg, '#stats').replace('\n', ' ')
        check('T6 회의 탭 = 서버 회의 합계 150회', '150회' in s2 and '-$100.25' in s2, s2)
    else: check('T6 출처 탭 보임', False)
    # 매매 기록 화면
    pg.goto(URL + '#history'); pg.wait_for_timeout(2500)
    h = txt(pg, '#closed')
    check('T7 매매 기록: 전체 450건 중 최근 3건', '전체 450건 중 최근 3건' in h and '450건' in h, h[:160])
    check('T8 매매 기록 번호 #450부터', '#450' in h and '#448' in h)
    # 텔레그램 카드
    pg.goto(URL + '#settings'); pg.wait_for_timeout(500); pg.click('[data-go=cloud]'); pg.wait_for_timeout(1800)
    card = txt(pg, '#tgcard')
    check('T9 텔레그램 카드(꺼짐 + BotFather 안내)', '꺼짐' in card and 'BotFather' in card and '/newbot' in card, card[:100])
    pg.fill('#tg-token', 'nope'); pg.click('[data-act=tgon]'); pg.wait_for_timeout(1500)
    check('T10 잘못된 토큰 → 안내', '토큰 모양' in txt(pg, '#toast'), txt(pg, '#toast'))
    pg.fill('#tg-token', '123456:ABCDEFGHIJKLMNOPQRSTUVWXYZ'); pg.click('[data-act=tgon]'); pg.wait_for_timeout(1500)
    card = txt(pg, '#tgcard')
    check('T11 연결 → 연결됨 · @my_bd_bot', '연결됨' in card and '@my_bd_bot' in card, card[:80])
    check('T12 서버에 토큰 전달', any(o['op'] == 'tgSetup' and o['token'].startswith('123456:') for o in ops))
    pg.uncheck('[data-tgopt=daily]'); pg.wait_for_timeout(1000)
    check('T13 매일 요약 끄기 → 서버에 저장', any(o['op'] == 'tgOpts' and o['opts'] == {'daily': False} for o in ops), str([o for o in ops if o['op'] == 'tgOpts']))
    pg.click('[data-act=tgtest]'); pg.wait_for_timeout(1000)
    check('T14 시험 보내기', any(o['op'] == 'tgTest' for o in ops) and '시험' in txt(pg, '#toast'))
    pg.goto(URL + '#settings'); pg.wait_for_timeout(500); pg.click('[data-go=cloud]'); pg.wait_for_timeout(1800)
    check('T15 다시 열어도 연결됨 표시(서버 상태)', '연결됨' in txt(pg, '#tgcard'), txt(pg, '#tgcard')[:60])
    pg.click('[data-act=tgoff]'); pg.wait_for_timeout(1200)
    check('T16 끊기 → 꺼짐', '꺼짐' in txt(pg, '#tgcard'))
    check('T17 오류 없음', not errs, str(errs[:3]))
    b.close()
srv.shutdown()
print(f'\n총 {len(res)}개 중 통과 {sum(res)}개')
