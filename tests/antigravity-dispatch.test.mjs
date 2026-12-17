import assert from 'node:assert/strict'
import {dispatchTarget} from '../sync/antigravity-dispatch.mjs'

const bytes=a=>Buffer.from(JSON.stringify(a))
const cli=CommandLine=>dispatchTarget('run_command',bytes({CommandLine}))
for(const [command,family] of [
 ['"/Applications/OpenCode.app/Contents/Resources/opencode-cli" run --auto --archived "check code"','OpenCode'],
 ['cd "/test dir" && opencode run -m provider/model --auto --archived "read files"','OpenCode'],
 ['opencode run --model="test model" --format json "verify"','OpenCode'],
 ['cd a\\ folder && opencode run "a task with --help in it"','OpenCode'],
 ['dsh headless "task with \\"quoted\\" text"','DeepSeek Harness'],
 ['"/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh" headless "check code" | head -1','DeepSeek Harness'],
 ['"/Applications/WorkBuddy AI.app/Contents/Resources/app.asar.unpacked/cli/bin/codebuddy" -p "task" --model example','CodeBuddy'],
 ['& "C:\\Program Files\\CodeBuddy.cmd" --print="check code"','CodeBuddy'],
 ['cd /d "D:\\Test Dir" && "C:\\OpenCode.exe" run task','OpenCode'],
 ['codex exec --skip-git-repo-check --sandbox workspace-write -C "/test dir" "try opencode run"','Codex'],
 ["'/test dir/codex' exec -m example -c setting=value --skip-git-repo-check 'verify'","Codex"],
 ['claude --model example -p "task"','Claude'],['gemini --prompt="task"','Gemini']
])assert.equal(cli(command),family)

for(const command of [
 'echo opencode run task','ls /apps/opencode','which codebuddy','git status && codex exec task',
 'node -e "codebuddy -p task"','cd app && echo opencode run task','cd foo && cat helper | opencode run task',
 'opencode-cli models','opencode run --help','opencode run --auto --archived','opencode run --model example',
 'codex exec --skip-git-repo-check --help','codex exec --sandbox read-only','codex exec --version',
 'codex exec && echo hello','codex exec ""','dsh headless -h','dsh headless | head',
 'dsh headless --dump-config','dsh headless "--dump-config"','dsh headless "   "','dsh headless task --help',
 'opencode run --auto=1','opencode run --model "" task','opencode run --model "   " task',
 'opencode run --model=','codebuddy --print=','claude -p "   " --model example',
 "codex exec '   '","codex exec 'unterminated",'codex exec "unclosed','codex exec \\',
 'codex exec # comment','codex exec $(echo test)','opencode run --auto \nnext',
 'cd "   " && opencode run task','cd '+'\\ '.repeat(10000)+'" && codex exec task',
 'opencode run "'+'\\ '.repeat(10000),
 'codebuddy --help','codebuddy --print','codebuddy -p --version','claude login','gemini --model model',
 'unknown-codex exec task',null,{},['opencode run task']
])assert.equal(cli(command),'')

const mcp={ServerName:'workbuddy',ToolName:'workbuddy_run_task',Arguments:{task:'opencode run'}}
assert.equal(dispatchTarget('call_mcp_tool',bytes(mcp)),'CodeBuddy')
assert.equal(dispatchTarget('call_mcp_tool',bytes({...mcp,ToolName:'workbuddy_check'})),'')
assert.equal(dispatchTarget('call_mcp_tool',bytes({...mcp,ServerName:'other'})),'')
assert.equal(dispatchTarget('read_file',bytes({...mcp,CommandLine:'opencode run task'})),'')
for(const invalid of [undefined,'',Buffer.from('{'),bytes(null),Uint8Array.of(255)]){
 assert.equal(dispatchTarget('run_command',invalid),'')
 assert.equal(dispatchTarget('call_mcp_tool',invalid),'')
}
