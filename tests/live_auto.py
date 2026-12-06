# 실전(가짜 바이비트)에서 오토: 회의 진입(익절·손절) · 같은 방향 추가 매수 · 한 기기만 돌리기 · 알림
import json, time
from playwright.sync_api import sync_playwright
from mock import Mock, serve, APIKEY, SECRET
PORT = 8183
exec(open('auto_both.py').read().split("with sync_playwright() as pw:")[0].split("PORT = 8143")[1].replace("URL = f'http://127.0.0.1:{PORT}/'", "URL = f'http://127.0.0.1:{PORT}/'"), globals())
def connect_live(pg):
    pg.goto(URL + '#keys'); pg.wait_for_timeout(800)
    pg.fill('#ak', APIKEY); pg.fill('#as', SECRET); pg.click('[data-act=connect]'); pg.wait_for_timeout(1500)
    confirm(pg); pg.wait_for_timeout(2500)
    pg.click('[data-mode=trade]'); pg.wait_for_timeout(800)
def run(pg): return idb(pg, 'run') or {}
with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=__import__('mock').CHROME_PATH, args=['--no-sandbox'])
    m, ctx, pg, errs = setup(b, {'auto': {'source': 'both', 'tf': '5', 'officeTf': '5', 'maxTrades': 10, 'follow': 'off', 'addMax': 2, 'addGapMin': 1, 'addConfirm': 1, 'officeConfirm': 1, 'officeMinConf': 50}}, bear=True)
    connect_live(pg)
    check('L0 실전 모드', 'live' in (pg.evaluate("()=>localStorage.getItem('gd.tradeMode')") or ''))
    start_auto(pg)
    r = run(pg)
    check('L1 오토 시작: 실전 · 이 기기 이름표·살아있음 표시', r.get('env') == 'live' and r.get('device') and r.get('hb'), json.dumps({k: r.get(k) for k in ['env', 'device', 'deviceName', 'hb']}))
    cur = m.last(); m.bar('XAUUSDT', cur + 3, cur); pg.wait_for_timeout(4000)
    o = m.orders[-1] if m.orders else {}
    t = (run(pg).get('trades') or {}).get('XAUUSDT', {})
    check('L2 회의 SHORT → 실전 주문(익절·손절 같이)', o.get('side') == 'Sell' and o.get('takeProfit') and o.get('stopLoss') and t.get('src') == 'office', json.dumps(o)[:160])
    n0 = len(m.orders)
    pg.wait_for_timeout(1500)
    check('L3 진입 알림(실전)', any(l.startswith('[알림] 금 숏 진입') for l in logs(pg)), str([l for l in logs(pg) if l.startswith('[알림]')][:2]))
    # 같은 방향 판정 → 추가 매수(간격 1분)
    ff(pg, 5 * 60); cur = m.last(); m.bar('XAUUSDT', cur + 3, cur); pg.wait_for_timeout(5000)
    t = (run(pg).get('trades') or {}).get('XAUUSDT', {})
    adds = [x for x in m.orders[n0:] if x.get('side') == 'Sell' and not x.get('reduceOnly')]
    check('L4 같은 방향 판정 → 실전 추가 매수', len(adds) == 1 and t.get('adds') == 1, f'{len(adds)} {json.dumps(t)[:120]} ' + str([l for l in logs(pg) if '추가' in l][:2]))
    ts = m.tpsl[-1] if m.tpsl else {}
    check('L5 추가 뒤 익절·손절 다시 걸기(trading-stop)', ts.get('takeProfit') and ts.get('stopLoss'), json.dumps(ts))
    pg.wait_for_timeout(1500)
    check('L6 추가 진입 알림', any('추가 진입' in l and l.startswith('[알림]') for l in logs(pg)))
    # 다른 기기가 돌리는 중이면 이 기기는 판단·주문 안 함
    r = run(pg); r['device'] = 'other-device'; r['deviceName'] = '아이패드'; r['hb'] = pg.evaluate('Date.now()')
    put(pg, 'run', r); pg.reload(); pg.wait_for_timeout(2500); pg.click('[data-mode=trade]'); pg.wait_for_timeout(800)
    check('L7 오토 카드: 아이패드에서 돌리는 중(보기만)', '아이패드에서 돌리는 중' in txt(pg, '#autocard'), txt(pg, '#autocard')[:120])
    m.pos = None  # 포지션이 닫혔다고 해도
    n1 = len(m.orders)
    ff(pg, 30); cur = m.last(); m.bar('XAUUSDT', cur + 3, cur); pg.wait_for_timeout(4000); ff(pg, 20)
    check('L8 보기 기기는 새 주문 안 냄', len(m.orders) == n1, f'{len(m.orders) - n1}개')
    check('L9 보기 기기는 끝난 매매 정리도 안 함(횟수 그대로)', run(pg).get('count') == r.get('count'))
    # 3분 넘게 소식 없으면 이어받음
    ff(pg, 200); pg.wait_for_timeout(3000)
    r2 = run(pg)
    check('L10 3분 넘게 조용하면 이 기기가 이어받음', r2.get('device') not in (None, 'other-device'), json.dumps({k: r2.get(k) for k in ['device', 'deviceName']}) + str([l for l in logs(pg) if '이어서' in l][:1]))
    check('L11 이어받은 뒤 끝난 매매 정리', r2.get('count', 0) >= 1 and 'XAUUSDT' not in (r2.get('trades') or {}), json.dumps(r2.get('trades'))[:80])
    # 다른 모드(모의) 오토가 돌고 있어도 실전 기기가 멈추지 않음
    r3 = dict(run(pg)); r3['env'] = 'paper'; r3['on'] = True; r3.pop('device', None)
    put(pg, 'run', r3); pg.reload(); pg.wait_for_timeout(3000)
    check('L12 모의 오토(서버가 돌리는 것)를 실전 기기가 멈추지 않음', run(pg).get('on') is True and not any('모의/실전이 바뀌어' in l for l in logs(pg)[:5]))
    # 모드 바꾸기: 모의 오토가 돌 땐 실전으로 넘어가도 됨 · 실전 오토가 돌 땐 끄고 모의로
    pg.click('[data-m=paper]'); pg.wait_for_timeout(1500)
    pg.click('[data-m=live]'); pg.wait_for_timeout(2000)
    mode = pg.evaluate("()=>localStorage.getItem('gd.tradeMode')")
    check('M1 모의 오토가 켜져 있어도 실전으로 바꿀 수 있음(모의 오토는 그대로)', 'live' in (mode or '') and run(pg).get('on') is True and run(pg).get('env') == 'paper', f'{mode} {run(pg).get("env")} {run(pg).get("on")}')
    pg.click('[data-mode=trade]'); pg.wait_for_timeout(800)
    check('M2 실전 오토 카드: 모의 오토가 도는 중이라고 알려주고 켜기 버튼', '모의 오토가' in txt(pg, '#autocard') and pg.locator('[data-act=autostart]').count() == 1, txt(pg, '#autocard')[:120])
    pg.click('[data-act=autostart]'); pg.wait_for_timeout(300)
    sheet = txt(pg, '#sheet')
    confirm(pg); pg.wait_for_timeout(1200)
    check('M3 실전 오토 켜기: 모의 오토는 멈추고 실전으로 바뀐다고 안내 → 실전 오토', '모의 오토는 멈추고' in sheet and run(pg).get('env') == 'live' and run(pg).get('on') is True, sheet[:120] + json.dumps({k: run(pg).get(k) for k in ['env', 'on']}))
    pg.click('[data-m=paper]'); pg.wait_for_timeout(300)
    sheet = txt(pg, '#sheet')
    confirm(pg); pg.wait_for_timeout(2000)
    mode = pg.evaluate("()=>localStorage.getItem('gd.tradeMode')")
    check('M4 실전 오토 중 모의로 → 확인 후 실전 오토 끄고 모의로', '실전 오토를 끄고' in sheet and run(pg).get('on') is False and 'paper' in (mode or ''), f'{sheet[:60]} {mode} {run(pg).get("on")}')
    check('L13 오류 없음', not errs, str(errs[:2]))
    b.close()
srv.shutdown()
fails = [r for r in results if not r[1]]
print(f'\n총 {len(results)}개 중 통과 {len(results) - len(fails)}개, 실패 {len(fails)}개')
