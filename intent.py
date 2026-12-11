"""Conservative local intent rules. Never run commands from logs."""
import json
import re
import shlex
from pathlib import Path

RULES = {
    '运行跟踪': 'write_stdin wait sleep wait_for_process get_status check_status',
    '进度同步': 'update_running_summary update_focus update_steps',
    '阅读': 'cat head tail less more sed wc stat file read_file view_image open_file list_dir get_file_contents read_resource',
    '搜索': 'rg grep find fd locate which search_web web_search web__run search_query list_files ls glob',
    '创作': 'apply_patch write_file edit_file replace_file_content mkdir cp mv touch rm install_patch',
    '构建': 'cmake make ninja xcodebuild meson gradle gradlew msbuild pip pip3 brew',
    '验证': 'pytest playwright jest vitest ctest test run_tests screenshot capture_screenshot',
    '调试': 'lldb gdb perf instruments sample leaks lsof ps top benchmark profile',
    '媒体生成': 'ffmpeg blender imagemagick magick convert generate_image image_gen__imagegen generate_video generate_audio',
    '协作': 'spawn_agent send_message followup_task wait_agent interrupt_agent invoke_subagent list_agents',
    '版本管理': 'git gh svn p4 hg',
}
LOOKUP = {name:category for category,names in RULES.items() for name in names.split()}
DIRECT = re.compile(r"""^\s*(?://[^\n]*\n\s*)?(?:(?:let|const|var)\s+\w+\s*=\s*)?(?:text\(|image\()?\s*\(*\s*(?:await\s+)?tools\.exec_command\s*\(\s*\{\s*["']?cmd["']?\s*:\s*(["'`])((?:\\.|(?!\1).)*?)\1""",re.S)


def command_from(payload):
    try:
        args=json.loads(payload.get('arguments','{}'))
    except ValueError:
        return ''
    if isinstance(args,dict) and isinstance(args.get('cmd'),str):
        return args['cmd']
    match=DIRECT.match(payload.get('input',''))
    return match[2] if match else ''


def tokens(command):
    try:
        parts=shlex.split(command.splitlines()[0]) if command else []
    except ValueError:
        return []
    while parts and (parts[0] in ('env','sudo','command') or re.match(r'^\w+=',parts[0])):
        parts.pop(0)
    return parts


def basic_shell(command):
    command=re.sub(r'^(?:(?:set -[a-zA-Z]+|cd [^;&\n]+)\s*(?:&&|;|\n)\s*)+', '',command.strip())
    parts=tokens(command)
    if not parts:
        return '其他'
    exe=Path(parts[0]).name.lower()
    args=parts[1:]
    if exe in ('npm','pnpm','yarn','npx','cargo','go','dotnet','bun','uv','swift'):
        if any(a in ('test','check','lint','playwright','vitest','pytest','run-tests','dev','start') for a in args[:4]):
            return '验证'
        if any(a in ('build','install','ci','add','compile','pack','publish','sync') for a in args[:4]):
            return '构建'
    if exe in ('codex','claude','gemini') and any(a in ('exec','-p','--print') for a in args):
        return '协作'
    if exe in ('python','python3','node','bash','zsh','sh','ruby','deno'):
        if '<<' in command or args[:1] in (['-e'],['-c']):
            if re.search(r'\.(write_text|write_bytes|save|writeFileSync)\(|open\([^\n]*,[ ]*["\x27][wa]',command):
                return '创作'
            if re.search(r'\b(assert |pytest|captureScreenshot|unittest)',command):
                return '验证'
            if re.search(r'\b(rglob|glob|findall|search)\(',command):
                return '搜索'
            if re.search(r'\.(read_text|read_bytes|readFileSync)\(|\bopen\(',command):
                return '阅读'
        if not args or args[0] in ('-c','-e','-','-lc') or '<<' in args[0]:
            return '其他'
        if args[0]=='--check':
            return '验证'
        script=next((Path(arg).stem.lower() for arg in args if not arg.startswith('-')),'')
        for category,pattern in [('调试','benchmark|profile|debug|trace'),('验证','test|check|verify|validate|pytest|unittest|lint|smoke'),('媒体生成','render_video|generate_image|tts|ffmpeg'),('构建','build|compile|package|bundle|pip')]:
            if re.search(r'(^|[-_.])('+pattern+r')($|[-_.])',script):
                return category
    if exe=='sed' and any(a.startswith('-i') for a in args):
        return '创作'
    if exe in ('cat','echo','printf','tee') and re.search(r'\s>>?\s*[^&\s]',command):
        return '创作'
    if exe in ('ffprobe','identify','file','du','df','pwd','whoami'):return '阅读'
    if exe in ('kill','pkill','pgrep','watch','sleep','wait','while'):return '运行跟踪'
    if exe in ('chrome','google chrome','chromium','playwright','xctest'):return '验证'
    if exe in ('curl','wget') and ('localhost' in command or '127.0.0.1' in command):
        return '验证'
    if exe in ('node','python','python3','bash','sh','zsh') and args and not args[0].startswith('-'):
        return '运行脚本'
    return LOOKUP.get(exe,'其他')


def shell(command):
    purpose=basic_shell(command)
    if purpose!='其他':
        return purpose
    parts=tokens(command)
    exe=Path(parts[0]).name.lower() if parts else ''
    if re.match(r'^\s*sed\s+-i',command):
        return '创作'
    if re.match(r'^\s*select\s+.+\s+from\s+',command,re.I):
        return '阅读'
    if re.search(r'(?:^|&&|;|\n)\s*curl\s+.*?https?://',command):
        return '网络请求'
    if re.search(r'(?:^|\s)validate_\w+',command):
        return '验证'
    if exe=='sqlite3' and re.search(r'(?i)\b(select|pragma|explain)\b|[-]readonly|\.schema|\.tables',command):
        return '阅读'
    if exe in ('diff','cmp','godot','godot4') or re.search(r'(?i)\b(ctest|pytest|unittest|compare\.sh|captureScreenshot)\b',command):
        return '验证'
    if exe in ('curl','wget') and re.search(r'https?://',command):
        return '网络请求'
    if re.search(r'(?m)(?:^|[\s/])(profile\.py|stats\.py|lldb|perf|xctrace)\b',command):
        return '调试'
    if re.search(r'(?m)(?:^|[\s/])(cmake --build|make -|ninja |build\.sh|link(?:-release)?\.py)\b',command):
        return '构建'
    if re.search(r'\bvalidation/|\bvalidation\b.*run\.sh|\bcmp\s|\btest -[fsed]\b',command,re.S):
        return '验证'
    if re.search(r'\bPIL\b|\bImage\.open\(',command):
        if re.search(r'\b(numpy|ImageChops|difference|histogram|getbbox|assert)\b',command):
            return '图像分析'
        if '.save(' in command:
            return '媒体生成'
        return '阅读'
    if re.search(r'(?m)^\s*(?:from|import)\s+(?:sqlite3|server)\b',command) and 'select ' in command.lower():
        return '阅读'
    if re.search(r'(?m)^(?:python3?|node)\s.+(?:127\.0\.0\.1|localhost|http\.server)',command):
        return '验证'
    if exe in ('sh','bash','zsh','python','python3','node','uv') or re.search(r'\.(?:sh|command)(?:[\s"\x27]|$)',command):
        return '运行脚本'
    return '其他'


def classify(tool,command=''):
    if tool in ('exec_command','run_command'):
        return shell(command)
    name=tool.lower().split('__')[-1]
    if tool in LOOKUP or name in LOOKUP:
        return LOOKUP.get(tool) or LOOKUP[name]
    if name in ('get_image','get_balance'):return '阅读'
    if name.startswith(('search_','find_')):return '搜索'
    if name.startswith(('read_','view_','get_file')):return '阅读'
    if name.startswith(('write_file','edit_','create_file','update_file')):return '创作'
    if name.startswith(('generate_image','generate_video','generate_audio','imagegen','text_to_3d')):return '媒体生成'
    if name.startswith(('git_','pull_request','create_branch')):return '版本管理'
    return '其他'

# Recover literal arguments from recorded helper invocations without evaluating JS.
HELPER = re.compile(r"""^\s*(?:await\s+)?eval\(load\(["']\w+["']\)\)\(\s*\[?\s*(?:load\(["']\w+["']\)\s*\+\s*)?([\x22\x27`])((?:\\.|(?!\1).)*?)\1""",re.S)


def analyze(tool,payload):
    raw=payload.get('input','')
    command=command_from(payload) if tool=='exec_command' else ''
    if tool in ('exec','exec_command') and not command:
        if re.match(r'\s*text\(ALL_TOOLS\.(filter|find)',raw):
            return '搜索',''
        match=HELPER.match(raw)
        if match:
            command=match[2]
    if tool in ('exec','exec_command') and not command:
        # Inspect literal shell fragments only. Never resolve load() or execute helpers.
        fragment=re.search(r"""cmd\s*:\s*load\([^)]+\)\s*\+\s*`([^`]+)`""",raw)
        if fragment:
            command=fragment[1]
        elif 'Promise.allSettled' in raw:
            batch=re.findall(r"""(?:cmd\s*:\s*|[\[,]\s*)(["'`])((?:\\.|(?!\1).)*?)\1""",raw,re.S)
            labels={shell(item) for _,item in batch}-{'其他'}
            if len(labels)==1:
                return labels.pop(),''
            if labels:
                return '批量操作',''
        elif re.match(r'^\s*text\((?:JSON\.stringify\()?load\(',raw):
            return '阅读',''
    if command:
        purpose=shell(command)
        if purpose!='其他':
            return purpose,command
    if tool in ('exec','exec_command'):
        if re.match(r'^\s*store\(',raw) and 'await ' in raw:
            # Stored snippets are data. Only classify a literal passed at the call site.
            literal=re.search(r'''await\s+eval\(load\([^)]+\)\)\(\s*\[?\s*(["'`])((?:\\.|(?!\1).)*?)\1''',raw,re.S)
            if literal and shell(literal[2])!='其他':
                return shell(literal[2]),literal[2]
        if re.search(r'(?:await\s+|cmd\s*:\s*)eval\(load\(',raw):
            return '运行脚本',''
    if tool=='js':
        try:
            code=json.loads(payload.get('arguments','{}')).get('code','')
        except ValueError:
            code=''
        if re.search(r'\b(?:cua|tab|browser)\.',code):
            return '浏览器操作',''
    return classify(tool),command
