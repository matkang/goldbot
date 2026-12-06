import re, http.server, socketserver, functools, threading
from playwright.sync_api import sync_playwright
from mock import Mock
class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*a): pass
socketserver.TCPServer.allow_reuse_address=True
srv=socketserver.TCPServer(('127.0.0.1',8134),functools.partial(Q,directory='/tmp/upd')); threading.Thread(target=srv.serve_forever,daemon=True).start()
m=Mock()
def bump(v):
    for f,pat,rep in [('/tmp/upd/js/app.js',r"const VERSION = '[^']+';",f"const VERSION = '{v}';"),('/tmp/upd/sw.js',r"const VERSION = 'gd-[^']+';",f"const VERSION = 'gd-{v}';")]:
        s=open(f).read(); open(f,'w').write(re.sub(pat,rep,s))
with sync_playwright() as pw:
    for eng in (['chromium','webkit'] if __import__('os').path.exists(pw.webkit.executable_path) else ['chromium']):  # webkit 없으면 크로미움만
        bump('1.5.1')
        b = pw.chromium.launch(executable_path=__import__('mock').CHROME_PATH, args=['--no-sandbox']) if eng=='chromium' else pw.webkit.launch()
        ctx=b.new_context(viewport={'width':390,'height':844}, service_workers='allow')
        ctx.add_init_script("localStorage.setItem('gd.guideSeen','1');localStorage.setItem('gd.welcomed','true');localStorage.setItem('gd.testNoAlert','1');localStorage.setItem('gd.ibClosed','true')")
        m.attach(ctx); pg=ctx.new_page()
        pg.goto('http://127.0.0.1:8134/'); pg.wait_for_timeout(2500); pg.reload(); pg.wait_for_timeout(2000)
        pg.click('#settings-btn'); pg.wait_for_timeout(400)
        pg.click('[data-act=update]'); pg.wait_for_timeout(1500)
        print(eng,'same version:', pg.inner_text('#toast'), '|', pg.inner_text('#updsub'))
        bump('1.5.9')
        pg.click('[data-act=update]'); pg.wait_for_timeout(5000)
        pg.goto('http://127.0.0.1:8134/#settings'); pg.wait_for_timeout(1500)
        print(eng,'after update:', pg.inner_text('#updsub'))
        b.close()
srv.shutdown()
