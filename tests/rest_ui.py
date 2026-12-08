# 1.3.0: 쉬는 종목 🌙 쉬는중 · 24시간 서버 이메일 가입 화면(골드데스크 서버 gd로만)
import json, sys
from playwright.sync_api import sync_playwright
from mock import Mock, serve
import mock as M
serve(8768); URL = 'http://127.0.0.1:8768/index.html'
R = []
def check(n, ok): R.append(ok); print(('PASS ' if ok else 'FAIL ') + n)
INIT = "try{localStorage.setItem('gd.guideSeen','1');localStorage.setItem('gd.welcomed','true');localStorage.setItem('gd.testNoAlert','1');localStorage.setItem('gd.ibClosed','true')}catch(e){}"
with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=M.CHROME_PATH, args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, service_workers='block')
    ctx.add_init_script(INIT)
    m = Mock(); m.attach(ctx)
    # 쉬는 시간 그대로(테스트 열림 끔) + 일요일 아침(뉴욕)으로 시계 고정 → 8개 모두 쉼
    ctx.add_init_script("globalThis.GD_TEST_OPEN = false")
    calls = []
    def sb(route):
        calls.append((route.request.url, route.request.post_data))
        route.fulfill(status=400, headers={'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'content-type': 'application/json'}, body=json.dumps({'error': '이미 가입된 이메일이에요 — 로그인해 주세요'}))
    ctx.route('https://ywpdwcnzkykbbqocgzew.supabase.co/**', sb)
    bad = []
    ctx.route('https://cjxvwnzttivklzodsrod.supabase.co/**', lambda r: (bad.append(r.request.url), r.abort()))  # 1.4.3~ 예전 골드데스크 프로젝트(일시정지)
    pg = ctx.new_page(); errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.clock.install(time=1797163200)  # 2026-12-13(일) 12:00 UTC = 뉴욕 일요일 아침(초 단위)
    pg.goto(URL); pg.wait_for_timeout(2500)
    pg.click('.mode-btn[data-mode="trade"]'); pg.wait_for_timeout(1200)
    rest = pg.eval_on_selector_all('#coins .chip', "els => els.map(e => e.textContent.includes('🌙') && e.textContent.includes('쉬는중'))")
    check('R1 주말엔 매매 화면 종목 8개 모두 🌙 쉬는중', len(rest) == 8 and all(rest))
    hs = pg.eval_on_selector_all('#coins .chip', "els => els.map(e => Math.round(e.getBoundingClientRect().height))")
    pg.evaluate("document.querySelectorAll('#coins .chip .croe').forEach((e, i) => { if (i % 2) e.remove() })")
    hs2 = pg.eval_on_selector_all('#coins .chip', "els => els.map(e => Math.round(e.getBoundingClientRect().height))")
    check('R9 종목 버튼 8개 높이 같음(쉬는중 줄 있어도 없어도)', len(set(hs + hs2)) == 1)
    pg.click('.mode-btn[data-mode="office"]'); pg.wait_for_timeout(800)
    oh = pg.eval_on_selector_all('.px-coins .pchip', "els => els.map(e => Math.round(e.getBoundingClientRect().height))")
    pg.evaluate("document.querySelectorAll('.px-coins .pchip em.rest').forEach((e, i) => { if (i % 2) e.style.display = 'none' })")
    oh2 = pg.eval_on_selector_all('.px-coins .pchip', "els => els.map(e => Math.round(e.getBoundingClientRect().height))")
    pg.evaluate("document.querySelectorAll('.px-coins .pchip em.rest').forEach(e => e.style.display = '')")
    check('R10 사무실 종목 버튼 8개 높이 같음', len(set(oh + oh2)) == 1)
    check('R2 사무실 종목 버튼에도 🌙 쉬는중', pg.eval_on_selector_all('.px-coins .pchip', "els => els.filter(e => e.textContent.includes('🌙 쉬는중')).length") == 8)
    pg.evaluate("location.hash = '#cloud'"); pg.wait_for_timeout(1000)
    check('R3 서버 화면 = 이메일 로그인·가입(구글 없음)', pg.is_visible('[data-act="clsignup"]') and pg.is_visible('[data-act="cllogin"]') and not pg.query_selector('[data-act="clgoogle"]'))
    pg.check('#cl-agree') if pg.query_selector('#cl-agree') and not pg.is_checked('#cl-agree') else None
    pg.fill('#cl-email', 'a@b.co'); pg.fill('#cl-pw', 'abcdefgh'); pg.click('[data-act="clsignup"]'); pg.wait_for_timeout(1200)
    check('R4 가입은 골드데스크 서버 gd/signup으로', any('/functions/v1/gd/signup' in u and 'a@b.co' in (d or '') for u, d in calls))
    check('R5 서버 오류 말이 화면에 보임', '이미 가입된' in pg.inner_text('body'))
    ctx.route('https://ywpdwcnzkykbbqocgzew.supabase.co/auth/v1/settings', lambda r: r.fulfill(status=200, headers={'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'content-type': 'application/json'}, body=json.dumps({'external': {'google': True, 'email': True}})))
    pg.reload(); pg.wait_for_timeout(2500); pg.evaluate("location.hash = '#cloud'"); pg.wait_for_timeout(1000)
    check('R8 서버에서 Google을 켜면 Google 로그인 버튼이 생김(이메일도 그대로)', pg.is_visible('[data-act="clgoogle"]') and pg.is_visible('[data-act="clsignup"]'))
    check('R6 예전 골드데스크 프로젝트엔 한 번도 안 붙음(1.4.3~ 서버 합침)', not bad)
    check('R7 페이지 오류 없음', not errs)
    b.close()
print(f'총 {len(R)}개 중 통과 {sum(R)}개'); sys.exit(0 if all(R) else 1)
