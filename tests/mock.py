# 가짜 바이비트(REST + 공개/개인 WS) + 정적 서버. 테스트 전용.
import json, math, re, hmac, hashlib, threading, time, http.server, socketserver, functools
from urllib.parse import urlparse, parse_qs

import os as _os
ROOT = _os.environ.get('BD_ROOT') or _os.path.normpath(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), '..'))
# 시스템 크롬이 있으면 그걸, 없으면 Playwright 기본 크로미움
CHROME_PATH = next((p for p in ['/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/opt/pw-browsers/chromium'] if _os.path.exists(p) and _os.path.isfile(p)), None)
SECRET = 'abcdefghijklmnopqrstuvwxyz123456'
APIKEY = 'TESTKEY1234567'

def serve(port):
    class Q(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a): pass
    socketserver.TCPServer.allow_reuse_address = True
    srv = socketserver.TCPServer(('127.0.0.1', port), functools.partial(Q, directory=ROOT))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv

now = int(time.time() * 1000)
T0 = (now // 300000) * 300000

def make_bars():
    bars = []; p = 60000.0
    for i in range(400):
        t = T0 - (400 - i) * 300000
        d = math.sin(i / 4) * 40 if i < 370 else -260
        o = p; p = p + d
        bars.append([t, o, max(o, p) + 20, min(o, p) - (900 if i >= 397 else 20), p, 10 + (i % 7)])
    return bars

def _px(t, sc):
    d = 86400000
    return 60000 * sc * (1 + 0.12 * math.sin(t / (d * 23)) + 0.035 * math.sin(t / (d * 2.7)) + 0.012 * math.sin(t / (3600000 * 5.3)) + 0.004 * math.sin(t / 2100000.0))
def synth(t, ms, sc):
    o = _px(t, sc); c = _px(t + ms, sc); w = abs(math.sin(t / 7777777.0)) * 0.005 * o
    return [str(t), str(o), str(max(o, c) + w), str(min(o, c) - w), str(c), '10', '1']

class Mock:
    def __init__(self):
        self.bars = make_bars()
        self.pos = None
        self.orders = []; self.tpsl = []; self.lev = []; self.badsig = 0
        self.keyinfo = {'readOnly': 0, 'permissions': {'ContractTrade': ['Order', 'Position'], 'Wallet': ['AccountTransfer']}, 'ips': ['*'], 'expiredAt': '2027-03-01T00:00:00Z'}
        self.pub = None; self.priv_auth = None
        self.closed = [{'symbol': 'XAUUSDT', 'side': 'Sell', 'qty': '0.01', 'avgEntryPrice': '59000', 'avgExitPrice': '59300', 'closedPnl': '2.95', 'leverage': '20', 'updatedTime': str(now)},
                       {'symbol': 'XAGUSDT', 'side': 'Buy', 'qty': '0.1', 'avgEntryPrice': '3000', 'avgExitPrice': '3030', 'closedPnl': '-3.10', 'leverage': '20', 'updatedTime': str(now - 60000)}]
    def last(self, sym='XAUUSDT'):
        cur = getattr(self, 'cur', {})
        if sym in cur: return cur[sym]
        return self.bars[-1][4] * (1 if sym == 'XAUUSDT' else 0.05)

    def ok(self, r): return {'retCode': 0, 'retMsg': 'OK', 'result': r, 'time': int(time.time() * 1000)}

    def check_sig(self, req):
        h = req.headers; u = urlparse(req.url)
        payload = u.query if req.method == 'GET' else (req.post_data or '')
        exp = hmac.new(SECRET.encode(), (h.get('x-bapi-timestamp', '') + APIKEY + h.get('x-bapi-recv-window', '') + payload).encode(), hashlib.sha256).hexdigest()
        if exp != h.get('x-bapi-sign'): self.badsig += 1
        return exp == h.get('x-bapi-sign')

    def handle(self, route):
        r = route.request; u = urlparse(r.url); path = u.path; q = parse_qs(u.query)
        H = {'access-control-allow-origin': '*', 'content-type': 'application/json'}
        if r.method == 'OPTIONS':
            return route.fulfill(status=200, headers={**H, 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,POST'})
        sym = (q.get('symbol') or ['XAUUSDT'])[0]
        sc = 1 if sym == 'XAUUSDT' else 0.05
        if path == '/v5/market/time': body = self.ok({'timeNano': str(int(time.time() * 1e9))})
        elif path == '/v5/market/kline' and 'start' in q:
            iv = int(q['interval'][0]); ms = iv * 60000; st = int(q['start'][0]); en = int(q['end'][0]); lim = int((q.get('limit') or ['200'])[0])
            self.range_calls = getattr(self, 'range_calls', 0) + 1
            if iv == 1: self.min_calls = getattr(self, 'min_calls', 0) + 1
            first = ((st + ms - 1) // ms) * ms; last = (en // ms) * ms
            ts = list(range(max(first, last - (lim - 1) * ms), last + 1, ms)) if last >= first else []
            body = self.ok({'list': [synth(t, ms, sc) for t in reversed(ts)]})
        elif path == '/v5/market/funding/history':
            self.fund_calls = getattr(self, 'fund_calls', 0) + 1
            en = int(q['endTime'][0]); e8 = (en // 28800000) * 28800000
            body = self.ok({'list': [{'symbol': sym, 'fundingRate': str(round(0.0001 * (1 + math.sin(t / 5e8)), 7)), 'fundingRateTimestamp': str(t)} for t in range(e8, e8 - 200 * 28800000, -28800000)]})
        elif path == '/v5/market/kline':
            if (q.get('interval') or [''])[0] == '15': self.k15 = getattr(self, 'k15', 0) + 1
            if (q.get('interval') or [''])[0] == '60': self.k60 = getattr(self, 'k60', 0) + 1
            if (q.get('interval') or [''])[0] == '240': self.k240 = getattr(self, 'k240', 0) + 1
            self.kline_iv = getattr(self, 'kline_iv', []) + [(q.get('interval') or [''])[0]]
            body = self.ok({'list': [[str(b[0])] + [str(x * sc) for x in b[1:5]] + [str(b[5]), '1'] for b in reversed(self.bars)]})
        elif path == '/v5/market/instruments-info':
            body = self.ok({'list': [{'priceFilter': {'tickSize': '0.1' if sc == 1 else '0.001'}, 'lotSizeFilter': {'qtyStep': '0.001', 'minOrderQty': '0.001', 'maxOrderQty': '1000', 'maxMktOrderQty': '1000', 'minNotionalValue': '5'}, 'leverageFilter': {'maxLeverage': '100'}}]})
        elif path == '/v5/market/tickers': body = self.ok({'list': [{'lastPrice': str(self.last(sym))}]})
        elif path == '/v5/market/open-interest':
            self.oi_calls = getattr(self, 'oi_calls', 0) + 1
            body = self.ok({'list': [{'openInterest': str(50000 + i * 300), 'timestamp': str(now - i * 3600000)} for i in range(25)]})
        elif False: body = self.ok({'list': [{'openInterest': str(50000 + i * 300), 'timestamp': str(now - i * 3600000)} for i in range(25)]})
        elif path == '/v5/market/account-ratio': body = self.ok({'list': [{'buyRatio': '0.66', 'sellRatio': '0.34', 'timestamp': str(now - i * 3600000)} for i in range(24)]})
        else:
            if not self.check_sig(r): body = {'retCode': 10004, 'retMsg': 'error sign!', 'result': {}}
            elif path == '/v5/user/query-api': body = self.ok(self.keyinfo)
            elif path == '/v5/account/wallet-balance': body = self.ok({'list': [{'totalEquity': '1000', 'totalAvailableBalance': '900', 'coin': [{'coin': 'USDT', 'walletBalance': '1000', 'unrealisedPnl': '0'}]}]})
            elif path == '/v5/position/list': body = self.ok({'list': [self.pos] if self.pos else []})
            elif path == '/v5/position/set-leverage': self.lev.append(json.loads(r.post_data)); body = self.ok({})
            elif path == '/v5/order/create':
                o = json.loads(r.post_data); self.orders.append(o); px = self.last(o['symbol'])
                if o.get('reduceOnly'):
                    left = float(self.pos['size']) - float(o['qty'])
                    self.pos = None if left <= 1e-9 else {**self.pos, 'size': f'{left:.3f}'}
                else:
                    lev = self.lev[-1]['buyLeverage'] if self.lev else '10'
                    size = float(o['qty']) + (float(self.pos['size']) if self.pos else 0)
                    self.pos = {'symbol': o['symbol'], 'side': o['side'], 'size': f'{size:.3f}', 'avgPrice': str(px), 'leverage': lev, 'markPrice': str(px), 'liqPrice': str(px * (0.95 if o['side'] == 'Buy' else 1.05)), 'takeProfit': o.get('takeProfit', (self.pos or {}).get('takeProfit', '')), 'stopLoss': o.get('stopLoss', (self.pos or {}).get('stopLoss', '')), 'unrealisedPnl': '0', 'positionIM': str(size * px / float(lev)), 'positionValue': str(size * px), 'positionIdx': 0}
                body = self.ok({'orderId': '1'})
            elif path == '/v5/position/trading-stop':
                o = json.loads(r.post_data); self.tpsl.append(o)
                if self.pos:
                    if 'takeProfit' in o: self.pos['takeProfit'] = o['takeProfit']
                    if 'stopLoss' in o: self.pos['stopLoss'] = o['stopLoss']
                body = self.ok({})
            elif path == '/v5/position/closed-pnl': body = self.ok({'list': self.closed})
            else: body = {'retCode': 10001, 'retMsg': 'unknown ' + path, 'result': {}}
        route.fulfill(status=200, headers=H, body=json.dumps(body))

    def on_pub(self, ws):
        self.pub = ws
        def msg(m):
            d = json.loads(m)
            if d.get('op') == 'subscribe':
                for a in d['args']:
                    if a.startswith('tickers.'):
                        s = a.split('.')[1]
                        ws.send(json.dumps({'topic': a, 'type': 'snapshot', 'data': {'symbol': s, 'lastPrice': str(self.last(s)), 'markPrice': str(self.last(s)), 'price24hPcnt': '-0.0213', 'fundingRate': '0.0001', 'turnover24h': '900000000', 'highPrice24h': str(self.last(s) * 1.03), 'lowPrice24h': str(self.last(s) * 0.97)}}))
            elif d.get('op') == 'ping': ws.send(json.dumps({'op': 'pong'}))
        ws.on_message(msg)

    def on_priv(self, ws):
        def msg(m):
            d = json.loads(m)
            if d.get('op') == 'auth':
                k, exp, sig = d['args']
                good = hmac.new(SECRET.encode(), f'GET/realtime{exp}'.encode(), hashlib.sha256).hexdigest() == sig
                self.priv_auth = good; ws.send(json.dumps({'op': 'auth', 'success': good}))
            elif d.get('op') == 'subscribe': ws.send(json.dumps({'success': True, 'op': 'subscribe'}))
        ws.on_message(msg)

    def price(self, sym, p):
        if not hasattr(self, 'cur'): self.cur = {}
        self.cur[sym] = p
        self.pub.send(json.dumps({'topic': f'tickers.{sym}', 'type': 'delta', 'data': {'symbol': sym, 'lastPrice': str(p)}}))

    def bar(self, sym, o, c, h=None, l=None):
        last = self.bars[-1]
        t = last[0] + 300000 * (1 + getattr(self, '_n', 0)); self._n = getattr(self, '_n', 0) + 1
        h = h if h is not None else max(o, c) + 5; l = l if l is not None else min(o, c) - 5
        self.pub.send(json.dumps({'topic': f'kline.5.{sym}', 'type': 'snapshot', 'data': [{'start': t, 'end': t + 299999, 'interval': '5', 'open': str(o), 'close': str(c), 'high': str(h), 'low': str(l), 'volume': '5', 'turnover': '1', 'confirm': True, 'timestamp': t + 299999}]}))

    def attach(self, ctx):
        ctx.route(re.compile(r'https://api(-demo|-testnet)?\.bybit\.com/.*'), self.handle)
        # 24시간 서버(1.4.3~ 바이트데스크 프로젝트)의 Google 로그인 켬/끔 확인(테스트에선 꺼진 걸로)
        ctx.route('https://ywpdwcnzkykbbqocgzew.supabase.co/auth/v1/settings', lambda r: r.fulfill(status=200, headers={'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'content-type': 'application/json'}, body=json.dumps({'external': {'google': False, 'email': True}})))
        ctx.add_init_script('globalThis.GD_TEST_OPEN = true')  # 주말에 돌려도 시장 열림(쉬는 시간 테스트는 따로 끔)
        ctx.route('https://api.alternative.me/**', lambda r: r.fulfill(status=200, headers={'access-control-allow-origin': '*', 'content-type': 'application/json'}, body=json.dumps({'data': [{'value': '28', 'value_classification': 'Fear'}]})))
        ctx.route_web_socket(re.compile(r'wss://stream\.bybit\.com/v5/public/linear'), self.on_pub)
        ctx.route_web_socket(re.compile(r'wss://stream\.bybit\.com/v5/private'), self.on_priv)
