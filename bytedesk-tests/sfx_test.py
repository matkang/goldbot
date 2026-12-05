# 효과음
from playwright.sync_api import sync_playwright
from mock import Mock, serve
PORT = 8171; URL = f'http://127.0.0.1:{PORT}/'
srv = serve(PORT); res = []
IDB = "k => new Promise(r=>{const q=indexedDB.open('bytedesk');q.onsuccess=()=>{const g=q.result.transaction('kv').objectStore('kv').get(k);g.onsuccess=()=>r(g.result===undefined?null:g.result)}})"
def check(n, ok, d=''): res.append(ok); print(('PASS ' if ok else 'FAIL ') + n + (f'  — {d}' if d else ''), flush=True)
def confirm(pg): pg.click('#sheet [data-r="1"]'); pg.wait_for_timeout(600)
HOOK = """localStorage.setItem('guideSeen','1');localStorage.setItem('ibClosed','true');localStorage.setItem('testNoAlert','1');
window.__osc = 0; const _c = AudioContext.prototype.createOscillator; AudioContext.prototype.createOscillator = function () { window.__osc++; return _c.call(this); };"""
n = lambda pg: pg.evaluate('window.__osc')
with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=__import__('mock').CHROME_PATH, args=['--no-sandbox', '--autoplay-policy=no-user-gesture-required'])
    m = Mock(); ctx = b.new_context(viewport={'width': 390, 'height': 844}, service_workers='block')
    ctx.add_init_script(HOOK); m.attach(ctx)
    pg = ctx.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(URL); pg.wait_for_timeout(2000)
    pg.click('[data-mode=office]'); pg.wait_for_timeout(500)
    a = n(pg); pg.click('#meet-btn'); pg.wait_for_timeout(26000)
    talk = n(pg) - a
    check('S1 회의: 시작음 + 직원 말소리(13명×3) + 판정음', talk >= 13 * 3 + 3 + 4, f'소리 {talk}개')
    pg.click('[data-mode=trade]'); pg.wait_for_timeout(600)
    a = n(pg); pg.click('[data-act=order]'); pg.wait_for_timeout(300); confirm(pg); pg.wait_for_timeout(2500)
    check('S2 진입 소리', n(pg) - a >= 2, str(n(pg) - a))
    p = pg.evaluate(IDB, 'paper')['pos']['BTCUSDT']
    a = n(pg); m.price('BTCUSDT', round(p['tp'] + 5, 1)); pg.wait_for_timeout(2500)
    check('S3 익절 소리(4음)', n(pg) - a >= 4, str(n(pg) - a))
    pg.goto(URL + '#settings'); pg.wait_for_timeout(500)
    t = pg.inner_text('#settings-body')
    check('S4 설정에 효과음 켜짐·크기', '효과음 켜짐' in t and '50%' in t)
    seq = []
    for _ in range(4): pg.click('[data-act=sfx]'); pg.wait_for_timeout(300); seq.append(pg.inner_text('#toast'))
    check('S5a 누를 때마다 100% → 꺼짐 → 25% → 50%', '100%' in seq[0] and '꺼짐' in seq[1] and '25%' in seq[2] and '50%' in seq[3], str(seq))
    for _ in range(2): pg.click('[data-act=sfx]'); pg.wait_for_timeout(300)
    check('S5 다시 꺼짐', '효과음 꺼짐' in pg.inner_text('#settings-body'), pg.inner_text('#toast'))
    pg.goto(URL); pg.wait_for_timeout(1500); pg.click('[data-mode=trade]'); pg.wait_for_timeout(600)
    a = n(pg); pg.click('[data-act=order]'); pg.wait_for_timeout(300); confirm(pg); pg.wait_for_timeout(2500)
    check('S6 꺼두면 소리 안 남', n(pg) - a == 0, str(n(pg) - a))
    check('S7 오류 없음', not errs, str(errs[:2]))
    b.close()
srv.shutdown()
print(f'\n총 {len(res)}개 중 통과 {sum(res)}개')
