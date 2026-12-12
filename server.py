import cross, network, gzip, intent, script_intent
import datetime, json, os, re, sqlite3, threading, time, webbrowser, sys
from pathlib import Path
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit
from html import escape

HOME = Path.home()
ROOT = Path(__file__).parent
sources = {}
events = {}
offsets = {}
lock = threading.RLock()
health = {}
files = {p.stem[-36:]:p for folder in ('sessions','archived_sessions')
         for p in (HOME/'.codex'/folder).rglob('rollout-*.jsonl')}
names = {}
workspaces = {}
resources = {}
intents = {}
helpers = {}
script_details = {}
usage = {}
meter_state = {}

def meter(uid, group, payload):
    # Preserve pending calls across incremental reads. Never split a shared sample.
    state=meter_state.setdefault(uid,dict(pending=[],last=None))
    pending=state['pending']
    kind=payload.get('type')
    if kind!='token_count':
        pending.clear()
        return
    info=payload.get('info') or {}
    total=(info.get('total_token_usage') or {}).get('total_tokens')
    sample=info.get('last_token_usage') or {}
    if not isinstance(total,int) or state['last']==total:
        return
    previous=state['last']
    state['last']=total
    calls=pending[:]
    pending.clear()
    if not calls or not sample.get('total_tokens'):return
    if previous is not None and total-previous!=sample['total_tokens']:return
    if sample.get('input_tokens',0)+sample.get('output_tokens',0)!=sample['total_tokens']:return
    record=dict(total=sample['total_tokens'],input=sample.get('input_tokens',0),
                cached=sample.get('cached_input_tokens',0),output=sample.get('output_tokens',0),
                reasoning=sample.get('reasoning_output_tokens',0),shared=len(calls),
                group=len(usage)+1)
    for call in calls:
        usage.setdefault((group,call),record)

ag_parents = {}
network_body = b''
revision = 0
last_key = None

def stamp(s):
    s=re.sub(r'\.(\d+)',lambda m:'.'+m[1][:6].ljust(6,'0'),s)
    return int(datetime.datetime.fromisoformat(s.replace('Z','+00:00')).timestamp()*1000)

def read_db(path, query):
    if not path.is_file(): return []
    try:
        db = sqlite3.connect(path.as_uri()+'?mode=ro', uri=True,timeout=1)
        try:
            return db.execute(query).fetchall()
        finally:
            db.close()
    except sqlite3.Error:
        # Read-only sandbox may prevent SQLite from creating its shared memory file.
        if Path(str(path)+'-wal').exists():
            raise
        db = sqlite3.connect(path.as_uri()+'?immutable=1',uri=True)
        try:
            return db.execute(query).fetchall()
        finally:
            db.close()

def codex():
    rows = read_db(HOME/'.codex/state_5.sqlite',"""select id,source,cwd,rollout_path from threads
        where source not like '%guardian%' order by updated_at desc""")
    for uid,src,cwd,path in rows:
        info = json.loads(src).get('subagent',{}).get('thread_spawn',{}) if src.startswith('{') else {}
        parent = info.get('parent_thread_id',uid)
        name = info.get('agent_path','/root').split('/')[-1]
        workspaces[uid]=cwd
        names[uid] = (parent,name,files.get(uid,Path(path)))
        sources.setdefault(parent,dict(id=parent,project=Path(cwd).name,platform='Codex',agents=['root']))
        if name not in sources[parent]['agents']:
            sources[parent]['agents'].append(name)
    return [r[0] for r in rows]

def gravity():
    rows=read_db(HOME/'.gemini/antigravity/conversation_summaries.db',
        'select conversation_id,parent_conversation_id,workspace_uris from conversation_summaries')
    for uid,parent,uris in rows:
        ag_parents[uid]=parent
        if not parent:
            paths=json.loads(uris or '[]')
            sources['ag'+uid]=dict(project=Path(paths[0]).name if paths else 'Antigravity')

def scan(uid):
    key,actor,path=names[uid]
    if not path.is_file(): return
    pos=offsets.get(uid,0)
    if path.stat().st_size==pos: return
    batch={}
    with path.open('rb') as f:
        f.seek(pos)
        while True:
            line=f.readline()
            if not line.endswith(b'\n'): break
            pos=f.tell()
            head=line[:220]
            if not any(tag in head for tag in (b'_call"',b'"token_count"',b'"task_started"',b'"task_complete"',b'"turn_aborted"',b'"compacted"')):continue
            try:
                e=json.loads(line)
                p=e['payload']
                if p.get('type') in ('token_count','task_started','task_complete','turn_aborted') or e.get('type')=='compacted':
                    meter(uid,key,p)
                    continue
                if p.get('type') not in ('function_call','custom_tool_call'): continue
                meter_state.setdefault(uid,dict(pending=[],last=None))['pending'].append(p['call_id'])
                if len(line)>2000000:continue
                call=p['call_id']
                tool=p['name']
                target=''
                kind='tool'
                if tool in ('spawn_agent','send_message','followup_task','interrupt_agent'):
                    a=json.loads(p['arguments'])
                    target=a.get('target',a.get('task_name','')).split('/')[-1]
                    kind='spawn' if tool=='spawn_agent' else 'message' if tool in ('send_message','followup_task') else 'stop'
                elif tool=='exec':
                    match=re.search(r'tools\.([\w]+)\s*\(',p.get('input',''))
                    if match: tool=match[1]
                purpose,command=intent.analyze(tool,p)
                evidence=script_intent.refine(helpers.setdefault(uid,{}),p.get('input',''),
                                              command,workspaces[uid],purpose)
                if evidence:
                    purpose,detail=evidence
                    script_details[key,call]=detail
                intents[key,call]=purpose
                paths=network.objects_for(tool,p,workspaces[uid],uid)
                if command and not paths:
                    paths=network.command_objects(command,workspaces[uid])
                if paths:
                    resources[key,call]=paths
                batch[call]=[stamp(e['timestamp']),actor,kind,target,tool]
            except (ValueError,KeyError,TypeError): continue
    with lock:
        group=events.setdefault(key,{})
        for call,item in batch.items():
            if call not in group or actor=='root': group[call]=item
        offsets[uid]=pos

def refresh():
    global revision,network_body,last_key
    while True:
        try:
            with lock:
                ids=codex()
            ordered=sorted(ids,key=lambda i:(len(sources[names[i][0]]['agents'])==1,names[i][1]!='root'))
            for i in ordered:
                scan(i)

            health['Codex']='ok'
        except Exception as err: health['Codex']=type(err).__name__
        try:
            with lock: gravity()
            health['Antigravity']='ok'
        except Exception as err: health['Antigravity']=type(err).__name__
        try:
            sessions,codex_info = cross.collect(read_db)
            signature=(tuple(offsets.items()),tuple((p,v[0]) for p,v in cross.CACHE.items()),
                       tuple(ag_parents.items()),len(codex_info))
            if last_key!=signature:
                view=network.build(sources,events,names,resources,ag_parents,sessions,codex_info,intents,script_details,usage)
                body=gzip.compress(json.dumps(view,ensure_ascii=False,separators=(',',':')).encode(),compresslevel=2)
                with lock:
                    revision+=1
                    network_body=body
                    last_key=signature
        except Exception as err:
            health['跨模型']=type(err).__name__
        time.sleep(1.5)

# The optional trust boundary is configured locally, never in the Pages bundle.
PAGE_URL=os.environ.get('ORBIT_PAGES_URL','').strip().rstrip('/')
parsed=urlsplit(PAGE_URL)
if PAGE_URL and (parsed.scheme!='https' or not parsed.hostname or parsed.username
                 or parsed.query or parsed.fragment or not parsed.hostname.endswith('.github.io')):
    raise ValueError('Expected an HTTPS GitHub Pages URL')
PAGES='https://'+parsed.netloc if PAGE_URL else ''
SSH_HOST=os.environ.get('ORBIT_SSH_HOST','').strip()
if SSH_HOST and not re.fullmatch(r'[a-zA-Z0-9_][a-zA-Z0-9_.-]*', SSH_HOST):
    raise ValueError('Use an SSH config alias for ORBIT_SSH_HOST')
pair_codes={}
tokens={}
def issue(store,ttl):
    with lock:
        now=time.monotonic()
        for k in list(store):
            if store[k]<now:del store[k]
        key=secrets.token_urlsafe(32)
        store[key]=now+ttl
        return key

class Handler(BaseHTTPRequestHandler):
    def log_message(self,*args): pass
    def local(self):
        return self.headers.get('Host') in ('127.0.0.1:8765','localhost:8765')
    def end_headers(self):
        if PAGES and self.headers.get('Origin')==PAGES and urlsplit(self.path).path in ('/network','/windows','/exchange'):
            self.send_header('Access-Control-Allow-Origin',PAGES)
            self.send_header('Access-Control-Expose-Headers','ETag, X-Orbit-Online')
            self.send_header('Vary','Origin')
        self.send_header('X-Frame-Options','DENY')
        self.send_header('Referrer-Policy','no-referrer')
        self.send_header('X-Content-Type-Options','nosniff')
        super().end_headers()
    def do_OPTIONS(self):
        if not PAGES or not self.local() or self.headers.get('Origin')!=PAGES or self.path not in ('/network','/windows','/exchange'):
            return self.send_error(403)
        self.send_response(204)
        self.send_header('Access-Control-Allow-Methods','GET, POST, OPTIONS')
        self.send_header('Access-Control-Allow-Headers','Authorization, If-None-Match, X-Orbit-Code')
        self.send_header('Access-Control-Allow-Private-Network','true')
        self.send_header('Access-Control-Max-Age','600')
        self.end_headers()
    def do_POST(self):
        if not PAGES or not self.local() or self.path!='/exchange' or self.headers.get('Origin')!=PAGES:
            return self.send_error(403)
        with lock:
            expires=pair_codes.pop(self.headers.get('X-Orbit-Code',''),0)
        if expires<=time.monotonic():return self.send_error(403)
        token=issue(tokens,8*3600)
        self.send_response(200)
        self.send_header('Content-Type','text/plain')
        self.send_header('Cache-Control','no-store')
        self.end_headers()
        self.wfile.write(token.encode())
    def do_GET(self):
        if not self.local():return self.send_error(403)
        url=urlsplit(self.path)
        origin=self.headers.get('Origin')
        if origin is not None and origin not in ('http://localhost:8765','http://127.0.0.1:8765'):
            auth=self.headers.get('Authorization','')
            if (not PAGES or origin!=PAGES or url.path not in ('/network','/windows') or
                not auth.startswith('Bearer ') or tokens.get(auth[7:],0)<=time.monotonic()):
                return self.send_error(403)
        if url.path=='/pair':
            if not PAGE_URL:return self.send_error(404,'Set ORBIT_PAGES_URL before pairing')
            code=issue(pair_codes,180)
            body=(ROOT/'pair.html').read_text(encoding='utf8').replace('PAIR_LINK',escape(PAGE_URL+'/#pair='+code)).replace('PAGE_DISPLAY',escape(PAGE_URL)).encode()
            mime='text/html'
        elif url.path=='/':
            body=(ROOT/'docs'/'index.html').read_bytes()
            mime='text/html'
        elif url.path=='/firebase-config.json':
            body=(ROOT/'docs'/'firebase-config.json').read_bytes()
            mime='application/json'
        elif url.path in ('/network.js','/cloud.mjs','/public-feed.mjs','/codex-worker.js','/sources.js','/adapters.js','/zstd.js','/vendor/fzstd-0.1.1.js'):
            body=(ROOT/'docs'/url.path[1:]).read_bytes()
            mime='application/javascript'
        elif url.path in ('/network','/windows'):
            if url.path=='/windows' and not SSH_HOST:
                self.send_response(204)
                self.end_headers()
                return
            if url.path=='/windows':
                body,rev=peer.snapshot or (None,0)
                online=time.monotonic()-peer.heartbeat<10 and bool(peer.heartbeat)
            else:
                with lock:body,rev=network_body,revision
                online=True
            tag='"%s-%s-%s-%s"'%(os.getpid(),url.path[1:],rev,int(online))
            if not body:
                body=b'{}'
                tag=None
            elif self.headers.get('If-None-Match')==tag:
                self.send_response(304)
                self.send_header('X-Orbit-Online','1' if online else '0')
                self.end_headers()
                return
            mime='application/json'
        else:return self.send_error(404)
        self.send_response(200)
        self.send_header('Content-Type',mime+'; charset=utf-8')
        if url.path in ('/network','/windows'):
            self.send_header('X-Orbit-Online','1' if online else '0')
            if tag:
                self.send_header('Content-Encoding','gzip')
                self.send_header('ETag',tag)
        self.send_header('Cache-Control','no-store')
        self.send_header('Content-Length',str(len(body)))
        self.end_headers()
        self.wfile.write(body)

if __name__=='__main__':
    import peer, secrets
    server=ThreadingHTTPServer(('127.0.0.1',8765),Handler)
    if SSH_HOST:
        threading.Thread(target=peer.watch,args=(SSH_HOST,),daemon=True).start()
    threading.Thread(target=refresh,daemon=True).start()
    if '--open' in sys.argv: webbrowser.open('http://127.0.0.1:8765/?local')
    server.serve_forever()
