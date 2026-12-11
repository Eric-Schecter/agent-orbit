import intent
"""Read Antigravity's local protobuf steps. Only export typed event metadata."""
import json
import re
import shlex
from pathlib import Path

BASE = Path.home()/'.gemini/antigravity/conversations'
UUID = rb'[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}'
CACHE = {}


def varint(buf, pos):
    value = 0
    for shift in range(0, 70, 7):
        byte = buf[pos]
        pos += 1
        value |= (byte & 127) << shift
        if byte < 128:
            return value, pos
    raise ValueError('invalid varint')


def fields(buf):
    """Extract scalar fields used below, skipping unknown fixed-width fields."""
    pos = 0
    result = {}
    while pos < len(buf):
        key, pos = varint(buf, pos)
        field, wire = divmod(key, 8)
        if not field:
            raise ValueError('invalid field')
        if wire == 0:
            value, pos = varint(buf, pos)
        elif wire in (1, 2, 5):
            if wire == 2:
                size, pos = varint(buf, pos)
            else:
                size = 8 if wire == 1 else 4
            value = buf[pos:pos+size]
            pos += size
            if pos > len(buf):
                raise ValueError('truncated field')
        else:
            raise ValueError('unsupported wire type')
        result[field] = value
    return result


def millis(buf):
    value = fields(buf)
    return value[1]*1000 + value.get(2, 0)//1000000


def cli(command):
    try:
        tokens = shlex.split(command)
    except ValueError:
        return
    if len(tokens) < 2 or any(flag in tokens for flag in ('--help','-h','--version')):
        return
    name = Path(tokens[0]).name
    if name in ('opencode','opencode-cli') and tokens[1]=='run' and any(not x.startswith('-') for x in tokens[2:]):
        return 'OpenCode'
    if name=='codebuddy' and any(x in ('-p','--print') for x in tokens[1:-1]):
        return 'CodeBuddy'
    if name=='dsh' and tokens[1]=='headless' and '--dump-config' not in tokens and len(tokens)>2 and not tokens[2].startswith('-'):
        return 'DeepSeek Harness'
    if name == 'codex' and tokens[1] == 'exec':
        return 'Codex'
    if name == 'claude' and ('-p' in tokens or '--print' in tokens):
        return 'Claude'


def read_steps(path, query):
    signature = tuple(p.stat().st_mtime_ns if p.exists() else 0
                      for p in (path, Path(str(path)+'-wal')))
    if path in CACHE and CACHE[path][0] == signature:
        return CACHE[path][1]
    models = {}
    for blob, in query(path, 'select data from gen_metadata order by idx'):
        generation = fields(blob)
        info = fields(generation.get(1,b''))
        model = info.get(19,b'').decode(errors='ignore')
        if not re.fullmatch(r'(?:gemini|claude)-[a-z0-9.-]+', model):
            continue
        packed = generation.get(2,b'')
        pos = 0
        while pos < len(packed):
            index, pos = varint(packed,pos)
            models[index] = model
    steps = []
    for i,kind,meta,payload in query(path, '''select idx,step_type,metadata,
            case when step_type=132 and (instr(metadata,'run_command') or
            instr(metadata,'invoke_subagent') or instr(metadata,'call_mcp_tool')) then step_payload end
            from steps where step_type in (15,132) order by idx'''):
        if i not in models or not meta:
            continue
        m = fields(meta)
        if 1 not in m:
            continue
        call = fields(m.get(4,b''))
        tool = call.get(2,b'').decode(errors='ignore')
        entry = dict(idx=i, time=millis(m[1]), model=models[i], tool=tool)
        if tool in ('read_file','write_file','edit_file'):
            try:
                file_args=json.loads(call.get(3,b'{}'))
                entry['file']=file_args.get('Path') or file_args.get('TargetFile')
            except ValueError:
                pass
        if tool=='call_mcp_tool':
            try:
                args=json.loads(call.get(3,b'{}'))
            except ValueError:
                args={}
            if args.get('ServerName')=='workbuddy' and args.get('ToolName')=='workbuddy_run_task':
                record=fields(payload or b'')
                output=fields(record.get(140,b'')).get(2,b'')
                response=fields(output).get(1,b'')
                prompt=(args.get('Arguments') or {}).get('prompt','')
                entry.update(target='CodeBuddy',session='',code=None,
                             label='CodeBuddy · WorkBuddy MCP',finish=millis(m[8]) if 8 in m else None,
                             failed='需要登录' if b'/login' in output else '工具报错' if 133 in record else '',
                             returned=bool(response),probe=bool(re.fullmatch(r'只回复\s+\w+_OK',prompt.strip())))
        if tool in ('run_command','invoke_subagent','send_message'):
            try:
                args = json.loads(call.get(3,b'{}'))
            except ValueError:
                continue
            if tool == 'send_message':
                entry['recipient'] = args.get('Recipient')
            else:
                if tool=='run_command':
                    command=args.get('CommandLine','')
                    entry['purpose']=intent.shell(command)
                    entry['command']=command
                target = cli(args.get('CommandLine','')) if tool == 'run_command' else None
                if target or tool == 'invoke_subagent':
                    record = fields(payload or b'')
                    response = fields(fields(record.get(140,b'')).get(2,b'')).get(1,b'')
                    if tool == 'invoke_subagent':
                        entry['children'] = [x.decode() for x in re.findall(UUID,response)]
                    else:
                        session = re.search(rb'(?im)^session id: ('+UUID+rb')',response)
                        if target == 'Claude':
                            session = re.search(rb'"session_id"\s*:\s*"('+UUID+rb')"',response)
                        exit_code = re.search(rb'Command exited with code (\d+)\.',response)
                        entry.update(target=target,session=session[1].decode() if session else '',
                                     code=int(exit_code[1]) if exit_code else None,
                                     finish=millis(m[8]) if 8 in m else None)
        if entry.get('target') in ('OpenCode','CodeBuddy','DeepSeek Harness'):
            if tool=='run_command':
                entry.update(label=entry['target']+' CLI',probe=bool(re.search(r'只回复\s+\w+_OK',command)))
            if entry['probe']:
                entry['label']+=' · 连通性测试'
            if not entry.get('failed') and entry['code'] in (0,None):
                # Invocation identity only. No native session ID is implied.
                entry['session']=f"{i:04d}-call-{path.stem}"
        steps.append(entry)
    CACHE[path] = (signature,steps)
    return steps


def family(model):
    return model.split('-')[0].title()


def collect(query):
    sessions = {p.stem:read_steps(p,query) for p in BASE.glob('*.db')}
    codex = {uid:(created*1000,model) for uid,created,model in query(
        Path.home()/'.codex/state_5.sqlite',
        "select id,created_at,model from threads where source='exec'")}
    return sessions, codex
