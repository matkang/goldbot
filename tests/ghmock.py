# 가짜 깃허브 Gist API — 두 기기(브라우저 컨텍스트)가 같은 저장소를 씀
import json, re, hashlib, threading
class Gist:
    def __init__(self):
        self.gists = {}; self.lock = threading.Lock(); self.patches = 0; self.gets = 0; self.n304 = 0
    def body(self, g):
        return {'id': g['id'], 'description': g['description'], 'public': False, 'files': {k: {'filename': k, 'content': v['content'], 'truncated': False} for k, v in g['files'].items()}}
    def etag(self, g): return '"' + hashlib.md5(json.dumps(g['files'], sort_keys=True).encode()).hexdigest() + '"'
    def handle(self, route):
        r = route.request
        H = {'access-control-allow-origin': '*', 'access-control-expose-headers': 'ETag', 'content-type': 'application/json'}
        if r.method == 'OPTIONS':
            return route.fulfill(status=204, headers={**H, 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,POST,PATCH'})
        if (r.headers.get('authorization') or '') != 'Bearer ghp_TEST':
            return route.fulfill(status=401, headers=H, body='{"message":"Bad credentials"}')
        path = r.url.split('api.github.com')[1].split('?')[0]
        with self.lock:
            if path == '/gists' and r.method == 'GET':
                return route.fulfill(status=200, headers=H, body=json.dumps([self.body(g) for g in self.gists.values()]))
            if path == '/gists' and r.method == 'POST':
                d = json.loads(r.post_data); gid = f'g{len(self.gists)+1}'
                g = {'id': gid, 'description': d.get('description', ''), 'files': {k: {'content': v['content']} for k, v in d['files'].items()}}
                self.gists[gid] = g
                return route.fulfill(status=201, headers={**H, 'etag': self.etag(g)}, body=json.dumps(self.body(g)))
            m = re.match(r'/gists/(\w+)$', path)
            if m and m.group(1) in self.gists:
                g = self.gists[m.group(1)]
                if r.method == 'GET':
                    self.gets += 1
                    et = self.etag(g)
                    if r.headers.get('if-none-match') == et:
                        self.n304 += 1
                        return route.fulfill(status=304, headers={**H, 'etag': et})
                    return route.fulfill(status=200, headers={**H, 'etag': et}, body=json.dumps(self.body(g)))
                if r.method == 'PATCH':
                    self.patches += 1
                    d = json.loads(r.post_data)
                    for k, v in d['files'].items(): g['files'][k] = {'content': v['content']}
                    return route.fulfill(status=200, headers={**H, 'etag': self.etag(g)}, body=json.dumps(self.body(g)))
            return route.fulfill(status=404, headers=H, body='{}')
    def doc(self):
        g = next(iter(self.gists.values()), None)
        return json.loads(g['files']['golddesk-sync.json']['content']) if g else None
    def attach(self, ctx): ctx.route('https://api.github.com/**', self.handle)
