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

Local and owner views show recognized model versions per event. **Auto** means the log records automatic selection without an exact model. Older events may only have the agent name. Hover over a node to see the breakdown up to the playhead.

To share model labels with visitors, use `--public --public-models` on each collector. Plain `--public` keeps models private. Upgrades read new and changed sessions without rewriting unchanged history.

Omit `--public` for private uploads only. Previously published copies remain readable until they expire. To revoke public access immediately, disable reads on both `orbitPublicV2` and the legacy `orbitPublicV1` in Firestore.

Guest data is grouped by UTC hour and compressed with gzip. The newest 64 events or fewer share a small live document. Longer ranges reuse loaded hours in the current tab. Deploy a dashboard that recognizes all agent families before updating collectors. Older dashboards may skip a whole page if it contains an unknown family. Old guest documents expire on their original schedule.

The collector checks live sessions every five seconds, publishes guest updates about every ten seconds and scans compressed history every 15 minutes. Initial sync, network outages and Firebase quotas can delay updates.

### Multiple devices

Enroll each computer separately and authorize each collector in the same project's writer list. Keep existing writers when adding a device. Each installation has its own stable pseudonym, independent of its operating system. Copying enrollment credentials would merge identities.

New private batches carry a device ID and a platform label. For visitors, use `--public --public-devices` on each updated collector. Enabling it refreshes the current public week and lets visitors group activity from the same device over time. Public and private IDs differ. Labels such as **Mac 1234** and **Win ABCD** include a short code. Computer names and OS versions stay private. **Device** is the fallback when the platform is unknown.

Choose a code under **All devices** to filter the graph and event feed. Run `node sync/cli.mjs device-id` on an enrolled computer to match the public code by its prefix. A legacy relay has its own code.

**Unassigned** groups sessions with missing or conflicting device IDs. To label older public events, update the original collector and restart it with `--public --public-devices`, keeping its identity and cache. Reload the dashboard after the collector refreshes the week. Older private batches stay unchanged until their data changes.

### Additional automatic sources

The background collector also reads OpenCode (`~/.local/share/opencode/opencode.db` or the XDG data directory), CodeBuddy (`~/.codebuddy/projects` and `~/.codebuddy/sessions`) and DeepSeek Harness (`~/.dsh/sessions` or the configured `DSH_HOME/sessions`). These sources use the collector, outside the browser folder picker.

Each tool call is an event. Calls in one response share a single usage group. A billed response without a tool call appears as one reply. A session with no calls or reported usage can show a start without token counts. The reader ignores copied Harness history and uses OpenCode message usage without adding session totals.

### Include a Windows PC over SSH

Use an existing trusted SSH alias with key-based access to the Windows account that runs the agents. Install Node.js 22.14 or newer on the PC. Copy the entire `sync/` directory plus `docs/adapters.js`, `docs/codex-worker.js`, `docs/model-ids.mjs` and `docs/vendor/` under `%USERPROFILE%\AppData\Local\AgentOrbit\app\`, keeping the directory structure.

On the enrolled Mac, run `node sync/login-agent.mjs start --public --windows YOUR_SSH_ALIAS`. The Mac starts the Windows reader over SSH and uploads both feeds. Windows keeps its masking key locally. No Firebase credential is copied. Both computers must be reachable for live Windows updates. After a disconnect, the collector reconciles history on reconnect. Run `node sync/login-agent.mjs start --public` to stop collecting new Windows activity.

## Local folders

Choose **Use local folders** or open `?local` in desktop Chrome or Edge. Drop a folder onto its source or choose **+ Add**. Orbit reads logs in the browser and stores handles and derived events in IndexedDB. Keep the tab open for updates. **Remove** clears the local cache for a folder.

| Agent | Log folders |
| --- | --- |
| Codex | `~/.codex/sessions`, `~/.codex/archived_sessions` |
| Claude Code | `~/.claude/projects` |
| Gemini CLI | `~/.gemini/tmp` |

Enable **Include compressed history** for older Codex logs in local mode. The browser uses [fzstd](docs/vendor/fzstd-LICENSE.txt) for Zstandard. Purposes are inferred and token counts depend on recorded usage.
