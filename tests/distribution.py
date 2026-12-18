"""Exercise the Windows installer against a loopback release feed and scratch desktop."""
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
import zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from contextlib import closing
import socket

dist = Path(sys.argv[1]).resolve()
name = 'Stupid-Chess-win-x64.zip'
scratch = Path(tempfile.mkdtemp(prefix='Stupid Chess QA '))
root = scratch/'app'
desktop = scratch/'Desktop'
desktop.mkdir()
link = desktop/'Stupid Chess.lnk'
original = dist/name
baseline_archive = os.getenv('SC_BASELINE_ZIP')
baseline = 'v1.0.0' if baseline_archive else 'v0.9.9'
with zipfile.ZipFile(original) as packed:
    candidate='v'+packed.read('version.txt').decode().strip()
if os.getenv('SC_FRESH_ONLY'):
    baseline_archive=None
    baseline=candidate
with closing(socket.socket()) as s:
    s.bind(('127.0.0.1',0))
    port = s.getsockname()[1]
url = f'http://127.0.0.1:{port}/'
ps = ['powershell.exe','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass']
def shell(code):
    return subprocess.check_output(ps+['-Command',code],text=True,timeout=100).strip()
def quote(text):
    return "'"+str(text).replace("'","''")+"'"

class Feed(BaseHTTPRequestHandler):
    def log_message(self,*args): pass
    def do_GET(self):
        if self.path=='/latest':
            self.server.checks += 1
            r = self.server.release
            if r is None:
                self.send_error(503)
                return
            data = json.dumps(r).encode()
        elif self.path=='/install.ps1':
            if baseline_archive and self.server.release['tag_name'] == baseline:
                with zipfile.ZipFile(baseline_archive) as z:
                    member = next(n for n in z.namelist() if n.replace(chr(92),'/') == 'scripts/install.ps1')
                    script = z.read(member).decode('utf-8-sig')
            else:
                script = (dist/'install.ps1').read_text(encoding='utf-8-sig')
            data = isolated(script).encode()
        elif self.path.endswith('/'+name):
            data = self.server.archive.read_bytes()
        else:
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header('Content-Type','application/json' if self.path=='/latest' else 'application/octet-stream' if self.path.endswith('.zip') else 'text/plain; charset=utf-8')
        self.send_header('Content-Length',str(len(data)))
        self.end_headers()
        self.wfile.write(data)

feed = ThreadingHTTPServer(('127.0.0.1',0),Feed)
feed.checks=0
origin = 'http://127.0.0.1:'+str(feed.server_port)
threading.Thread(target=feed.serve_forever,daemon=True).start()

def isolated(script):
    # Substitute only test boundaries. No override switches exist in production.
    start=script.index('$root = ')
    end=script.index('$zipName = ')
    script=script[:start]+f"""$root = {quote(root)}
$desktop = {quote(desktop)}
$feed = '{origin}/latest'
$releaseBase = '{origin}'
"""+script[end:]
    return script.replace('$port = 4747',f'$port = {port}').replace('Start-Process -FilePath $url',"""[IO.File]::WriteAllText("$root/browser.txt",$url)""").replace("$env:AUTO_EXIT = '1'", "$env:AUTO_EXIT = '1'; $env:AUTO_EXIT_GRACE_MS='350'; $env:AUTO_EXIT_IDLE_MS='15000'")

def publish(tag, broken=False, corrupt=False):
    archive = original
    if baseline_archive and tag == baseline and not broken:
        archive = Path(baseline_archive)
    elif tag != candidate or broken:
        archive = scratch/(tag+'.zip')
        with zipfile.ZipFile(original) as src,zipfile.ZipFile(archive,'w',zipfile.ZIP_DEFLATED,compresslevel=1) as dst:
            for entry in src.namelist():
                key=entry.replace(chr(92),'/')
                data=src.read(entry)
                if key=='version.txt':data=tag[1:].encode()
                if broken and key=='server/server.js':data+=b'\nif(isMain)process.exit(17);\n'
                dst.writestr(key,data)
    feed.archive=archive
    sha='0'*64 if corrupt else hashlib.sha256(archive.read_bytes()).hexdigest()
    feed.release=dict(tag_name=tag,draft=False,prerelease=False,assets=[dict(name=name,digest='sha256:'+sha)])

def wait_for(predicate,limit=35):
    start=time.monotonic()
    while time.monotonic()-start<limit:
        if predicate(): return
        time.sleep(.15)
    raise RuntimeError((root/'updates.log').read_text() if (root/'updates.log').exists() else 'Timeout')
def api(path,body=None):
    req=urllib.request.Request(url+'api/'+path,data=json.dumps(body).encode() if body is not None else None,headers={'Content-Type':'application/json'})
    with urllib.request.urlopen(req,timeout=5) as r:return json.load(r)
def down():
    with socket.socket() as sock:return sock.connect_ex(('127.0.0.1',port))!=0
def stop():
    with urllib.request.urlopen(url+'api/live',timeout=4) as r:r.readline()
    wait_for(down,12)
def launch(expect,rollback=False):
    path=root/'launch.ps1'
    path.write_text(isolated(path.read_text(encoding='utf-8-sig')),encoding='utf-8-sig')
    marker=root/'browser.txt'
    marker.unlink(missing_ok=True)
    before=feed.checks
    if rollback:
        subprocess.run(ps+['-File',str(path),'-Rollback'],check=True,timeout=60)
    else:
        os.startfile(str(link))
    wait_for(marker.exists)
    assert marker.read_text()==f'http://localhost:{port}/'
    assert rollback or feed.checks>before
    assert api('ping')['build'].startswith(expect+'-')
    assert json.loads((root/'current.json').read_text())['active'].startswith(expect+'-')

def check_dependencies(fresh=False):
    if os.getenv('SC_QA_VOICE'):
        # Keep the actual packaged server alive while its background child works.
        with urllib.request.urlopen(url+'api/live',timeout=5) as live:
            live.readline()
            wait_for(lambda:api('setup').get('piper',{}).get('state') in ('ready','error'), limit=420)
            assert api('setup')['piper']['state']=='ready',api('setup')
            req=urllib.request.Request(url+'api/voice',data=b'{"face":"shock","text":"Wait! That was checkmate."}',headers={'Content-Type':'application/json'})
            with urllib.request.urlopen(req,timeout=25) as wav:
                data=wav.read()
            assert data.startswith(b'RIFF') and len(data)>22050
            print('PASS packaged Mittens speaks a real WAV '+('after fresh install' if fresh else 'after upgrading from the previous release'),flush=True)
            if os.getenv('SC_QA_OLLAMA'):
                wait_for(lambda:api('setup').get('ollama',{}).get('state') in ('ready','error'), limit=1000)
                assert api('setup')['ollama']['state']=='ready',api('setup')
                models=api('providers/ollama/models')['models']
                assert any(m['id']=='frob/qwen3.5-instruct:4b' for m in models),models
                print('PASS fresh install reuses existing Ollama and its model' if fresh else 'PASS clean Windows installed Ollama, started API and pulled default model',flush=True)

try:
    publish(baseline)
    shell(f"& ([scriptblock]::Create(([Net.WebClient]::new().DownloadString('{origin}/install.ps1'))))")
    assert link.is_file() and (root/'stupid-chess.ico').is_file()
    assert 'stupid-chess.ico' in shell(f'(New-Object -ComObject WScript.Shell).CreateShortcut({quote(link)}).IconLocation')
    assert api('ping')['build'].startswith(baseline+'-')
    g=api('games',dict(provider='stockfish',model='1320 Elo',color='black'))
    assert api('games/'+g['id']+'/ai',{})['moves'][0]['status']=='legal'
    api('games/'+g['id']+'/resign',{})
    saved=(root/'data/games.json').read_bytes()
    print('PASS fresh one-line install, icon, bundled engine, save',flush=True)
    if os.getenv('SC_FRESH_ONLY'):
        assert baseline == candidate
        check_dependencies(fresh=True)
        stop()
        sys.exit(0)
    if os.getenv('SC_BROWSER_TEST'):
        from playwright.sync_api import sync_playwright
        pw=sync_playwright().start()
        browser=pw.chromium.launch(channel='chrome',headless=True)
        ctx=browser.new_context()
        page=ctx.new_page()
        page.goto(url)
        page.click('[data-provider=stockfish]')
        page.click('[data-model="700 Elo"]')
        page.click('[data-color=black]')
        page.close()
        wait_for(down,12)
    else:stop()
    publish(candidate)
    launch(candidate)
    assert api('history')['games'][0]['id']==g['id']
    check_dependencies()
    if os.getenv('SC_BROWSER_TEST'):
        page=ctx.new_page()
        page.goto(url)
        page.wait_for_selector('[data-model="700 Elo"].active')
        assert page.locator('[data-color=black].active').count()==1
        page.click('#start-btn')
        page.wait_for_selector('#moves .mv.ai')
        print('PASS browser settings and actual Stockfish opening after upgrade',flush=True)
        browser.close()
        pw.stop()
        wait_for(down,12)
    else:stop()
    print('PASS shortcut and upgrade to unmodified candidate',flush=True)
    publish('v9999.1.1',corrupt=True)
    launch(candidate)
    stop()
    assert 'SHA-256 mismatch' in (root/'updates.log').read_text(encoding='utf-8-sig')
    print('PASS corrupt update rejected',flush=True)
    publish('v9999.1.2',broken=True)
    launch(candidate)
    stop()
    assert 'server exited' in (root/'updates.log').read_text(encoding='utf-8-sig')
    print('PASS failed startup fell back to working game',flush=True)
    launch(baseline,rollback=True)
    stop()
    publish(candidate)
    launch(baseline)
    stop()
    feed.release=None
    launch(baseline)
    stop()
    assert saved==(root/'data/games.json').read_bytes()
    print('PASS manual rollback, hold, offline launch, byte-identical save',flush=True)
finally:
    feed.shutdown()
    if down() and scratch.parent.resolve()==Path(tempfile.gettempdir()).resolve() and scratch.name.startswith('Stupid Chess QA '):
        # Windows can briefly retain handles after the packaged backend exits.
        for attempt in range(24):
            try:
                shutil.rmtree(scratch)
                break
            except FileNotFoundError:
                break
            except PermissionError:
                if attempt==23: raise
                time.sleep(.5)
