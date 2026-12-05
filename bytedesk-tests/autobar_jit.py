# 맨 위 '오토 실행 중' 글자 크기가 왔다 갔다 하지 않는지(가격이 계속 바뀌는 동안 0.1초마다 잼)
import json
from playwright.sync_api import sync_playwright
from mock import Mock, serve
PORT = 8185
exec(open('auto_both.py').read().split("with sync_playwright() as pw:")[0].split("PORT = 8143")[1], globals())
with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=__import__('mock').CHROME_PATH, args=['--no-sandbox'])
    for w in [300, 330, 360, 390]:
        m, ctx, pg, errs = setup(b, {'auto': {'source': 'rule', 'maxTrades': 200, 'follow': 'off', 'btcAlign': False}})
        pg.set_viewport_size({'width': w, 'height': 800}); pg.wait_for_timeout(500)
        start_auto(pg); pg.wait_for_timeout(1000)
        sizes = set(); widths = set()
        for i in range(40):
            if i % 3 == 0:
                for s in ['BTCUSDT', 'ETHUSDT']: m.price(s, 60000 + i * 7)
            pg.wait_for_timeout(100)
            v = pg.evaluate("()=>{const e=document.querySelector('#autobar .ab-t');return e?[getComputedStyle(e).fontSize, Math.round(e.getBoundingClientRect().height), e.textContent]:null}")
            sizes.add(v[0]); widths.add(v[1])
        ov = pg.evaluate("()=>{const e=document.querySelector('#autobar .ab-t');const r=document.createRange();r.selectNodeContents(e);return [r.getBoundingClientRect().width, e.clientWidth]}")
        check(f'{w}px 글자 크기 한 가지로 고정', len(sizes) == 1, str(sizes))
        check(f'{w}px 줄 높이 고정', len(widths) == 1, str(widths))
        check(f'{w}px 잘림 없음', ov[0] <= ov[1] + 0.5, str(ov))
        if w == 375: pg.query_selector('#autobar').screenshot(path=__import__('os').path.join(__import__('tempfile').gettempdir(), 'autobar375.png'))
        check(f'{w}px 오류 없음', not errs, str(errs[:2]))
        ctx.close()
    b.close()
srv.shutdown()
fails = [r for r in results if not r[1]]
print(f'\n총 {len(results)}개 중 통과 {len(results) - len(fails)}개, 실패 {len(fails)}개')
