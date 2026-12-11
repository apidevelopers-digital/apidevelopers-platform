"""Test the actual widget in Chromium with a simulated MCP Apps host."""
import base64, json, os
from pathlib import Path
from playwright.sync_api import sync_playwright
p=Path(__file__).parent
widget=(p/"widget.html").read_text()
image=base64.b64encode((p/"browser-frame.jpg").read_bytes()).decode()
with sync_playwright() as pw:
    b=pw.chromium.launch(executable_path=os.environ.get("CHROMIUM_EXECUTABLE") or None,
                        headless=True,chromium_sandbox=True)
    try:
        page=b.new_page(viewport={"width":1080,"height":800})
        page.set_content("<iframe id='widget' style='width:100%;height:750px;border:0'></iframe>")
        page.evaluate("""({html,image})=>{
          let seq=1, url='https://browser.example.invalid/', sid='synthetic-session';
          const frame=document.getElementById('widget');
          const response=state=>({structuredContent:{sessionId:sid,synthetic:true,state,
             url,sequence:seq,remainingSeconds:250},_meta:{jpegBase64:image}});
          window.addEventListener('message', e=>{
            if(e.source!==frame.contentWindow)return;
            const m=e.data;if(m.jsonrpc!=='2.0')return;
            const send=data=>frame.contentWindow.postMessage({jsonrpc:'2.0',...data},'*');
            if(m.method==='ui/initialize')send({id:m.id,result:{protocolVersion:'2026-01-26'}});
            if(m.method==='ui/notifications/initialized')send({method:'ui/notifications/tool-result',params:response('active')});
            if(m.method==='tools/call'){
              const a=m.params.arguments;if(a.sessionId!==sid)return;
              if(m.params.name==='browser_navigate')url=a.url;
              seq++;
              send({id:m.id,result:response(m.params.name==='browser_close'?'closed':'active')});
            }
          });
          frame.srcdoc=html;
        }""",{"html":widget,"image":image})
        f=page.frame_locator("#widget")
        f.get_by_text("Sessão ativa",exact=True).wait_for(timeout=8000)
        f.locator("#frame").wait_for(state="visible")
        assert f.locator("#frame").evaluate("(el)=>el.complete && el.naturalWidth===960")
        f.locator("#url").select_option("https://browser.example.invalid/reports")
        f.locator("#go").click()
        f.get_by_text("Quadro 2",exact=False).wait_for(timeout=5000)
        f.locator("#refresh").click()
        f.get_by_text("Quadro 3",exact=False).wait_for(timeout=5000)
        f.locator("#pause").click()
        f.get_by_text("Quadro 4",exact=False).wait_for(timeout=6000)
        f.locator("#pause").click()
        page.wait_for_timeout(2300)
        assert "Quadro 4" in f.locator("#caption").inner_text()
        page.screenshot(path=str(p/"widget-preview.png"))
        f.locator("#close").click()
        f.get_by_text("Sessão encerrada",exact=True).wait_for(timeout=5000)
        assert f.locator("#frame").is_hidden()
        print("WIDGET_MOCK_HOST=PASS")
        print("IMAGE_NAVIGATE_REFRESH_PAUSE_CLOSE=PASS")
    finally: b.close()
