"""Stream only Orbit's derived, compressed event snapshots over an existing SSH session."""
import base64, subprocess, time
from pathlib import Path

ROOT=Path(__file__).parent
snapshot=None
heartbeat=0
version=0

def collector():
    # Feed the same read-only parsers to Python on the remote PC. No remote install.
    parts=['import sys, types, threading, time, base64']
    for name in ('intent','script_intent','cross','network','server'):
        src=(ROOT/(name+'.py')).read_text(encoding='utf8')
        if name=='server':src=src.split('class Handler(')[0]
        parts.extend([f"m=types.ModuleType('{name}')",f"m.__file__='{name}.py'",
                      f"sys.modules['{name}']=m",f"exec({src!r},m.__dict__)"])
    parts.append("""
threading.Thread(target=m.refresh,daemon=True).start()
sent=0
while True:
    with m.lock:
        body,rev=m.network_body,m.revision
    if body and rev!=sent:
        print(base64.b64encode(body).decode('ascii'),flush=True)
        sent=rev
    else:
        print('ok' if sent else 'loading',flush=True)
    time.sleep(2)
""")
    return ('\n'.join(parts)+'\n').encode('utf8')

def watch(host):
    global heartbeat,snapshot,version
    while True:
        try:
            with subprocess.Popen(['ssh','-T','-o','BatchMode=yes','-o','ConnectTimeout=7',
                     '-o','ServerAliveInterval=8','-o','ServerAliveCountMax=2',
                     '-o','StrictHostKeyChecking=yes',host,'py -3 -X utf8 -u -'],
                     stdin=subprocess.PIPE,stdout=subprocess.PIPE) as proc:
                proc.stdin.write(collector())
                proc.stdin.close()
                for line in proc.stdout:
                    line=line.strip()
                    if line==b'loading':continue
                    if line!=b'ok':
                        try:
                            data=base64.b64decode(line,validate=True)
                            if not data.startswith(b'\x1f\x8b'):continue
                        except ValueError:continue
                        version+=1
                        snapshot=(data,version)
                    heartbeat=time.monotonic()
        except OSError:pass
        heartbeat=0
        time.sleep(15)
