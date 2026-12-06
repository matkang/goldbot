# 회의 판정 '패스' 버튼
import json, time
from playwright.sync_api import sync_playwright
from mock import Mock, serve
PORT = 8181; URL = f'http://127.0.0.1:{PORT}/'
srv = serve(PORT); res = []
def check(n, ok, d=''): res.append(ok); print(('PASS ' if ok else 'FAIL ') + n + (f'  — {d}' if d else ''), flush=True)
PUT = "([k,v]) => new Promise(r=>{const q=indexedDB.open('golddesk',1);q.onupgradeneeded=()=>q.result.createObjectStore('kv');q.onsuccess=()=>{const tx=q.result.transaction('kv','readwrite');tx.objectStore('kv').put(v,k);tx.oncomplete=()=>r(true)}})"
with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=__import__('mock').CHROME_PATH, args=['--no-sandbox'])
    m = Mock(); ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, service_workers='block')
    ctx.add_init_script("localStorage.setItem('gd.guideSeen','1');localStorage.setItem('gd.welcomed','true');localStorage.setItem('gd.ibClosed','true');localStorage.setItem('gd.testNoAlert','1');localStorage.setItem('gd.sym', JSON.stringify('XAUUSDT'));"); m.attach(ctx)
    pg = ctx.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(URL + 'manifest.webmanifest')
    now = int(time.time() * 1000)
    meet = {'sym': 'XAUUSDT', 'final': 'short', 'conf': 81, 'decidedAt': now - 60000, 'price': 60000, 'summary': '숏 우세', 'plan': {'entry': 60000, 'sl': 61800, 'tp': 56400}}
    pg.evaluate(PUT, ['meets', {'XAUUSDT': meet}])
    pg.evaluate(PUT, ['settings', {'auto': {'follow': 'off'}}])
    pg.goto(URL); pg.wait_for_timeout(2500)
    pg.click('[data-mode=trade]'); pg.wait_for_timeout(1500)
    check('P1 판정대로 진입 옆에 패스 버튼', pg.is_visible('.follow-row [data-act=follow]') and pg.is_visible('.follow-row [data-act=pass]'))
    r1 = pg.eval_on_selector('.follow-row [data-act=follow]', 'e=>e.getBoundingClientRect().toJSON()'); r2 = pg.eval_on_selector('.follow-row [data-act=pass]', 'e=>e.getBoundingClientRect().toJSON()')
    check('P2 같은 줄에 나란히', abs(r1['top'] - r2['top']) < 2 and r2['left'] > r1['left'], f"{r1['top']},{r2['top']}")
    pg.click('[data-act=pass]'); pg.wait_for_timeout(800)
    t = pg.inner_text('#verdictmini')
    check('P3 패스 → 진입 버튼 사라지고 "패스" 표시', '패스' in t and not pg.query_selector('[data-act=follow]'), t[:60])
    check('P4 저장(설정·다른 기기용)', json.loads(pg.evaluate("()=>localStorage.getItem('gd.passed')")).get('XAUUSDT') == meet['decidedAt'])
    pg.reload(); pg.wait_for_timeout(2500); pg.click('[data-mode=trade]'); pg.wait_for_timeout(1200)
    check('P5 다시 열어도 패스 유지', '패스' in pg.inner_text('#verdictmini') and not pg.query_selector('[data-act=follow]'))
    pg.click('[data-act=unpass]'); pg.wait_for_timeout(800)
    check('P6 되돌리기 → 진입 버튼 다시', pg.is_visible('[data-act=follow]'))
    # 새 판정이 나오면 다시 보임
    pg.click('[data-act=pass]'); pg.wait_for_timeout(500)
    meet2 = dict(meet, decidedAt=now); pg.evaluate(PUT, ['meets', {'XAUUSDT': meet2}])
    pg.reload(); pg.wait_for_timeout(2500); pg.click('[data-mode=trade]'); pg.wait_for_timeout(1200)
    check('P7 새 판정이면 다시 진입 버튼', pg.is_visible('[data-act=follow]'))
    meet3 = dict(meet, decidedAt=now - 31 * 60000); pg.evaluate(PUT, ['meets', {'XAUUSDT': meet3}])
    pg.reload(); pg.wait_for_timeout(2500); pg.click('[data-mode=trade]'); pg.wait_for_timeout(1200)
    check('P9 30분 넘은 판정(포지션 없음) → 판정 박스째 숨김', pg.inner_text('#verdictmini').strip() == '', pg.inner_text('#verdictmini')[:60])
    meet4 = dict(meet, decidedAt=now); pg.evaluate(PUT, ['meets', {'XAUUSDT': meet4}])
    pg.reload(); pg.wait_for_timeout(2500); pg.click('[data-mode=trade]'); pg.wait_for_timeout(1200)
    pg.click('[data-act=autostart]'); pg.wait_for_timeout(300); pg.click('#sheet [data-r="1"]'); pg.wait_for_timeout(1500)
    check('P10 오토가 이 종목을 맡으면 판정 진입 버튼 숨김', not pg.query_selector('[data-act=follow]') and '오토 모드가 이 종목을 맡고' in pg.inner_text('#verdictmini'), pg.inner_text('#verdictmini')[:80])
    pg.evaluate("()=>{}")
    LOGPUT = "([k,v]) => new Promise(r=>{const q=indexedDB.open('golddesk',1);q.onsuccess=()=>{const tx=q.result.transaction('kv','readwrite');tx.objectStore('kv').put(v,k);tx.oncomplete=()=>r(true)}})"
    lg = pg.evaluate("()=>new Promise(r=>{const q=indexedDB.open('golddesk',1);q.onsuccess=()=>{const g=q.result.transaction('kv').objectStore('kv').get('logs');g.onsuccess=()=>r(g.result||[])}})")
    lg.insert(0, {'t': int(time.time() * 1000), 'kind': 'info', 'sym': 'XAUUSDT', 'text': '[회의] 금 롱 진입 판단이지만 BTC 흐름(내림)과 반대라 건너뜀'})
    pg.evaluate(LOGPUT, ['logs', lg]); pg.reload(); pg.wait_for_timeout(2500); pg.click('[data-mode=trade]'); pg.wait_for_timeout(1200)
    t = pg.inner_text('#verdictmini')
    check('P11 오토가 안 들어가는 이유 표시', '안 들어가는 이유' in t and 'BTC 흐름(내림)과 반대라 건너뜀' in t, t[-120:])
    check('P8 오류 없음', not errs, str(errs[:2]))

    b.close()
srv.shutdown()
print(f'\n총 {len(res)}개 중 통과 {sum(res)}개')
