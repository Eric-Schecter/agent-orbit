// Install a private snapshot, so an edit on the checkout cannot change an active agent.
import {execFileSync} from 'node:child_process'
import {copyFile,mkdir,readFile,realpath,stat,writeFile} from 'node:fs/promises'
import {homedir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import {checkConfig} from './firestore.mjs'
import {windowsHost} from './windows.mjs'

if(process.platform!=='darwin')throw Error('Use node sync/cli.mjs watch on non-macOS hosts')
process.umask(0o077)
const project=JSON.parse(await readFile(new URL('../docs/firebase-config.json',import.meta.url),'utf8'))
checkConfig(project)
const dir=join(homedir(),'.agent-orbit',project.projectId)
const app=join(dir,'app'),label='local.agent-orbit.'+project.projectId
const launchers=join(homedir(),'Library','LaunchAgents')
const plist=join(launchers,label+'.plist')
const domain='gui/'+process.getuid()
function launch(...args){return execFileSync('/bin/launchctl',args,{stdio:'pipe',encoding:'utf8'})}
const task=process.argv[2]
const host=windowsHost(process.argv)
if(!['start','stop','status'].includes(task))throw Error('Use start, stop or status')
let active
try{active=launch('print',domain+'/'+label)}catch{}
if(task==='status'){
 console.log(active?.match(/\bstate = (.+)/)?.[1]||'not loaded')
}else{
 if(active)launch('bootout',domain+'/'+label)
 if(task==='stop'){
  // Disable automatic loading at next login as well as the running job.
  launch('disable',domain+'/'+label)
 }else{
  await stat(join(dir,'device.json'))
  await mkdir(launchers,{recursive:true})
  for(const sub of ['sync','docs/vendor'])await mkdir(join(app,sub),{mode:0o700,recursive:true})
  for(const file of ['sync/cli.mjs','sync/reader.mjs','sync/portable-zstd.mjs','sync/extra-turns.mjs','sync/extra-sources.mjs','sync/opencode.mjs','sync/codebuddy.mjs','sync/harness.mjs','sync/antigravity.mjs','sync/antigravity-dispatch.mjs','sync/pack.mjs','sync/public-pack.mjs','sync/public-pages.mjs','sync/public-sync.mjs','sync/firestore.mjs','sync/windows.mjs','sync/device-id.mjs','sync/private-index.mjs','docs/codex-worker.js','docs/model-ids.mjs','docs/return-times.mjs','docs/adapters.js','docs/firebase-config.json','docs/vendor/fzstd-0.1.1.js','docs/vendor/fzstd-LICENSE.txt'])
   await copyFile(new URL('../'+file,import.meta.url),join(app,file))
  const escape=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
  // Keep working across Homebrew upgrades, without switching Node installations.
  let node=process.execPath
  for(const link of ['/opt/homebrew/bin/node','/usr/local/bin/node']){
   if(await realpath(link).catch(()=>null)===node){node=link;break}
  }
  const args=[node,join(app,'sync/cli.mjs'),'watch']
  if(process.argv.includes('--public'))args.push('--public')
  if(process.argv.includes('--public-models'))args.push('--public-models')
  if(host)args.push('--windows',host)
  const xml=`<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
 <key>Label</key><string>${label}</string>
 <key>ProgramArguments</key><array>${args.map(v=>'<string>'+escape(v)+'</string>').join('')}</array>
 <key>ProcessType</key><string>Background</string>
 <key>RunAtLoad</key><true/><key>KeepAlive</key><true/>
 <key>ThrottleInterval</key><integer>30</integer>
 <key>StandardErrorPath</key><string>${escape(join(dir,'error.log'))}</string>
 <key>StandardOutPath</key><string>${escape(join(dir,'sync.log'))}</string>
</dict></plist>`
  await writeFile(plist,xml,{mode:0o600})
  execFileSync('/usr/bin/plutil',['-lint',plist])
  launch('enable',domain+'/'+label)
  // launchd can return from bootout before releasing the previous job label.
  for(let attempt=0;;attempt++){
   try{launch('bootstrap',domain,plist);break}
   catch(error){
    if(!active||error.status!==5||attempt===5)throw error
    await wait(250*(attempt+1))
   }
  }
  console.log('Collector registered for this macOS user.')
 }
}
