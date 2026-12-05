# 24시간 서버 실전(가짜 서버): 맡기기 → 오토는 서버가(기기는 주문 안 냄) → 위쪽 '오토 실행 중' 표시 → 지우기
import json, time, base64
from playwright.sync_api import sync_playwright
from mock import Mock, serve, SECRET, APIKEY
PORT = 8184
exec(open('auto_both.py').read().split("with sync_playwright() as pw:")[0].split("PORT = 8143")[1], globals())
BASE = 'https://ywpdwcnzkykbbqocgzew.supabase.co'
now = int(time.time() * 1000)
def jwt(sub): h = base64.urlsafe_b64encode(b'{"alg":"HS256"}').decode().rstrip('='); p = base64.urlsafe_b64encode(json.dumps({'sub': sub}).encode()).decode().rstrip('='); return f'{h}.{p}.sig'
SV = {'acts': [], 'livesrv': None, 'kv': {}}
def handle(route):
    req = route.request; u = req.url
    def ok(v, st=200): route.fulfill(status=st, content_type='application/json', body=json.dumps(v), headers={'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*'})
    if req.method == 'OPTIONS': return ok({})
    if '/auth/v1/token' in u: return ok({'access_token': jwt('user-1'), 'refresh_token': 'r', 'expires_in': 3600})
    if '/rest/v1/kv' in u and req.method == 'GET':
        rows = [{'key': k, 'value': v, 'rev': 1} for k, v in SV['kv'].items()]
        if SV['livesrv']: rows.append({'key': 'livesrv', 'value': SV['livesrv'], 'rev': int(time.time())})
        return ok(rows)
    if '/rest/v1/trades' in u or '/rpc/' in u: return ok([])
    if '/functions/v1/bd/act' in u:
        ops = json.loads(req.post_data or '{}').get('ops', []); SV['acts'].extend(ops); out = {'ok': True, 'results': []}
        for o in ops:
            if o['op'] == 'liveKeyPut': SV['livesrv'] = {'on': True, 'hint': o['apiKey'][:4] + '••••' + o['apiKey'][-3:], 'at': now}
            if o['op'] == 'liveKeyDel': SV['livesrv'] = {'on': False, 'at': now}
            if o['op'] == 'run': SV['kv']['run'] = o['value']
            if o['op'] == 'tgStatus': out['tg'] = {'on': False}
        return ok(out)
    return ok({})
with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path=__import__('mock').CHROME_PATH, args=['--no-sandbox'])
    sess = json.dumps({'access': jwt('user-1'), 'refresh': 'y', 'exp': now + 86400000, 'email': 'me@example.com'})
    m, ctx, pg, errs = setup(b, {'auto': {'source': 'both', 'tf': '5', 'officeTf': '5', 'maxTrades': 10, 'follow': 'off'}}, bear=True, extra_init=f"localStorage.setItem('cloudSess', JSON.stringify({sess}));")
    ctx.route(BASE + '/**', handle)
    pg.goto(URL + '#keys'); pg.wait_for_timeout(1500)
    pg.fill('#ak', APIKEY); pg.fill('#as', SECRET)
    if pg.query_selector('#async'): pg.uncheck('#async')
    pg.click('[data-act=connect]'); pg.wait_for_timeout(1500); confirm(pg); pg.wait_for_timeout(2000)
    pg.goto(URL + '#keys'); pg.wait_for_timeout(1200)
    card = txt(pg, '#srvcard')
    check('R1 24시간 서버 실전 카드(꺼짐 · 위험·안전장치 안내)', '꺼짐' in card and '위험' in card and '하루 매매 손실' in card and '/stop' in card, card[:80])
    pg.fill('#srvsec', SECRET); pg.click('[data-act=srvput]'); pg.wait_for_timeout(500)
    check('R2 맡기기 전에 위험 확인', pg.is_visible('#sheet') and '서버에 맡길까요' in pg.inner_text('#sheet'))
    confirm(pg); pg.wait_for_timeout(2500)
    puts = [o for o in SV['acts'] if o['op'] == 'liveKeyPut']
    check('R3 서버에 키 맡김(liveKeyPut)', puts and puts[0]['apiKey'] == APIKEY and puts[0]['secret'] == SECRET)
    check('R4 카드: 켜짐', '켜짐' in txt(pg, '#srvcard'), txt(pg, '#srvcard')[:60])
    # 오토 켜기 → 서버가 돌림
    pg.click('[data-mode=trade]'); pg.wait_for_timeout(1000)
    n0 = len(m.orders)
    pg.click('[data-act=autostart]'); pg.wait_for_timeout(300); sh = txt(pg, '#sheet'); pg.click('#sheet [data-r="0"]'); pg.wait_for_timeout(400)
    check('R4b 키를 서버에 맡겼으면 켜기 안내에 "앱을 꺼도 계속"', '24시간 서버가' in sh and '앱을 닫거나 폰을 꺼도' in sh and '화면이 켜져 있을 때만' not in sh, sh[:300])
    start_auto(pg); pg.wait_for_timeout(1500)
    r = idb(pg, 'run') or {}
    check('R5 실전 오토 = 서버가 돌림(runner=server, 기기 이름표 없음)', r.get('runner') == 'server' and r.get('env') == 'live' and not r.get('device'), json.dumps({k: r.get(k) for k in ['runner', 'env', 'device']}))
    cur = m.last(); m.bar('BTCUSDT', cur + 3, cur); pg.wait_for_timeout(4000); ff(pg, 30)
    check('R6 기기는 실전 주문 안 냄(서버가 함)', len(m.orders) == n0, f'{len(m.orders) - n0}개')
    check('R7 오토 카드: 서버가 판단', '24시간 서버가 1분마다' in txt(pg, '#autocard'))
    ab = txt(pg, '#autobar')
    check('R8 맨 위 "오토 모드 실행 중 · 실전 · ☁ 서버"', '오토 실행 중' in ab and '실전' in ab and '서버' in ab and pg.get_attribute('#autobar', 'class') == 'live', ab)
    pg.click('[data-mode=office]'); pg.wait_for_timeout(800)
    check('R9 사무실 화면에서도 맨 위 표시', pg.is_visible('#autobar'))
    pg.click('#autobar'); pg.wait_for_timeout(800)
    check('R10 누르면 트레이딩 오토 카드로', not pg.is_hidden('#panel-trade'))
    pg.click('[data-act=autostop]'); pg.wait_for_timeout(1000)
    check('R11 오토 멈추면 맨 위 표시 사라짐', pg.is_hidden('#autobar'))
    pg.goto(URL + '#keys'); pg.wait_for_timeout(1000)
    pg.click('[data-act=srvdel]'); pg.wait_for_timeout(400); confirm(pg); pg.wait_for_timeout(2000)
    check('R12 서버에서 키 지우기', any(o['op'] == 'liveKeyDel' for o in SV['acts']) and '꺼짐' in txt(pg, '#srvcard'))
    check('R13 오류 없음', not errs, str(errs[:2]))
    # 모의 오토도 맨 위 표시(초록)
    ctx.close()
    m, ctx, pg, errs = setup(b, {'auto': {'source': 'rule', 'maxTrades': 10, 'follow': 'off'}})
    start_auto(pg); pg.wait_for_timeout(800)
    ab = txt(pg, '#autobar')
    check('R14 모의 오토도 맨 위 표시', '오토 실행 중 · 모의' in ab and pg.get_attribute('#autobar', 'class') == '', ab)
    pg.query_selector('#autobar').screenshot(path=__import__('os').path.join(__import__('tempfile').gettempdir(), 'autobar.png'))
    b.close()
srv.shutdown()
fails = [r for r in results if not r[1]]
print(f'\n총 {len(results)}개 중 통과 {len(results) - len(fails)}개, 실패 {len(fails)}개')
