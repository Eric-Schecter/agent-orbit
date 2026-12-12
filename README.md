# Agent Orbit

Watch agent activity, inspect token use and replay past sessions. Serve `docs/` over HTTPS or localhost.

## Live and replay

Visitors can watch the last six hours without signing in. Choose **Last 7 days → Replay** for the rolling week. The public feed shows timestamps, agent families, purposes, pseudonymous collaboration links and objects, and token statistics. Anyone can copy public data while it is available.

Share the base URL for the public dashboard. It loads without Google sign-in, even in a browser that has an owner session.

Bookmark `?owner` for the owner dashboard and choose **Sign in with Google**. Firestore grants private access and **All time** only to the authorized account. Other accounts remain guests. **Cloud → Sign out** clears the private view.

The collector runs on the computer with the logs. It omits prompts, replies, raw commands, paths and filenames. The owner's feed includes pseudonymous project IDs, tool names and file types. The public feed uses separate aliases and omits those details. Firestore enforces the seven-day limit on reads, even while the collector is offline. Removing a local file does not erase private history.

### Set up your own feed

1. Create a Firebase project with Firestore in production mode. Enable Google and Anonymous sign-in, authorize the dashboard domain and replace `docs/firebase-config.json` with your public web app configuration.
2. With Node.js 24.4 or newer, run `node sync/cli.mjs preview --archives` to check counts locally. Run `node sync/cli.mjs enroll` to register this device.
3. Save the viewer's Google email in `~/.agent-orbit/<projectId>/viewer.txt`. Run `node sync/cli.mjs rules` and publish the generated rules from that private directory in Firestore. Keep device credentials and generated rules out of Git.
4. Use `node sync/cli.mjs watch --public` for both feeds or `node sync/cli.mjs once --public` for one pass. On macOS, `node sync/login-agent.mjs start --public` installs or updates a background copy that starts at login. Use `status` or `stop` to check or disable it.

Omit `--public` for private uploads only. Previously published copies remain readable until they expire. To revoke public access immediately, disable reads on both `orbitPublicV2` and the legacy `orbitPublicV1` in Firestore.

Guest data is grouped by UTC hour and compressed with gzip. The newest 64 events or fewer share a small live document. Longer ranges reuse loaded hours in the current tab. When upgrading, publish the rules first, update the collector, then deploy the dashboard. Old guest documents expire on their original schedule.

The collector checks live sessions every five seconds, publishes guest updates about every ten seconds and scans compressed history every 15 minutes. Initial sync, network outages and Firebase quotas can delay updates.

### Include a Windows PC over SSH

Use an existing trusted SSH alias with key-based access to the Windows account that runs the agents. Install Node.js 22.14 or newer on the PC. Copy `sync/windows-source.mjs`, `sync/reader.mjs`, `sync/pack.mjs`, `docs/adapters.js`, `docs/codex-worker.js` and `docs/vendor/` under `%USERPROFILE%\AppData\Local\AgentOrbit\app\`, keeping the directory structure.

On the enrolled Mac, run `node sync/login-agent.mjs start --public --windows YOUR_SSH_ALIAS`. The Mac starts the Windows reader over SSH and uploads both feeds. Windows keeps its masking key locally. No Firebase credential is copied. Both computers must be reachable for live Windows updates. After a disconnect, the collector reconciles history on reconnect. Run `node sync/login-agent.mjs start --public` to stop collecting new Windows activity.

## Local folders

Choose **Use local folders** or open `?local` in desktop Chrome or Edge. Drop a folder onto its source or choose **+ Add**. Orbit reads logs in the browser and stores handles and derived events in IndexedDB. Keep the tab open for updates. **Remove** clears the local cache for a folder.

| Agent | Log folders |
| --- | --- |
| Codex | `~/.codex/sessions`, `~/.codex/archived_sessions` |
| Claude Code | `~/.claude/projects` |
| Gemini CLI | `~/.gemini/tmp` |

Enable **Include compressed history** for older Codex logs in local mode. The browser uses [fzstd](docs/vendor/fzstd-LICENSE.txt) for Zstandard. Purposes are inferred and token counts depend on recorded usage.
