# 24시간 서버 연결(실제 Supabase 서버 + 가짜 바이비트 화면)
import json, time
from playwright.sync_api import sync_playwright
from mock import Mock, serve
PORT = 8170; URL = f'http://127.0.0.1:{PORT}/'
srv = serve(PORT); res = []
IDB = "k => new Promise(r=>{const q=indexedDB.open('bytedesk');q.onsuccess=()=>{const g=q.result.transaction('kv').objectStore('kv').get(k);g.onsuccess=()=>r(g.result===undefined?null:g.result)}})"
def check(n, ok, d=''): res.append(ok); print(('PASS ' if ok else 'FAIL ') + n + (f'  — {d}' if d else ''), flush=True)
def txt(pg, sel): return pg.inner_text(sel) if pg.query_selector(sel) and pg.is_visible(sel) else ''
def confirm(pg): pg.click('#sheet [data-r="1"]'); pg.wait_for_timeout(600)
with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=__import__('mock').CHROME_PATH, args=['--no-sandbox'])
    m = Mock(); ctx = b.new_context(viewport={'width': 390, 'height': 844}, service_workers='block')
    ctx.add_init_script("localStorage.setItem('guideSeen','1');localStorage.setItem('ibClosed','true');localStorage.setItem('testNoAlert','1');"); m.attach(ctx)
    pg = ctx.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(URL); pg.wait_for_timeout(2000)
    pg.goto(URL + '#settings'); pg.wait_for_timeout(400)
    check('C0 설정에 24시간 서버 메뉴', '24시간 서버' in txt(pg, '#settings-body'))
    pg.click('[data-go=cloud]'); pg.wait_for_timeout(400)
    pg.fill('#cl-email', 'bd-test@example.com'); pg.fill('#cl-pw', 'wrongpass99'); pg.click('[data-act=cllogin]'); pg.wait_for_timeout(3000)
    check('C1 틀린 비밀번호 거부', '틀렸어요' in pg.inner_text('#toast'), pg.inner_text('#toast'))
    pg.fill('#cl-pw', 'testpass123'); pg.click('[data-act=cllogin]'); pg.wait_for_timeout(8000)
    check('C2 로그인 → 다시 열리고 ☁서버 표시', '☁서버' in txt(pg, '#strip'), txt(pg, '#strip'))
    st = pg.evaluate(IDB, 'paper')
    check('C3 서버 모의 계좌를 받아옴', st and len(st['pos']) >= 1, str(list(st['pos'].keys())) if st else '')
    check('C3b 서버 오토 상태·회의도 받아옴', (pg.evaluate(IDB, 'run') or {}).get('on') and len(pg.evaluate(IDB, 'meets') or {}) >= 1)
    pg.click('[data-mode=trade]'); pg.wait_for_timeout(1500)
    check('C4 오토 카드에 24시간 서버 표시', '24시간 서버' in txt(pg, '#autocard'), txt(pg, '#autocard')[:120])
    # 수동 주문(DOGE 롱) → 서버에서 체결
    pg.evaluate("localStorage.setItem('sym', JSON.stringify('DOGEUSDT'))"); pg.goto(URL + 'manifest.webmanifest'); pg.goto(URL); pg.wait_for_timeout(4000); pg.click('[data-mode=trade]'); pg.wait_for_timeout(1500)
    before = set((pg.evaluate(IDB, 'paper') or {'pos': {}})['pos'].keys())
    pg.click('[data-act=order]'); pg.wait_for_timeout(400); confirm(pg); pg.wait_for_timeout(5000)
    after = (pg.evaluate(IDB, 'paper') or {'pos': {}})['pos']
    check('C5 주문이 서버에서 체결돼 돌아옴', 'DOGEUSDT' in after and 'DOGEUSDT' not in before, f"{list(after.keys())} {pg.inner_text('#toast')}")
    tags = pg.evaluate(IDB, 'tags') or []
    check('C6 수동 진입 기록이 서버로', any(t['sym'] == 'DOGEUSDT' and t['src'] == 'manual' for t in tags))
    # 이 기기는 체결하지 않음(서버만): 가짜 가격으로 익절가를 넘겨도 그대로
    p = after.get('DOGEUSDT')
    if p:
        m.price('DOGEUSDT', round((p['tp'] or p['avg'] * 1.01) * 1.05, 5)); pg.wait_for_timeout(1500)
        check('C7 서버 연결 중엔 이 기기가 체결하지 않음', 'DOGEUSDT' in pg.evaluate(IDB, 'paper')['pos'])
    pg.click('[data-act=close][data-v="100"]'); pg.wait_for_timeout(300); confirm(pg); pg.wait_for_timeout(5000)
    st = pg.evaluate(IDB, 'paper')
    check('C8 닫기도 서버에서', 'DOGEUSDT' not in st['pos'] and st['hist'] and st['hist'][0]['symbol'] == 'DOGEUSDT', str(list(st['pos'].keys())))
    # 서버가 1분마다 처리(크론) — 서버 처리 시각이 새로 바뀌는지
    b0 = (pg.evaluate("JSON.parse(localStorage.getItem('cloudSess'))") or {}).get('email')
    beat0 = txt(pg, '#autocard')
    pg.wait_for_timeout(70000)
    pg.goto(URL + '#cloud'); pg.wait_for_timeout(1500)
    bt = txt(pg, '#cl-beat')
    check('C9 크론으로 서버가 1분마다 처리', '초 전 처리' in bt, bt)
    pg.goto(URL + '#settings'); pg.wait_for_timeout(500)
    pg.click('[data-go=cloud]'); pg.wait_for_timeout(400)
    pg.click('[data-act=cllogout]'); pg.wait_for_timeout(300); confirm(pg); pg.wait_for_timeout(3000)
    check('C10 로그아웃 → ☁ 표시 사라짐', '☁' not in txt(pg, '#strip'))
    check('C11 오류 없음', not errs, str(errs[:3]))
    b.close()
srv.shutdown()
print(f'\n총 {len(res)}개 중 통과 {sum(res)}개')
