# 서버에 로그인 안 한 기기에서 실전 오토를 켤 때: 서버 오토와 겹칠 수 있다는 경고(+ 이미 열린 포지션)
import json
from playwright.sync_api import sync_playwright
from mock import Mock, serve, APIKEY, SECRET
PORT = 8195
exec(open('auto_both.py').read().split("with sync_playwright() as pw:")[0].split("PORT = 8143")[1], globals())
def connect_live(pg):
    pg.goto(URL + '#keys'); pg.wait_for_timeout(800)
    pg.fill('#ak', APIKEY); pg.fill('#as', SECRET); pg.click('[data-act=connect]'); pg.wait_for_timeout(1500)
    confirm(pg); pg.wait_for_timeout(2500)
    pg.click('[data-mode=trade]'); pg.wait_for_timeout(800)
with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=__import__('mock').CHROME_PATH, args=['--no-sandbox'])
    # 모의: 경고 없음
    m, ctx, pg, errs = setup(b, {'auto': {'follow': 'off'}})
    pg.click('[data-act=autostart]'); pg.wait_for_timeout(300)
    check('W1 모의 오토 켜기엔 겹침 경고 없음', '한 기기에서만 켜세요' not in txt(pg, '#sheet'))
    pg.click('#sheet [data-r="0"]'); pg.wait_for_timeout(300)
    ctx.close()
    # 실전 + 다른 곳이 연 포지션
    m, ctx, pg, errs = setup(b, {'auto': {'follow': 'off'}})
    m.pos = {'symbol': 'XAGUSDT', 'side': 'Sell', 'size': '0.060', 'avgPrice': '1350', 'leverage': '20', 'markPrice': '1350', 'liqPrice': '1577', 'takeProfit': '', 'stopLoss': '', 'unrealisedPnl': '0', 'positionIM': '4', 'positionValue': '81', 'positionIdx': 0}
    connect_live(pg)
    pg.click('[data-act=autostart]'); pg.wait_for_timeout(500)
    sh = txt(pg, '#sheet')
    check('W2 실전 → 겹침 경고', '한 기기에서만 켜세요' in sh and '오토 두 개' in sh, sh[:160])
    check('W3 이미 열린 포지션 알려줌', '열린 포지션이 있어요(은 숏)' in sh, sh[:300])
    check('W4 경고 줄은 주황색(warn)', pg.evaluate("() => [...document.querySelectorAll('#sheet .sheet-lines p.warn')].length") == 2)
    confirm(pg); pg.wait_for_timeout(800)
    r = idb(pg, 'run') or {}
    check('W5 그래도 켜면 켜짐', r.get('on') is True and r.get('env') == 'live')
    check('W6 오토 카드에도 경고', pg.query_selector('#dup-warn') is not None and '한 기기에서만 켜세요' in txt(pg, '#autocard'), txt(pg, '#autocard')[:200])
    check('W7 오류 없음', not errs, str(errs[:2]))
    b.close()
srv.shutdown()
print(f"\n총 {len(results)}개 중 통과 {sum(1 for r in results if r[1])}개")
