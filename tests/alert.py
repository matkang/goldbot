# 포지션 닫힘 알림
import json
from playwright.sync_api import sync_playwright
from mock import Mock, serve
PORT = 8165; URL = f'http://127.0.0.1:{PORT}/'
srv = serve(PORT); results = []
def check(name, ok, detail=''):
    results.append((name, bool(ok), detail)); print(('PASS ' if ok else 'FAIL ') + name + (f'  — {detail}' if detail else ''), flush=True)
IDB = "k => new Promise(r=>{const q=indexedDB.open('golddesk');q.onsuccess=()=>{const g=q.result.transaction('kv').objectStore('kv').get(k);g.onsuccess=()=>r(g.result===undefined?null:g.result)}})"
PUT = "([k,v]) => new Promise(r=>{const q=indexedDB.open('golddesk',1);q.onsuccess=()=>{const tx=q.result.transaction('kv','readwrite');tx.objectStore('kv').put(v,k);tx.oncomplete=()=>r(true)}})"
def txt(pg, sel): return pg.inner_text(sel) if pg.query_selector(sel) and pg.is_visible(sel) else ''
def confirm(pg): pg.click('#sheet [data-r="1"]'); pg.wait_for_timeout(600)
with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=__import__('mock').CHROME_PATH, args=['--no-sandbox'])
    m = Mock(); ctx = b.new_context(viewport={'width': 390, 'height': 844}, service_workers='block')
    ctx.add_init_script("localStorage.setItem('gd.guideSeen','1');localStorage.setItem('gd.welcomed','true');localStorage.setItem('gd.ibClosed','true');"); m.attach(ctx)
    pg = ctx.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(URL); pg.wait_for_timeout(2000); pg.click('[data-mode=trade]'); pg.wait_for_timeout(800)
    pg.click('[data-act=order]'); pg.wait_for_timeout(300); confirm(pg); pg.wait_for_timeout(1500)
    e = pg.inner_text('#toast')
    check('N0 진입하면 아래쪽 진입 알림', e.startswith('🔔') and '금 롱 진입' in e and '20배' in e and '증거금' in e and '수동' in e, e)
    p = pg.evaluate(IDB, 'paper')['pos']['XAUUSDT']
    m.price('XAUUSDT', round(p['tp'] + 5, 1)); pg.wait_for_timeout(2500)
    a = txt(pg, '#toast')
    check('N1 익절로 닫히면 아래쪽 알림(오토 켰어요처럼)', a.startswith('🔔') and '금 롱 포지션이 닫혔어요' in a and '익절' in a and '손익 +' in a and not pg.is_visible('#closealert'), a)
    pg.wait_for_timeout(1500)
    check('N2 알림은 기본보다 오래 보임(4초 지나도 그대로)', pg.is_visible('#toast'))
    pg.wait_for_timeout(2500)
    check('N3 앱 기록에도 [알림] 남김', any(l['text'].startswith('[알림]') for l in pg.evaluate(IDB, 'logs')))
    # 직접 닫기 → 작은 토스트만
    m.price('XAUUSDT', round(p['avg'], 1)); pg.wait_for_timeout(500)
    pg.click('[data-act=order]'); pg.wait_for_timeout(300); confirm(pg); pg.wait_for_timeout(1500)
    pg.click('[data-act=close][data-v="100"]'); pg.wait_for_timeout(300); confirm(pg); pg.wait_for_timeout(2500)
    check('N4 직접 닫으면 짧은 알림(종 표시 없이)', '닫혔어요' in pg.inner_text('#toast') and not pg.inner_text('#toast').startswith('🔔'), pg.inner_text('#toast'))
    # 앱이 꺼진 동안 닫힘
    pg.click('[data-act=order]'); pg.wait_for_timeout(300); confirm(pg); pg.wait_for_timeout(1500)
    st = pg.evaluate(IDB, 'paper'); po = st['pos']['XAUUSDT']
    pg.close()
    pg = ctx.new_page(); pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(URL + 'manifest.webmanifest')
    st['hist'].insert(0, {'symbol': 'XAUUSDT', 'side': 'long', 'lev': po['lev'], 'entry': po['avg'], 'avg': po['avg'], 'exit': po['avg'] * 0.98, 'qty': po['size'], 'pnl': -55.5, 'roe': -5.5, 'reason': '손절', 'openedAt': po['openedAt'], 'at': po['openedAt'] + 60000, 'adds': 0})
    st['balance'] -= 55.5; del st['pos']['XAUUSDT']
    pg.evaluate(PUT, ['paper', st])
    pg.goto(URL); pg.wait_for_timeout(3500)
    a = txt(pg, '#toast')
    check('N5 앱이 꺼진 동안 닫힌 것도 다시 열면 알림', '꺼져 있는 동안' in a and '손절' in a and '-55.50' in a, a)
    pg.wait_for_timeout(6500)
    pg.reload(); pg.wait_for_timeout(3000)
    check('N6 같은 건 두 번 알리지 않음', not (pg.is_visible('#toast') and '🔔' in pg.inner_text('#toast')))
    pg.goto(URL + '#settings'); pg.wait_for_timeout(500)
    check('N7 설정에 닫힘 알림 메뉴', '포지션 닫힘 알림' in pg.inner_text('#settings-body'))
    check('N8 오류 없음', not errs, str(errs[:2]))
    b.close()
srv.shutdown()
fails = [r for r in results if not r[1]]
print(f'\n총 {len(results)}개 중 통과 {len(results) - len(fails)}개, 실패 {len(fails)}개')
