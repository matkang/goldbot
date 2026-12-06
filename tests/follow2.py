import json
from playwright.sync_api import sync_playwright
from mock import Mock, serve, APIKEY, SECRET
srv = serve(8133); m = Mock()
orig = m.handle
def h(route):
    H={'access-control-allow-origin':'*','content-type':'application/json'}
    u = route.request.url
    if '/v5/market/account-ratio' in u: return route.fulfill(status=200, headers=H, body=json.dumps(m.ok({'list':[{'buyRatio':'0.72','sellRatio':'0.28','timestamp':'1'}]})))
    if '/v5/market/open-interest' in u: return route.fulfill(status=200, headers=H, body=json.dumps(m.ok({'list':[{'openInterest':str(60000-i*300),'timestamp':str(i)} for i in range(25)]})))
    return orig(route)
m.handle = h
IDB = "k => new Promise(r=>{const q=indexedDB.open('golddesk');q.onsuccess=()=>{const g=q.result.transaction('kv').objectStore('kv').get(k);g.onsuccess=()=>r(g.result||null)}})"
res = []
def ck(n, ok, d=''): res.append(ok); print(('PASS ' if ok else 'FAIL ') + n, d)
def meet(pg):
    pg.click('[data-mode=office]'); pg.wait_for_timeout(500)
    pg.click('#meet-btn'); pg.wait_for_timeout(800)
    for _ in range(150):
        if not pg.is_disabled('#meet-btn'): break
        pg.wait_for_timeout(300)
    pg.wait_for_timeout(1500)
with sync_playwright() as pw:
    for eng in (['chromium', 'webkit'] if __import__('os').path.exists(pw.webkit.executable_path) else ['chromium']):  # webkit 없으면 크로미움만
        b = pw.chromium.launch(executable_path=__import__('mock').CHROME_PATH, args=['--no-sandbox']) if eng == 'chromium' else pw.webkit.launch()
        ctx = b.new_context(viewport={'width':390,'height':844}, service_workers='block', has_touch=True)
        ctx.add_init_script("localStorage.setItem('gd.guideSeen','1');localStorage.setItem('gd.welcomed','true');localStorage.setItem('gd.testNoAlert','1');localStorage.setItem('gd.ibClosed','true')")
        m.attach(ctx); pg = ctx.new_page(); errs=[]; pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.goto('http://127.0.0.1:8133/'); pg.wait_for_timeout(2500)
        meet(pg)
        pos = pg.evaluate(IDB, 'paper')['pos'].get('XAUUSDT')
        ck(f'{eng} 모의: 회의 SHORT → 버튼 없이 자동 진입', pos and pos['side'] == 'short' and pos['sl'] > 0 and pos['tp'] > 0, json.dumps(pos)[:120] if pos else pg.inner_text('#toast'))
        ck(f'{eng} 손절·목표가 지금 가격 기준(손절>진입가>목표)', pos and pos['sl'] > pos['avg'] > pos['tp'], f"sl {pos['sl']} avg {pos['avg']:.1f} tp {pos['tp']}" if pos else '')
        ck(f'{eng} 사무실 보유 포지션 칸 표시', '금 숏' in pg.inner_text('#posbar'))
        pg.click('[data-mode=trade]'); pg.wait_for_timeout(800)
        ck(f'{eng} 손익 현황·잔액 반영', pg.locator('.pnlcard').count() == 1 and '포지션 증거금 998' in pg.inner_text('#balcard').replace('\n', ' '))
        meet(pg)
        n = len(pg.evaluate(IDB, 'paper')['pos'])
        logs = pg.evaluate(IDB, 'logs')
        ck(f'{eng} 같은 코인 같은 방향 판정 → 새 포지션 없이 판정대로 추가 매수', n == 1 and any('판정대로 추가 매수' in l['text'] for l in logs), str([l['text'] for l in logs][:5]))
        # 끔 설정 → 버튼만
        pg.click('[data-mode=trade]'); pg.wait_for_timeout(300)
        pg.click('[data-act=close][data-v="100"]'); pg.wait_for_timeout(300); pg.click('#sheet [data-r="1"]'); pg.wait_for_timeout(800)
        pg.goto('http://127.0.0.1:8133/#manual'); pg.wait_for_timeout(800)
        pg.click('[data-fol=off]'); pg.click('[data-act=msave]'); pg.wait_for_timeout(500)
        pg.goto('http://127.0.0.1:8133/'); pg.wait_for_timeout(2000)
        meet(pg)
        ck(f'{eng} 끔: 자동 진입 안 함', not pg.evaluate(IDB, 'paper')['pos'].get('XAUUSDT'))
        pg.click('[data-mode=trade]'); pg.wait_for_timeout(800)
        ck(f'{eng} 끔: 판정 박스에 진입 버튼', pg.locator('[data-act=follow]').count() == 1)
        # 판정 뒤 가격이 손절가 넘게 움직여도 버튼 진입은 지금 가격 기준으로 됨
        m.price('XAUUSDT', round(m.last() * 1.025, 1)); pg.wait_for_timeout(1200)
        pg.tap('[data-act=follow]'); pg.wait_for_timeout(400); pg.tap('#sheet [data-r="1"]'); pg.wait_for_timeout(1500)
        p2 = pg.evaluate(IDB, 'paper')['pos'].get('XAUUSDT')
        ck(f'{eng} 가격이 많이 움직인 뒤 버튼 진입도 성공(손절 재계산)', p2 and p2['sl'] > p2['avg'] > p2['tp'], (json.dumps(p2)[:140] if p2 else pg.inner_text('#toast')))
        pg.click('[data-act=close][data-v="100"]'); pg.wait_for_timeout(300); pg.click('#sheet [data-r="1"]'); pg.wait_for_timeout(800)
        m.price('XAUUSDT', round(m.last(), 1)); pg.wait_for_timeout(500)
        # 모의만 + 실전 → 자동 진입 안 함
        pg.goto('http://127.0.0.1:8133/#manual'); pg.wait_for_timeout(800)
        pg.click('[data-fol=paper]'); pg.click('[data-act=msave]'); pg.wait_for_timeout(400)
        pg.goto('http://127.0.0.1:8133/#keys'); pg.wait_for_timeout(800)
        pg.fill('#ak', APIKEY); pg.fill('#as', SECRET); pg.click('[data-act=connect]'); pg.wait_for_timeout(1500)
        pg.click('#sheet [data-r="1"]'); pg.wait_for_timeout(2000)
        before = len(m.orders); meet(pg)
        ck(f'{eng} 모의만 설정: 실전에선 자동 주문 안 함', len(m.orders) == before)
        # 모의+실전
        pg.goto('http://127.0.0.1:8133/#manual'); pg.wait_for_timeout(800)
        pg.click('[data-fol=all]'); pg.wait_for_timeout(300)
        ck(f'{eng} 모의+실전 켤 때 경고창', '실제 돈' in pg.inner_text('#sheet'))
        pg.click('#sheet [data-r="1"]'); pg.wait_for_timeout(300); pg.click('[data-act=msave]'); pg.wait_for_timeout(400)
        pg.goto('http://127.0.0.1:8133/'); pg.wait_for_timeout(2500)
        meet(pg)
        o = m.orders[-1] if len(m.orders) > before else None
        ck(f'{eng} 모의+실전: 실전 자동 주문(손절·목표 포함)', o and o['side'] == 'Sell' and o.get('stopLoss') and o.get('takeProfit'), json.dumps(o))
        m.pos = None; m.orders.clear(); m.lev.clear()
        ck(f'{eng} 오류 없음', not errs, str(errs[:2]))
        b.close()
srv.shutdown()
print('총', len(res), '통과', sum(1 for r in res if r))
