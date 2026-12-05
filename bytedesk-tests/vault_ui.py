# 실전 키 다른 기기와 연동(가짜 서버 + 가짜 바이비트): 패드에서 올리고 폰에서 비밀번호로 받기
import json, time
from playwright.sync_api import sync_playwright
from mock import Mock, serve, SECRET, APIKEY
PORT = 8180; URL = f'http://127.0.0.1:{PORT}/'
srv = serve(PORT); res = []
BASE = 'https://ywpdwcnzkykbbqocgzew.supabase.co'
PW = 'goodpass123'
def check(n, ok, d=''): res.append(ok); print(('PASS ' if ok else 'FAIL ') + n + (f'  — {d}' if d else ''), flush=True)
def txt(pg, sel): return pg.inner_text(sel) if pg.query_selector(sel) and pg.is_visible(sel) else ''
def confirm(pg, yes=True): pg.click(f'#sheet [data-r="{1 if yes else 0}"]'); pg.wait_for_timeout(600)
now = int(time.time() * 1000)
import base64
def jwt(sub): h = base64.urlsafe_b64encode(b'{"alg":"HS256"}').decode().rstrip('='); p = base64.urlsafe_b64encode(json.dumps({'sub': sub}).encode()).decode().rstrip('='); return f'{h}.{p}.sig'
server = {'acts': [], 'vault': None, 'logins': [], 'puts': [], 'dels': 0}
paper = {'start': 10000, 'balance': 10000, 'pos': {}, 'levs': {}, 'hist': [], 'at': now}
def handle(route):
    req = route.request; u = req.url
    def ok(v, st=200): route.fulfill(status=st, content_type='application/json', body=json.dumps(v), headers={'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*'})
    if req.method == 'OPTIONS': return ok({})
    if '/auth/v1/token' in u:
        b = json.loads(req.post_data or '{}'); server['logins'].append(b.get('password'))
        if b.get('password') == PW or 'refresh_token' in u: return ok({'access_token': jwt('user-1'), 'refresh_token': 'r', 'expires_in': 3600})
        return ok({'error_description': 'Invalid login credentials'}, 400)
    if '/rest/v1/kv' in u:
        if req.method == 'GET':
            rows = [{'key': 'paper', 'value': paper, 'rev': 5}]
            if server['vault']: rows.append({'key': 'keyvault', 'value': server['vault'], 'rev': 1})
            return ok(rows)
        if req.method == 'POST': b = json.loads(req.post_data); server['puts'].append(b); server['vault'] = b['value']; return ok(None, 201)
        if req.method == 'DELETE': server['dels'] += 1; server['vault'] = None; return ok(None, 204)
    if '/rest/v1/trades' in u: return ok([])
    if '/rpc/trade_stats' in u: return ok([])
    if '/functions/v1/bd/act' in u:
        server['acts'].extend(json.loads(req.post_data or '{}').get('ops', []))
        return ok({'ok': True, 'results': [], 'tg': {'on': False}})
    return ok({})
def device(pw_, b, name):
    m = Mock(); ctx = b.new_context(viewport={'width': 390, 'height': 844}, service_workers='block')
    sess = json.dumps({'access': jwt('user-1'), 'refresh': 'y', 'exp': now + 86400000, 'email': 'me@example.com'})
    ctx.add_init_script(f"localStorage.setItem('guideSeen','1');localStorage.setItem('ibClosed','true');localStorage.setItem('testNoAlert','1');localStorage.setItem('cloudSess', JSON.stringify({sess}));")
    m.attach(ctx); ctx.route(BASE + '/**', handle)
    pg = ctx.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto(URL); pg.wait_for_timeout(3000)
    return m, ctx, pg, errs
def open_keys(pg):
    pg.goto(URL + '#settings'); pg.wait_for_timeout(600); pg.click('[data-go=keys]'); pg.wait_for_timeout(800)
with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=__import__('mock').CHROME_PATH, args=['--no-sandbox'])
    # ── 패드: 키 넣으면서 연동
    m1, c1, pad, e1 = device(pw, b, 'pad')
    open_keys(pad)
    check('V1 연결 화면에 "다른 기기와 연동" 켜짐', pad.is_checked('#async') and pad.is_visible('#ap'))
    pad.fill('#ak', APIKEY); pad.fill('#as', SECRET); pad.fill('#ap', 'wrongpass1'); pad.click('[data-act=connect]'); pad.wait_for_timeout(1500)
    check('V2 비밀번호 틀리면 연결 전에 멈춤', '틀렸어요' in txt(pad, '#toast') and not server['vault'], txt(pad, '#toast'))
    pad.fill('#ap', PW); pad.click('[data-act=connect]'); pad.wait_for_timeout(2500)
    v = server['vault'] or {}
    check('V3 서버에 금고 올라감(암호문)', v.get('v') == 1 and v.get('ct') and v.get('hint') == f'{APIKEY[:4]}••••{APIKEY[-3:]}', json.dumps(v)[:120])
    raw = json.dumps(server['puts'])
    check('V4 서버로 간 내용에 Secret 원문 없음', SECRET not in raw and 'abcdefghij' not in raw)
    check('V5 실전 전환 질문', pad.is_visible('#sheet'))
    confirm(pad, False)
    open_keys(pad)
    check('V6 연결 화면: 연동됨 표시', '연동됨' in txt(pad, '#screen-keys') if pad.query_selector('#screen-keys') else '연동됨' in pad.inner_text('body'))
    # ── 폰: 비밀번호로 받기
    m2, c2, phone, e2 = device(pw, b, 'phone')
    phone.goto(URL + '#settings'); phone.wait_for_timeout(800)
    check('V7 폰 설정에 "다른 기기 키 있음"', '다른 기기 키 있음' in phone.inner_text('body'))
    phone.click('[data-go=keys]'); phone.wait_for_timeout(800)
    check('V8 폰: 받기 카드', phone.is_visible('[data-act=vget]') and APIKEY[:4] in phone.inner_text('body'))
    phone.fill('#gp', 'wrongpass1'); phone.click('[data-act=vget]'); phone.wait_for_timeout(2500)
    check('V9 틀린 비밀번호 → 안내, 연결 안 됨', '비밀번호가 달라요' in txt(phone, '#toast'), txt(phone, '#toast'))
    phone.fill('#gp', PW); phone.click('[data-act=vget]'); phone.wait_for_timeout(4000)
    check('V10 맞는 비밀번호 → 연결(실전 전환 질문)', phone.is_visible('#sheet'), txt(phone, '#toast'))
    confirm(phone, True); phone.wait_for_timeout(2500)
    tm = phone.evaluate("() => localStorage.getItem('tradeMode')")
    check('V11 폰이 실전 모드로 바뀜', tm and 'live' in tm, str(tm) + ' / ' + txt(phone, '#strip'))
    key = phone.evaluate("() => new Promise(r=>{const q=indexedDB.open('bytedesk');q.onsuccess=()=>{const g=q.result.transaction('kv').objectStore('kv').get('bybitKey');g.onsuccess=()=>r(g.result?{apiKey:g.result.apiKey,ext:g.result.hmac.extractable}:null)}})")
    check('V12 폰에 키 저장(비밀 키는 꺼낼 수 없는 형태)', key and key['apiKey'] == APIKEY and key['ext'] is False, str(key))
    # 실전 진입·종료 → 서버에 텔레그램 부탁(tgEvent) + 끝난 거래 올리기
    phone.click('[data-mode=trade]'); phone.wait_for_timeout(1000)
    phone.click('[data-act=order]'); phone.wait_for_timeout(300); confirm(phone); phone.wait_for_timeout(3500)
    ev = [o for o in server['acts'] if o.get('op') == 'tgEvent']
    check('V12b 실전 진입 → 텔레그램 부탁(tgEvent, [실전])', any(o['kind'] == 'open' and '[실전]' in o['text'] for o in ev), str(ev[:2]))
    phone.click('[data-act=close][data-v="100"]'); phone.wait_for_timeout(300); confirm(phone); phone.wait_for_timeout(9000)
    ev = [o for o in server['acts'] if o.get('op') == 'tgEvent']
    check('V12c 실전 종료 → 텔레그램 부탁 + 거래 기록 올림', any(o['kind'] == 'close' and '[실전]' in o['text'] for o in ev) and any(o.get('op') == 'trades' and o.get('mode') == 'live' for o in server['acts']), str([o for o in ev if o['kind'] == 'close'][:1]))
    # ── 패드: 해제하면서 서버에서도 지우기
    open_keys(pad)
    pad.click('[data-act=disc]'); pad.wait_for_timeout(400); confirm(pad, True); pad.wait_for_timeout(800)
    check('V13 해제 뒤 "서버에서도 지울까요" 질문', pad.is_visible('#sheet'))
    confirm(pad, True); pad.wait_for_timeout(1500)
    check('V14 서버 금고 지워짐', server['vault'] is None and server['dels'] == 1)
    # ── 이미 연결된 기기에서 나중에 연동(Secret 한 번 더)
    open_keys(phone)
    check('V15 폰(연결됨, 서버 금고 없음) → 연동 폼', phone.is_visible('[data-act=vup]'))
    phone.fill('#vs', 'zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz'); phone.fill('#vp', PW); phone.click('[data-act=vup]'); phone.wait_for_timeout(2500)
    check('V16 틀린 Secret → 바이비트가 거절, 금고 안 올라감', server['vault'] is None, txt(phone, '#toast'))
    phone.fill('#vs', SECRET); phone.fill('#vp', PW); phone.click('[data-act=vup]'); phone.wait_for_timeout(2500)
    check('V17 맞는 Secret → 다시 연동', (server['vault'] or {}).get('hint', '').startswith(APIKEY[:4]) and '연동됨' in phone.inner_text('body'), txt(phone, '#toast'))
    check('V18 오류 없음', not e1 and not e2, str((e1 + e2)[:3]))
    b.close()
srv.shutdown()
print(f'\n총 {len(res)}개 중 통과 {sum(res)}개')
