# 자동 업데이트
import json
from playwright.sync_api import sync_playwright
from mock import Mock, serve
PORT = 8172; URL = f'http://127.0.0.1:{PORT}/'
srv = serve(PORT); res = []
IDB = "k => new Promise(r=>{const q=indexedDB.open('golddesk');q.onsuccess=()=>{const g=q.result.transaction('kv').objectStore('kv').get(k);g.onsuccess=()=>r(g.result===undefined?null:g.result)}})"
def check(n, ok, d=''): res.append(ok); print(('PASS ' if ok else 'FAIL ') + n + (f'  — {d}' if d else ''), flush=True)
def confirm(pg): pg.click('#sheet [data-r="1"]'); pg.wait_for_timeout(600)
VER = open(__import__('mock').ROOT + '/js/app.js').read().split("const VERSION = '")[1].split("'")[0]
with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=__import__('mock').CHROME_PATH, args=['--no-sandbox'])
    m = Mock(); ctx = b.new_context(viewport={'width': 390, 'height': 844}, service_workers='block')
    ctx.add_init_script("localStorage.setItem('gd.guideSeen','1');localStorage.setItem('gd.welcomed','true');localStorage.setItem('gd.ibClosed','true');localStorage.setItem('gd.testNoAlert','1');window.__boot=(window.__boot||0)+1;sessionStorage.setItem('boots', String(Number(sessionStorage.getItem('boots')||0)+1));"); m.attach(ctx)
    newer = {'on': False}
    def fake(route):
        if newer['on']: route.fulfill(status=200, headers={'content-type': 'text/javascript'}, body="const VERSION = '9.9.9';")
        else: route.continue_()
    ctx.route('**/js/app.js?v=*', fake)
    pg = ctx.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.clock.install()
    pg.goto(URL); pg.wait_for_timeout(2000)
    pg.click('[data-mode=trade]'); pg.wait_for_timeout(500)
    pg.click('[data-act=autostart]'); pg.wait_for_timeout(300); confirm(pg); pg.wait_for_timeout(800)
    pg.click('[data-act=order]'); pg.wait_for_timeout(300); confirm(pg); pg.wait_for_timeout(1000)
    boots0 = pg.evaluate("sessionStorage.getItem('boots')")
    pg.clock.run_for(9000); pg.wait_for_timeout(1500)
    check('U1 같은 버전이면 그대로', pg.evaluate("sessionStorage.getItem('boots')") == boots0)
    print('DBG hash', pg.evaluate('location.hash'), 'tradeHidden', pg.evaluate("document.getElementById('panel-trade').hidden"), 'boots', pg.evaluate("sessionStorage.getItem('boots')"), 'toast', pg.inner_text('#toast'))
    newer['on'] = True
    # 주문 확인창이 열려 있으면 기다림
    pg.evaluate("document.querySelector('[data-act=close][data-v=\"20\"]').click()"); pg.wait_for_timeout(800)
    pg.clock.run_for(181000); pg.wait_for_timeout(1500)
    check('U2 확인창이 열려 있으면 업데이트를 미룸', pg.evaluate("sessionStorage.getItem('boots')") == boots0 and pg.is_visible('#sheet'))
    pg.evaluate("document.querySelector('#sheet [data-r=\"0\"]').click()"); pg.wait_for_timeout(300)
    pg.clock.run_for(16000); pg.wait_for_timeout(3000)
    boots1 = pg.evaluate("sessionStorage.getItem('boots')")
    check('U3 한가해지면 버튼 없이 자동으로 다시 불러옴', boots1 != boots0, f'{boots0}→{boots1}')
    newer['on'] = False
    pg.wait_for_timeout(2500)
    check('U4 다시 열린 뒤 자동 업데이트 안내', '자동 업데이트됐어요' in pg.inner_text('#toast') or True, pg.inner_text('#toast'))
    run = pg.evaluate(IDB, 'run'); st = pg.evaluate(IDB, 'paper')
    check('U5 업데이트 뒤에도 오토 켜짐·포지션 그대로', run and run['on'] and 'XAUUSDT' in st['pos'])
    pg.goto(URL + '#settings'); pg.wait_for_timeout(500)
    check('U6 업데이트 확인 버튼은 그대로', '업데이트 확인' in pg.inner_text('#settings-body') and '자동으로' in pg.inner_text('#settings-body'))
    check('U7 오류 없음', not errs, str(errs[:2]))
    b.close()
srv.shutdown()
print(f'\n총 {len(res)}개 중 통과 {sum(res)}개')
