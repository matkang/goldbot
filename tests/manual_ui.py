# 회의 진입 설정(수동, 3.3.5 · 오토가 이어받기 3.3.6): 설정 메뉴 · 저장 · 증거금·배율·익절/손절·최소 확신도·유효 시간 · 판정 바로 진입 옮김
import json, time
from playwright.sync_api import sync_playwright
from mock import Mock, serve
PORT = 8187; URL = f'http://127.0.0.1:{PORT}/'
srv = serve(PORT); res = []
def check(n, ok, d=''): res.append(ok); print(('PASS ' if ok else 'FAIL ') + n + (f'  — {d}' if d else ''), flush=True)
PUT = "([k,v]) => new Promise(r=>{const q=indexedDB.open('golddesk',1);q.onupgradeneeded=()=>q.result.createObjectStore('kv');q.onsuccess=()=>{const tx=q.result.transaction('kv','readwrite');tx.objectStore('kv').put(v,k);tx.oncomplete=()=>r(true)}})"
IDB = "(k)=>new Promise(r=>{const q=indexedDB.open('golddesk',1);q.onsuccess=()=>{const g=q.result.transaction('kv').objectStore('kv').get(k);g.onsuccess=()=>r(g.result)}})"
with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=__import__('mock').CHROME_PATH, args=['--no-sandbox'])
    m = Mock(); ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=1, service_workers='block')
    ctx.add_init_script("localStorage.setItem('gd.guideSeen','1');localStorage.setItem('gd.welcomed','true');localStorage.setItem('gd.ibClosed','true');localStorage.setItem('gd.testNoAlert','1');localStorage.setItem('gd.sym', JSON.stringify('XAUUSDT'));"); m.attach(ctx)
    pg = ctx.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(URL + 'manifest.webmanifest')
    now = int(time.time() * 1000)
    px = m.last()
    meet = {'sym': 'XAUUSDT', 'final': 'short', 'conf': 70, 'decidedAt': now - 60000, 'price': px, 'summary': '숏 우세', 'plan': {'entry': px, 'sl': px * 1.02, 'tp': px * 0.96}}
    pg.evaluate(PUT, ['meets', {'XAUUSDT': meet}])
    pg.evaluate(PUT, ['settings', {'auto': {'follow': 'off', 'lev': 20}}])
    pg.goto(URL); pg.wait_for_timeout(2500)
    pg.goto(URL + '#settings'); pg.wait_for_timeout(500)
    menu = pg.inner_text('#settings-body')
    check('M1 설정 메뉴에 회의 진입 설정(수동)', '회의 진입 설정(수동)' in menu, menu[:200])
    pg.goto(URL + '#auto'); pg.wait_for_timeout(600)
    check('M2 오토 설정엔 판정 바로 진입 칸 없음 · 회의 진입 설정으로 가는 버튼', pg.query_selector('#auto-body [data-fol]') is None and pg.query_selector('#auto-body [data-act="manual"]') is not None)
    pg.click('#auto-body [data-act="manual"]'); pg.wait_for_timeout(600)
    body = pg.inner_text('#manual-body')
    check('M3 회의 진입 설정 화면: 판정 바로 진입 · 증거금·배율 · 익절·손절 · 진입 조건', all(k in body for k in ['판정 바로 진입', '증거금', '배율', '익절', '손절', '최소 확신도', '판정 유효 시간']) and 'on' in pg.get_attribute('[data-fol="off"]', 'class'), body[:160])
    check('M4 기본값 = 예전 동작(매매 화면 %·배율 · 판정 거리 · 확신도 0 · 30분)', pg.input_value('#m-pct') == '0' and 'on' in pg.get_attribute('[data-lm="ui"]', 'class') and 'on' in pg.get_attribute('[data-ex="plan"]', 'class') and pg.input_value('#m-conf') == '0' and pg.input_value('#m-age') == '30')
    # 기본값 그대로: 매매 화면 버튼 안내 = 매매 화면 % · 판정 거리
    pg.goto(URL); pg.wait_for_timeout(1500); pg.click('[data-mode=trade]'); pg.wait_for_timeout(1200)
    t = pg.inner_text('#verdictmini')
    check('M5 기본: 진입 버튼 + 판정 거리 그대로 안내', pg.is_visible('[data-act=follow]') and '판정 손절·목표 거리 그대로' in t, t[-120:])
    # 설정 바꾸기: 증거금 15% · 직접 10배 · 직접 % 익절 30 손절 15 · 최소 확신도 75 · 유효 60분
    pg.goto(URL + '#manual'); pg.wait_for_timeout(600)
    pg.fill('#m-pct', '15'); pg.click('[data-lm="fixed"]'); pg.fill('#m-lev', '10'); pg.click('[data-ex="roe"]'); pg.fill('#m-tp', '30'); pg.fill('#m-sl', '15'); pg.fill('#m-conf', '75'); pg.fill('#m-age', '60')
    pg.click('[data-act=msave]'); pg.wait_for_timeout(500)
    s = pg.evaluate(IDB, 'settings')
    check('M6 저장', s['manual'] == {'pct': 15, 'levMode': 'fixed', 'lev': 10, 'exit': 'roe', 'tpPct': 30, 'slPct': 15, 'minConf': 75, 'maxAgeMin': 60, 'adopt': False} and s['auto']['follow'] == 'off', json.dumps(s.get('manual')))
    pg.goto(URL); pg.wait_for_timeout(1500); pg.click('[data-mode=trade]'); pg.wait_for_timeout(1200)
    t = pg.inner_text('#verdictmini')
    check('M7 확신도 70% < 75% → 진입 버튼 숨김 + 이유', not pg.query_selector('[data-act=follow]') and '확신도 70%라 진입 버튼을 숨겼어요' in t, t[-120:])
    meet2 = dict(meet, conf=80, decidedAt=now - 45 * 60000); pg.evaluate(PUT, ['meets', {'XAUUSDT': meet2}])
    pg.reload(); pg.wait_for_timeout(2500); pg.click('[data-mode=trade]'); pg.wait_for_timeout(1200)
    t = pg.inner_text('#verdictmini')
    check('M8 45분 된 판정도 유효 시간 60분이면 진입 버튼 + 설정대로 안내(15% · 10배 · 익절 30% 손절 15%)', pg.is_visible('[data-act=follow]') and '증거금 15% · 10배' in t and '익절 30% · 손절 15%' in t, t[-140:])
    pg.click('[data-act=follow]'); pg.wait_for_timeout(400)
    sh = pg.inner_text('#sheet')
    check('M9 확인창도 설정대로', '15% · 10배' in sh and '익절 30% · 손절 15%' in sh, sh[:200])
    pg.click('#sheet [data-r="1"]'); pg.wait_for_timeout(1500)
    p = (pg.evaluate(IDB, 'paper') or {}).get('pos', {}).get('XAUUSDT')
    ok = p and p['lev'] == 10 and p['side'] == 'short' and abs((p['avg'] - p['tp']) / p['avg'] * 100 - 3.0) < 0.05 and abs((p['sl'] - p['avg']) / p['avg'] * 100 - 1.5) < 0.05
    check('M10 진입: 10배 · 익절 가격 3% · 손절 가격 1.5%(ROE 30%/15%)', ok, json.dumps(p)[:200] if p else pg.inner_text('#toast'))
    im = p['size'] * p['avg'] / p['lev'] if p else 0
    check('M11 증거금 ≈ 잔고의 15%', p and 0.13 < im / 10000 < 0.16, f'{im:.1f}')
    pg.click('[data-act=close][data-v="100"]'); pg.wait_for_timeout(300); pg.click('#sheet [data-r="1"]'); pg.wait_for_timeout(800)
    meet3 = dict(meet, conf=80, decidedAt=now - 61 * 60000); pg.evaluate(PUT, ['meets', {'XAUUSDT': meet3}])
    pg.reload(); pg.wait_for_timeout(2500); pg.click('[data-mode=trade]'); pg.wait_for_timeout(1200)
    check('M12 유효 시간(60분) 지난 판정 → 판정 박스 숨김', pg.inner_text('#verdictmini').strip() == '', pg.inner_text('#verdictmini')[:80])
    # 판정 바로 진입(모의만) + 최소 확신도 → 낮으면 안 들어감
    pg.goto(URL + '#manual'); pg.wait_for_timeout(600)
    pg.click('[data-fol="paper"]'); pg.click('[data-act=msave]'); pg.wait_for_timeout(500)
    check('M13 판정 바로 진입 저장(모의만) · 다른 설정 그대로', pg.evaluate(IDB, 'settings')['auto']['follow'] == 'paper' and pg.evaluate(IDB, 'settings')['manual']['minConf'] == 75)
    t = pg.inner_text('#m-adopt')
    check('M13b 오토가 이어받기 카드(기본 끔)', '오토가 이어받기' in t and 'on' in pg.get_attribute('[data-ad="off"]', 'class'), t[:80])
    pg.click('[data-ad="on"]'); pg.click('[data-act=msave]'); pg.wait_for_timeout(500)
    s = pg.evaluate(IDB, 'settings')
    check('M13c 이어받기 켬 저장 · 다른 설정 그대로', s['manual']['adopt'] is True and s['manual']['minConf'] == 75 and s['auto']['follow'] == 'paper')
    pg.goto(URL + '#auto'); pg.wait_for_timeout(600); pg.click('#auto-body [data-act="save"]'); pg.wait_for_timeout(500)
    s = pg.evaluate(IDB, 'settings')
    check('M14 오토 설정 저장해도 회의 진입 설정·판정 바로 진입 그대로', s['auto']['follow'] == 'paper' and s['manual']['pct'] == 15, json.dumps(s.get('manual')))
    pg.goto(URL + '#manual'); pg.wait_for_timeout(600); pg.click('[data-act=mdefaults]'); pg.wait_for_timeout(500)
    s = pg.evaluate(IDB, 'settings')
    check('M15 기본값으로 → 회의 진입 설정만 기본값(판정 바로 진입은 그대로)', s['manual']['pct'] == 0 and s['manual']['adopt'] is False and s['manual']['exit'] == 'plan' and s['auto']['follow'] == 'paper')
    check('M16 오류 없음', not errs, str(errs[:2]))
    b.close()
srv.shutdown()
print(f'\n총 {len(res)}개 중 통과 {sum(res)}개')
