"""Offline Browser Live laboratory worker. JSON lines on private stdio only."""
import sys, json, base64, time, uuid, select, os, signal
from playwright.sync_api import sync_playwright

PAGES = {
    "https://browser.example.invalid/": ("Início", "Seu navegador de trabalho.", "Ambiente isolado · nenhuma conexão com sistemas reais."),
    "https://browser.example.invalid/reports": ("Relatórios", "Relatórios de demonstração", "Nenhum relatório real foi consultado ou alterado."),
}
WIDTH, HEIGHT = 960, 540

def fixture(url):
    label, title, desc = PAGES[url]
    return f"""<!doctype html><html lang="pt-BR"><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'">
    <title>{label} | uni.desk laboratório</title><style>
    *{{box-sizing:border-box}}body{{margin:0;background:#f2f5f8;color:#15283d;font:18px Arial,sans-serif}}
    header{{background:#13273d;color:white;padding:22px 34px;font-size:23px;font-weight:bold}}
    nav{{padding:20px 34px;background:white;border-bottom:1px solid #dce4eb}}
    nav span{{margin-right:24px;color:#405a72}}main{{margin:42px auto;width:82%;background:white;border-radius:18px;padding:34px;border:1px solid #dce4eb}}
    h1{{font-size:36px;letter-spacing:-1px;margin:18px 0}}p{{line-height:1.5;color:#405a72}}
    small{{color:#16665b;font-weight:bold}}footer{{margin:26px 0;color:#65788a;font-size:14px}}
    </style><header>uni.desk / Browser Live</header><nav><span>Início</span><span>Relatórios</span><span>Laboratório</span></nav>
    <main><small>● SESSÃO DE DEMONSTRAÇÃO</small><h1>{title}</h1><p>{desc}</p><footer>Chromium · página sintética · somente visualização</footer></main></html>"""

class Worker:
    def __init__(self, playwright):
        self.pw=playwright
        self.browser=self.context=self.page=None
        self.session=None
        self.deadline=0
        self.seq=0
        self.virtual_url=None

    def close(self):
        old=self.browser
        self.browser=self.context=self.page=self.session=None
        self.deadline=0
        self.virtual_url=None
        if old: old.close()

    def expire(self):
        if self.session and time.monotonic() >= self.deadline:
            self.close()

    def route(self, route):
        route.abort()

    def execute(self, op, args):
        self.expire()
        if op == "start":
            if set(args)!={"url"} or args["url"] not in PAGES or self.session:
                raise ValueError("REJECTED")
            try:
                self.browser=self.pw.chromium.launch(
                    executable_path=os.environ.get("CHROMIUM_EXECUTABLE") or None,
                    headless=True, chromium_sandbox=True, timeout=10000,
                    args=["--disable-background-networking"])
                self.context=self.browser.new_context(viewport={"width":WIDTH,"height":HEIGHT},
                    device_scale_factor=1,accept_downloads=False,service_workers="block",
                    java_script_enabled=False,offline=True)
                self.context.route("**/*",self.route)
                self.page=self.context.new_page()
                self.page.set_content(fixture(args["url"]),wait_until="load",timeout=5000)
                self.virtual_url=args["url"]
                self.session=str(uuid.uuid4())
                self.deadline=time.monotonic()+300
                self.seq=0
                return self.frame()
            except BaseException:
                self.close()
                raise
        if not self.session or args.get("sessionId")!=self.session:
            raise ValueError("REJECTED")
        if op == "close" and set(args)=={"sessionId"}:
            sid=self.session
            self.close()
            return {"sessionId":sid,"state":"closed","synthetic":True}
        if op == "navigate" and set(args)=={"sessionId","url"} and args["url"] in PAGES:
            self.page.set_content(fixture(args["url"]),wait_until="load",timeout=5000)
            self.virtual_url=args["url"]
        elif op != "frame" or set(args)!={"sessionId"}:
            raise ValueError("REJECTED")
        return self.frame()

    def frame(self):
        if self.page.url != "about:blank" or self.virtual_url not in PAGES: 
            self.close()
            raise ValueError("REJECTED")
        image=self.page.screenshot(type="jpeg",quality=75,timeout=5000)
        if len(image)>300000: raise ValueError("FRAME_TOO_LARGE")
        self.seq+=1
        return {"sessionId":self.session,"state":"active","synthetic":True,
                "url":self.virtual_url,"title":self.page.title(),"width":WIDTH,"height":HEIGHT,
                "sequence":self.seq,"remainingSeconds":max(0,int(self.deadline-time.monotonic())),
                "jpegBase64":base64.b64encode(image).decode("ascii")}

def main():
    with sync_playwright() as pw:
        worker=Worker(pw)
        try:
            # Read binary lines without buffered read-ahead; one request in flight.
            while True:
                worker.expire()
                ready,_,_=select.select([sys.stdin.buffer],[],[],0.5)
                if not ready: continue
                line=sys.stdin.buffer.readline(8193)
                if not line: break
                if len(line)>8192: break
                rid=None
                try:
                    req=json.loads(line); rid=req["id"]
                    if set(req)!={"id","op","args"} or type(rid) is not int or type(req["args"]) is not dict:
                        raise ValueError()
                    result=worker.execute(req["op"],req["args"])
                    reply={"id":rid,"result":result}
                except Exception:
                    reply={"id":rid,"error":"REQUEST_REJECTED"}
                print(json.dumps(reply,separators=(",",":")),flush=True)
        finally: worker.close()
if __name__=="__main__":
    def stop(*_): raise SystemExit(0)
    signal.signal(signal.SIGTERM,stop)
    main()
