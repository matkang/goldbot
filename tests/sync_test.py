# 기기 연동 점검 — 아이폰(A)·아이패드(B) 두 기기가 가짜 깃허브 Gist 하나를 같이 씀
import json, time
from playwright.sync_api import sync_playwright
from mock import Mock, serve
from ghmock import Gist

PORT = 8150
URL = f'http://127.0.0.1:{PORT}/'
srv = serve(PORT)
results = []
def check(name, ok, detail=''):
    results.append((name, bool(ok), detail))
    print(('PASS ' if ok else 'FAIL ') + name + (f'  — {detail}' if detail else ''), flush=True)
IDB = "k => new Promise(r=>{const q=indexedDB.open('golddesk');q.onsuccess=()=>{const g=q.result.transaction('kv').objectStore('kv').get(k);g.onsuccess=()=>r(g.result===undefined?null:g.result)}})"
def idb(pg, k): return pg.evaluate(IDB, k)
def ppos(pg, sym='XAUUSDT'): return (idb(pg, 'paper') or {'pos': {}})['pos'].get(sym)
def txt(pg, sel): return pg.inner_text(sel) if pg.query_selector(sel) else ''
def confirm(pg): pg.click('#sheet [data-r="1"]'); pg.wait_for_timeout(600)
def strip(pg): return txt(pg, '#strip')
PUMP = []
def until(fn, sec=12):
    t = time.time()
    while time.time() - t < sec:
        try:
            if fn(): return True
        except Exception: pass
        PUMP[0].wait_for_timeout(500)  # 플레이라이트 이벤트(가짜 깃허브 응답)가 돌게
    return False
UA_A = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'
UA_B = 'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'
gh = Gist()

def device(b, ua, vp):
    m = Mock()
    ctx = b.new_context(viewport=vp, user_agent=ua, service_workers='block')
    ctx.add_init_script("localStorage.setItem('gd.guideSeen','1');localStorage.setItem('gd.welcomed','true');localStorage.setItem('gd.testNoAlert','1');localStorage.setItem('gd.ibClosed','true');")
    m.attach(ctx); gh.attach(ctx)
    pg = ctx.new_page(); errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(URL); pg.wait_for_timeout(1500)
    return m, ctx, pg, errs

def connect(pg, token):
    pg.goto(URL + '#sync'); pg.wait_for_timeout(500)
    pg.fill('#sy-token', token); pg.click('[data-act=syconnect]'); pg.wait_for_timeout(1500)

with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=__import__('mock').CHROME_PATH, args=['--no-sandbox'])
    mA, cA, A, eA = device(b, UA_A, {'width': 390, 'height': 844})
    mB, cB, B, eB = device(b, UA_B, {'width': 820, 'height': 1180})
    PUMP.append(A)

    check('S0 서버가 없어서 연결 안 된 기기도 설정 메뉴에 깃허브 연동이 보임', '기기 연동' in (A.goto(URL + '#settings') or A.wait_for_timeout(400) or txt(A, '#settings-body')))
    connect(A, 'ghp_WRONG')
    check('S1 틀린 토큰 거부', '토큰' in txt(A, '#toast') and not idb(A, 'sync'), txt(A, '#toast'))
    A.fill('#sy-name', '아이폰'); A.fill('#sy-token', 'ghp_TEST'); A.click('[data-act=syconnect]'); A.wait_for_timeout(1500)
    check('S0b 연결된 기기는 설정 메뉴에 깃허브 연동이 보임(끊을 수 있게)', '기기 연동' in (A.goto(URL + '#settings') or A.wait_for_timeout(400) or txt(A, '#settings-body')))
    A.goto(URL + '#sync'); A.wait_for_timeout(400)
    d = gh.doc()
    check('S2 첫 기기 연결 → 비공개 Gist 생성, 이 기기가 작동', d and d['lease']['name'] == '아이폰' and '⇄작동' in strip(A) and d['data']['paper'], strip(A))

    A.goto(URL + '#trade'); A.wait_for_timeout(800)
    A.click('[data-act=order]'); A.wait_for_timeout(300); confirm(A)
    check('S3 주문하면 몇 초 안에 Gist에 올라감', until(lambda: 'XAUUSDT' in gh.doc()['data']['paper']['pos'], 8))

    B.goto(URL + '#sync'); B.wait_for_timeout(500)
    check('S4a 아이패드 이름 자동', B.input_value('#sy-name') == '아이패드')
    B.fill('#sy-token', 'ghp_TEST'); B.click('[data-act=syconnect]'); B.wait_for_timeout(2000)
    check('S4b 두 번째 기기는 받아오고 보기 모드', '받아왔어요' in txt(B, '#toast') and '⇄보기' in strip(B) and ppos(B), txt(B, '#toast') + ' | ' + strip(B))
    B.goto(URL + '#trade'); B.wait_for_timeout(1200)
    check('S4c 아이패드 트레이딩 화면에 같은 포지션', '금' in txt(B, '#panel-trade') and B.query_selector('.pnlcard') is not None)
    check('S4d 아이패드 잔액 = 아이폰 잔액', abs(idb(A, 'paper')['balance'] - idb(B, 'paper')['balance']) < 1e-6)

    A.click('[data-act=close][data-v="100"]'); A.wait_for_timeout(300); confirm(A)
    check('S5 아이폰에서 닫으면 아이패드도 닫힘·기록 생김', until(lambda: not ppos(B) and len(idb(B, 'paper')['hist']) == 1, 14))

    # 아이패드에서 설정 바꾸기 → 아이패드가 작동을 넘겨받음
    B.goto(URL + '#auto'); B.wait_for_timeout(600)
    B.fill('#f-tp', '17'); B.click('[data-act=save]'); B.wait_for_timeout(1500)
    check('S6a 보기 기기에서 설정 저장 → 그 기기가 작동', '⇄작동' in strip(B), strip(B))
    check('S6b 아이폰은 보기로 바뀌고 설정 받음', until(lambda: '⇄보기' in strip(A) and idb(A, 'settings')['auto']['tpPct'] == 17, 12), strip(A).replace(chr(10),' ') + ' | tp ' + str((idb(A, 'settings') or {}).get('auto', {}).get('tpPct')) + ' | lease ' + json.dumps(gh.doc()['lease']) + ' | by ' + gh.doc()['name'] + ' | docSettings ' + str((gh.doc()['data'].get('settings') or {}).get('auto', {}).get('tpPct')) + ' | Bsettings ' + str((idb(B, 'settings') or {}).get('auto', {}).get('tpPct')) + ' | Aset ' + json.dumps(idb(A, 'settings'))[:80] + ' | logsA ' + str([l['text'] for l in (idb(A, 'logs') or [])[:4]]))

    # 보기 기기(아이폰)는 모의 익절을 체결하지 않음 — 작동 기기(아이패드)만
    B.goto(URL + '#trade'); B.wait_for_timeout(800)
    B.click('[data-act=order]'); B.wait_for_timeout(300); confirm(B)
    p = ppos(B)
    check('S7a 아이패드 주문 → 아이폰에 보임', until(lambda: ppos(A), 12))
    tpx = p['tp'] if p and p['tp'] else p['avg'] * 1.01
    mA.price('XAUUSDT', round(tpx + 50, 1)); A.wait_for_timeout(1500)
    check('S7b 보기 기기는 가격이 익절가를 넘어도 체결 안 함', ppos(A) and len(idb(A, 'paper')['hist']) == 1)
    mB.price('XAUUSDT', round(tpx + 50, 1)); B.wait_for_timeout(1200)
    check('S7c 작동 기기가 익절 → 아이폰에도 기록', not ppos(B) and until(lambda: not ppos(A) and len(idb(A, 'paper')['hist']) == 2, 12))

    # 오토 모드: 아이패드에서 켜고 아이패드 앱이 잠들면 아이폰이 이어받음
    B.click('[data-act=autostart]'); B.wait_for_timeout(300); confirm(B); B.wait_for_timeout(1500)
    check('S8a 아이패드 오토 켜짐 → 아이폰 카드에 "다른 기기에서 돌고 있어요"', until(lambda: (A.goto(URL + '#trade') or A.wait_for_timeout(900) or True) and '아이패드에서 오토 모드가 돌고' in txt(A, '#autocard'), 14), txt(A, '#autocard')[:120])
    B.close()  # 아이패드 앱이 잠듦(소식 끊김)
    t0 = time.time()
    ok = until(lambda: '⇄작동' in strip(A), 70)
    check('S8b 45초 뒤 아이폰이 작동을 이어받음', ok, f'{time.time() - t0:.0f}초')
    check('S8c 아이폰에서 오토 모드 이어서 실행', until(lambda: any('이어서 실행' in l['text'] for l in (idb(A, 'logs') or [])), 6) and idb(A, 'run')['on'])
    check('S8d Gist 작동 기기 = 아이폰', until(lambda: gh.doc()['lease']['name'] == '아이폰', 8))

    # 다시 켜진 아이패드는 보기로
    B = cB.new_page(); eB2 = []; B.on('pageerror', lambda e: eB2.append(str(e)))
    B.goto(URL); B.wait_for_timeout(2500)
    check('S9 다시 켠 아이패드는 보기 모드(둘이 동시 작동 안 함)', '⇄보기' in strip(B) and '⇄작동' in strip(A), strip(B))

    # 숨김 → 다시 보임: 작동 유지
    A.evaluate("Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>'hidden'});document.dispatchEvent(new Event('visibilitychange'))")
    A.wait_for_timeout(1500)
    check('S10 화면 끌 때 바로 올림', gh.doc()['name'] == '아이폰')
    A.evaluate("Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>'visible'});document.dispatchEvent(new Event('visibilitychange'))")
    A.wait_for_timeout(1500)
    check('S11 다시 켜도 아이폰이 계속 작동', '⇄작동' in strip(A))

    # 회의 결과·주문 칸 기본값도 연동
    A.goto(URL + '#office'); A.wait_for_timeout(800)
    A.click('[data-mode=office]'); A.wait_for_timeout(500)
    A.click('#meet-btn'); A.wait_for_timeout(26000)
    check('S11b 아이폰에서 연 회의 → 아이패드에 판정 저장', until(lambda: (idb(B, 'meets') or {}).get('XAUUSDT'), 15))
    B.click('[data-mode=office]'); B.wait_for_timeout(1200)
    check('S11c 아이패드 판정 보드에 같은 판정', len(txt(B, '#verdict')) > 20 and len(txt(B, '#con')) > 100, txt(B, '#verdict')[:60])
    A.click('[data-mode=trade]'); A.wait_for_timeout(800)
    A.click('[data-act=pct][data-v="30"]'); A.wait_for_timeout(300)
    check('S11d 주문 비중(30%)도 아이패드에 같이', until(lambda: B.evaluate("localStorage.getItem('gd.pct')") == '30', 15), str(B.evaluate("localStorage.getItem('gd.pct')")))
    check('S12 변화 없으면 304(깃허브 한도 안 씀)', gh.n304 > 5, f'GET {gh.gets} / 304 {gh.n304} / PATCH {gh.patches}')
    A.goto(URL + '#sync'); A.wait_for_timeout(500)
    A.click('[data-act=sydisc]'); A.wait_for_timeout(300); confirm(A)
    check('S13 연동 끊기 → 배지 사라지고 데이터는 남음', '⇄' not in strip(A) and idb(A, 'paper') and not idb(A, 'sync'))
    check('S14 오류 없음', not eA and not eB and not eB2, str((eA + eB + eB2)[:3]))
    b.close()
srv.shutdown()
fails = [r for r in results if not r[1]]
print(f'\n총 {len(results)}개 중 통과 {len(results) - len(fails)}개, 실패 {len(fails)}개')
