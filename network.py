"""Build an instance-level event stream without exposing prompts or shell commands."""
import hashlib
import os
import json
import re
import shlex
from pathlib import Path
import cross
import intent
import script_intent

SAFE_FILE = re.compile(r'[\w .()@+-]{1,90}\.[a-zA-Z0-9]{1,12}$')


def filename(value):
    name = Path(value).name if isinstance(value,str) else ''
    if SAFE_FILE.fullmatch(name) and not name.startswith('.') and not re.search(
            r'(?i)secret|credential|token|passwd|\.pem$|\.key$',name):
        return name
    return ''


def file_object(value, cwd):
    label = filename(value)
    if not label:
        return None
    # Send the basename and a stable identity, keeping local paths on the server.
    path = os.path.normpath(os.path.join(cwd, value))
    key = hashlib.sha256(path.encode()).hexdigest()[:20]
    return dict(key='file:'+key, label=label, type='file')


def objects_for(tool, payload, cwd, uid):
    if tool not in ('exec_command','apply_patch','view_image','read_file','write_file','edit_file','write_stdin'):
        return []
    raw = payload.get('input','')
    try:
        args = json.loads(payload.get('arguments','{}'))
    except ValueError:
        return []
    if raw and tool!='apply_patch':
        # Match a direct call, never source code embedded in another command.
        prefix = r'^\s*(?://[^\n]*\n\s*)?(?:(?:let|const|var)\s+\w+\s*=\s*)?(?:text\(|image\()?\s*\(*\s*(?:await\s+)?tools\.'
        direct = re.match(prefix+re.escape(tool)+r'\s*\(\s*\{',raw)
        if not direct:
            return []
        raw = raw[direct.end():]
    if tool=='write_stdin':
        session=args.get('session_id')
        if session is None:
            match=re.search(r'^\s*session_id\s*:\s*(\d+)\b',raw)
            session=match[1] if match else None
        if session is not None and str(session).isdigit():
            return [dict(key=f'terminal:{uid}:{session}',label=f'终端 #{session}',type='terminal')]
        return []
    workdir=args.get('workdir')
    if not workdir:
        match=re.search(r"""\bworkdir\s*:\s*["']([^"'\n]+)["']""",raw)
        workdir=match[1] if match else None
    if isinstance(workdir,str):
        cwd=os.path.join(cwd,workdir)
    if tool=='apply_patch':
        if not re.match(r'^\s*(?:(?:text\()?await\s+tools\.apply_patch\(\s*[`\x22\x27])?\*\*\* Begin Patch',raw):
            return []
        candidates = re.findall(r'\*\*\* (?:Add|Update|Delete) File: ([^\n\\]+)',raw)
    else:
        key = 'cmd' if tool=='exec_command' else 'path'
        value = args.get(key,'')
        if not value:
            match = re.search(r'''\b'''+key+r'''\s*:\s*(["'`])([^\n]*?)\1''',raw)
            value = match[2] if match else ''
        if tool=='exec_command':
            if any(c in value for c in ['\n',';','&','|','>','<','$','`']):
                return []
            try:
                tokens=shlex.split(value)
            except ValueError:
                return []
            if not tokens or tokens[0] not in ('cat','head','tail','sed','rg','grep','less','more','wc'):
                return []
            candidates=tokens[1:] if tokens[0]=='cat' else tokens[-1:]
        else:
            candidates=[value]
    return [obj for item in dict.fromkeys(candidates) if (obj:=file_object(item,cwd))]


def command_objects(command,cwd):
    parts=intent.tokens(command)
    if not parts:
        return []
    executable=Path(parts[0]).name
    if executable in ('python','python3','node','bash','zsh','sh','deno'):
        if len(parts)<2 or parts[1] in ('-c','-e','-m','-lc'):
            return []
        parts=parts[:1]+[x for x in parts[1:] if not x.startswith('-')][:1]
    elif executable in ('rg','grep','sed'):
        if len(parts)<3:
            return []
        parts=parts[:1]+parts[-1:]
    elif executable not in ('cat','head','tail','less','more','wc','stat','file','ffmpeg','blender','pytest','cp','mv','touch'):
        return []
    return [obj for v in dict.fromkeys(parts[1:]) if not v.startswith('-') and (obj:=file_object(v,cwd))]


def build(sources, events, names, resources, ag_parents, sessions, codex_info, intents, script_details, usage=None):
    agents = {}
    rows = []
    aliases = {}
    projects = {}
    def register(uid, model, project, group, role=''):
        agents[uid] = [model,project,group,role]

    for uid,(parent,role,path) in names.items():
        aliases[parent,role] = uid
        projects[uid] = sources[parent]['project']
    for uid,steps in sessions.items():
        parent = ag_parents.get(uid) or uid
        project = sources.get('ag'+parent,{}).get('project','Antigravity')
        projects[uid] = project
        for step in steps:
            if step.get('session'):
                projects[step['session']] = project
    for uid,(parent,role,path) in names.items():
        register(uid,'Codex',projects[uid],parent,role if role!='root' else '')
    for gid,items in events.items():
        if gid not in names:
            continue
        for call,(t,actor,kind,target,tool) in items.items():
            uid = aliases.get((gid,actor),gid)
            dest = aliases.get((gid,target),'')
            purpose=intents.get((gid,call),'其他') if kind=='tool' else '协作'
            row=[t,uid,kind,dest,tool,resources.get((gid,call),[]),purpose]
            if (gid,call) in script_details:
                row.append(script_details[gid,call])
            if usage and (gid,call) in usage:
                if len(row)==7:row.append('')
                row.append(usage[gid,call])
            rows.append(row)

    def ag_id(uid,model):
        return uid+'/'+cross.family(model)
    def peer(uid,t):
        steps = sessions.get(uid,[])
        if not steps:
            return ''
        model = next((s['model'] for s in reversed(steps) if s['time']<=t),steps[0]['model'])
        return ag_id(uid,model)

    for uid,steps in sessions.items():
        parent = ag_parents.get(uid) or uid
        group = 'ag'+parent
        previous = None
        for s in steps:
            t,tool,model = s['time'],s['tool'],s['model']
            actor = ag_id(uid,model)
            register(actor,cross.family(model),projects[uid],group)
            if model!=previous:
                rows.append([t,actor,'switch' if previous else 'session','',model,[]])
                previous=model
            if not tool:
                continue
            dest=''
            kind='tool'
            if s.get('target'):
                sid=s.get('session')
                code=s.get('code')
                if sid:
                    if sid not in agents:
                        register(sid,s['target'],projects[uid],'x-'+uid)
                    rows.append([t,actor,'dispatch',sid,s.get('label',s['target']+' CLI'),[]])
                    if sid in codex_info:
                        created,worker=codex_info[sid]
                        if t-1000<=created<=(s.get('finish') or created):
                            rows.append([max(t,created),sid,'session','',worker or 'Codex',[]])
                    if s.get('finish') and (code is not None or s.get('returned')):
                        rows.append([s['finish'],sid,'reply',actor,'退出码 '+str(code) if code is not None else 'WorkBuddy MCP 返回',[]])
                    continue
                if s.get('failed'):
                    kind='failure'
                    tool=s['label']+' · '+s['failed']
                elif code:
                    kind='failure'
                    tool=s['target']+' CLI · 退出码 '+str(code)
            elif tool=='invoke_subagent':
                dest=next((peer(child,t) for child in s.get('children',[])
                           if ag_parents.get(child)==uid and sessions.get(child)),'')
                if dest:
                    kind='spawn'
            elif tool=='send_message':
                dest=peer(s.get('recipient'),t)
                if dest:
                    kind='reply' if ag_parents.get(uid)==s.get('recipient') else 'message'
            file=file_object(s.get('file'),'ag/'+parent)
            objects=[file] if file else command_objects(s.get('command',''),'ag/'+parent)
            purpose=s.get('purpose') or intent.classify(tool)
            row=[t,actor,kind,dest,tool,objects,purpose if kind=='tool' else '协作']
            if row[6]=='运行脚本':
                evidence=script_intent.identify(s.get('command',''))
                if evidence:
                    row[6:]=evidence
            rows.append(row)
    for row in rows:
        if len(row)==6:
            row.append('协作' if row[2] in ('dispatch','reply') else '其他')
        if row[6]=='版本管理' and not row[5]:
            project=agents[row[1]][1]
            row[5]=[dict(key='workspace:'+project,label=project,type='workspace')]
    rows.sort(key=lambda row:row[0])
    used={uid for r in rows for uid in (r[1],r[3]) if uid}
    return dict(agents={k:v for k,v in agents.items() if k in used},rows=rows)
