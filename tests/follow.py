import json
from playwright.sync_api import sync_playwright
from mock import Mock, serve
srv = serve(8132); m = Mock()
# 군중이 숏에 쏠림 + 공포 → 심리는 롱 쪽
m.handle_orig = m.handle
def h(route):
    H={'access-control-allow-origin':'*','content-type':'application/json'}
    if '/v5/market/account-ratio' in route.request.url:
        return route.fulfill(status=200, headers=H, body=json.dumps(m.ok({'list':[{'buyRatio':'0.72','sellRatio':'0.28','timestamp':'1'}]})))
    if '/v5/market/open-interest' in route.request.url:
        return route.fulfill(status=200, headers=H, body=json.dumps(m.ok({'list':[{'openInterest':str(60000-i*300),'timestamp':str(i)} for i in range(25)]})))
    return m.handle_orig(route)
m.handle = h
IDB = "k => new Promise(r=>{const q=indexedDB.open('golddesk');q.onsuccess=()=>{const g=q.result.transaction('kv').objectStore('kv').get(k);g.onsuccess=()=>r(g.result||null)}})"
with sync_playwright() as pw:
    for eng in (['chromium', 'webkit'] if __import__('os').path.exists(pw.webkit.executable_path) else ['chromium']):  # webkit 없으면 크로미움만
        b = pw.chromium.launch(executable_path=__import__('mock').CHROME_PATH, args=['--no-sandbox']) if eng == 'chromium' else pw.webkit.launch()
        ctx = b.new_context(viewport={'width':390,'height':844}, device_scale_factor=2, service_workers='block', has_touch=True, is_mobile=(eng=='webkit'))
        ctx.add_init_script("localStorage.setItem('gd.guideSeen','1');localStorage.setItem('gd.welcomed','true');localStorage.setItem('gd.testNoAlert','1');localStorage.setItem('gd.ibClosed','true')")
        m.attach(ctx); pg = ctx.new_page(); errs=[]; pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.goto('http://127.0.0.1:8132/'); pg.wait_for_timeout(2500)
        c = m.last()
        pg.click('#meet-btn'); pg.wait_for_timeout(1000)
        for _ in range(120):
            if not pg.is_disabled('#meet-btn'): break
            pg.wait_for_timeout(300)
        print(eng, 'verdict:', pg.inner_text('.vb-side')); print(pg.inner_text('#con')[-300:])
        pg.click('[data-mode=trade]'); pg.wait_for_timeout(1000)
        print(eng, 'box:', pg.inner_text('#verdictmini').replace('\n',' | '))
        if pg.locator('[data-act=follow]').count():
            # 시세가 계속 바뀌는 중에 버튼 탭
            for i in range(4): m.price('XAUUSDT', c - i); pg.wait_for_timeout(250)
            pg.tap('[data-act=follow]'); pg.wait_for_timeout(500)
            print(eng, 'sheet:', pg.inner_text('#sheet').replace('\n',' | '))
            pg.tap('#sheet [data-r="1"]'); pg.wait_for_timeout(1500)
            pos = pg.evaluate(IDB, 'paper')['pos'].get('XAUUSDT')
            print(eng, 'pos:', json.dumps(pos)[:200] if pos else None, '| toast:', pg.inner_text('#toast'))
            print(eng, 'pnl:', pg.inner_text('.pnlcard').replace('\n',' | ') if pg.locator('.pnlcard').count() else None)
            print(eng, 'bal:', pg.inner_text('#balcard').replace('\n',' | '))
        print(eng, 'errs', errs)
        b.close()
srv.shutdown()
