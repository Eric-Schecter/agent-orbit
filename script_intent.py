"""Static script evidence. Store only derived labels per session, never helper source."""
import re
from pathlib import Path

STORE = re.compile(r"""(?:^|[;\n])\s*store\(\s*['"](\w+)['"]\s*,""")
LOAD = re.compile(r"""\bload\(\s*['"](\w+)['"]\s*\)""")

def identify(s):
    # Order matters: a build or benchmark may also read files and take screenshots.
    if re.search(r'(?m)^\s*exec\s+.*(?:server\.py|http\.server)',s):
        return '启动应用','启动本地服务并打开界面'
    if 'intent.shell(' in s and 'intent.command_from(' in s:
        return '验证','测试命令分类和事件解析'
    if 'network.build(' in s and 'collect(' in s:
        return '验证','检查事件合并与会话关联'
    if 'urlopen(' in s and ('localhost' in s or '127.0.0.1' in s):
        return '验证','检查本机服务的接口响应'
    if re.search(r'(?i)\bselect\s+.{0,300}?\bfrom\b',s) and re.search(r'sqlite|conversation|threads|rollout',s):
        return '阅读','查询会话索引与调用记录'
    if 'base64 -D' in s and '.png' in s:
        return '媒体生成','轮询图片任务并解码保存精灵帧'
    if 'ffmpeg' in s and 'rawvideo' in s and 'check_output' in s:
        if 'groupby' in s:
            return '图像分析','统计各帧不透明像素的连续区间'
        if 'aa^bb' in s:
            return '图像分析','对比参考帧和工作帧的轮廓差异'
        if 'zip(a,b)' in s:
            return '图像分析','计算画面与基准帧的像素差异'
        if 'rgba' in s:
            return '图像分析','解码精灵帧并检查像素颜色与透明度'
        return '图像分析','解码视频帧并统计像素亮度'
    if 'ffmpeg' in s and 'tile=' in s and 'flags=neighbor' in s:
        return '媒体生成','拼接精灵帧并用最近邻缩放预览图'
    if 'ffmpeg' in s and ('--frames=' in s or 'record_' in s or 'tile=' in s):
        return '媒体生成','录制或抽取特效画面，制作对照图'
    if 'ffmpeg' in s and 'scale=' in s and '.png' in s:
        return '媒体生成','处理并缩放精灵预览图'
    if 'curl ' in s and ('https://' in s or 'http://' in s):
        if 're.search(' in s and 'tree' in s:
            return '搜索','检索远程源码树中的相关实现'
        return '网络请求','获取远程文件'
    if 'ElementTree' in s and '.parse(' in s:
        return '阅读','解析 XML 工程和节点属性'
    if 'profile.py' in s and 'run.sh' in s and 'LIVE=1' in s:
        return '性能测试','编译插桩版本，对比基准与实时运行'
    if re.search(r'\bsh\s+[^\n;]*?/(?:build|embed|rebuild)\.sh[\x22\x27 ]+>',s):
        return '构建','生成测试代码并编译渲染变体'
    if 'cmake --build' in s or ('SDKROOT=' in s and 'make' in s):
        return '构建','编译渲染器、着色器或测试目标'
    if 'run.sh' in s:
        if 'LEAF=' in s and 'for size in' in s:
            return '性能测试','改变叶节点参数，多轮运行渲染基准'
        if 'report.py' in s:
            return '性能测试','运行渲染对照组并汇总帧耗时'
        if 'stats.py' in s:
            return '性能测试','多轮运行并统计 GPU 和帧耗时'
        if './measure' in s or './steady' in s:
            return '验证','采集渲染结果并测量画面差异'
        if 'CAPTURE=' in s and '.bgra' in s:
            return '验证','抓取渲染帧用于画面对照'
        if 'TRIALS=' in s or '.metallib' in s or re.search(r'run\.sh["\x27 ]+bench\b',s):
            return '性能测试','对比不同渲染或 Metal 着色器变体'
    if 'compare.sh' in s:
        return '验证','检查代码差异并运行对照测试'
    if ('stats.py' in s and 'validation' in s) or ('statistics' in s and '.log' in s):
        return '性能测试','从运行日志汇总性能指标'
    if 'git status' in s and ('head ' in s or 'sed ' in s):
        return '阅读','检查工作区、源码和已有测试产物'
    if 'tools.view_image(' in s:
        return '阅读','查看本地图片或界面截图'
    if re.search(r'(?m)^\s*exec\s+.*--panel\b',s):
        return '启动应用','启动交互式参数面板'
    return None


def script_file(command,cwd):
    """Read a bounded regular script under the recorded workspace only."""
    if not cwd or Path(cwd)==Path('/'):
        return None
    match=re.match(r"""^\s*(?:(?:python3?|node|bash|sh|zsh)\s+)?(?:'([^']+)'|"([^"]+)"|([^\s"';&]+))""",command)
    if not match:
        return None
    name=next(x for x in match.groups() if x)
    if not name.endswith(('.command','.py','.sh','.mjs','.js')):
        return None
    try:
        root=Path(cwd).resolve()
        path=(root/name).resolve()
        if not path.is_relative_to(root) or not path.is_file() or path.stat().st_size>131072:
            return None
        if any(part.startswith('.') for part in path.relative_to(root).parts):
            return None
        with path.open('rb') as f:
            body=f.read(131072).decode('utf8',errors='replace')
        return identify(body)
    except (OSError,ValueError,RuntimeError):
        return None


def refine(helpers,raw,command,cwd,purpose):
    definitions=list(STORE.finditer(raw)) if 'store(' in raw else []
    for i,m in enumerate(definitions):
        end=definitions[i+1].start() if i+1<len(definitions) else len(raw)
        body=raw[m.end():end]
        body=re.split(r'\)\s*;?\s*(?:await |text\(await )',body,maxsplit=1)[0]
        evidence=identify(body)
        if not evidence:
            evidence=next((helpers[k] for k in LOAD.findall(body) if helpers.get(k)),None)
        helpers[m[1]]=evidence
    if purpose!='运行脚本':
        return None
    evidence=identify(command) or identify(raw)
    if evidence:
        return evidence
    for key in LOAD.findall(raw):
        if helpers.get(key):
            return helpers[key]
    return script_file(command,cwd)
