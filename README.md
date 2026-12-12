# Agent Orbit

Watch agent activity, inspect token use and replay past sessions. Serve `docs/` over HTTPS or localhost.

## Private feed

Sign in with the authorized Google account. **Live** starts with the last six hours. Recent views load up to 200 batches. Choose **All time** and **Replay** for full history. **Cloud → Sign out** clears the view.

The collector runs on the computer with the logs. It uploads timestamps, tool categories, supported tool names, token counts and pseudonymous session, project and object identifiers. It omits prompts, replies, commands, paths and original filenames. Deleting a local file leaves previously synced history in Firestore.

### Set up your own feed

1. Create a Firebase project with Firestore in production mode. Enable Google and Anonymous sign-in, authorize the dashboard domain and replace `docs/firebase-config.json` with your public web app configuration.
2. With Node.js 24.4 or newer, run `node sync/cli.mjs preview --archives` to check counts locally. Run `node sync/cli.mjs enroll` to register this device.
3. Save the viewer's Google email in `~/.agent-orbit/<projectId>/viewer.txt`. Run `node sync/cli.mjs rules` and publish the generated rules from that private directory in Firestore. Keep device credentials and generated rules out of Git.
4. Run `node sync/cli.mjs watch` for continuous sync or `node sync/cli.mjs once` for one pass. On macOS, `node sync/login-agent.mjs start` installs or updates a background copy that starts at login. Use `status` or `stop` to check or disable it.

Live scans run about every five seconds and compressed history scans every 15 minutes. Initial sync, network outages and Firebase quotas can delay updates.

## Local folders

Choose **Use local folders** or open `?local` in desktop Chrome or Edge. Drop a folder onto its source or choose **+ Add**. Orbit reads logs in the browser and stores handles and derived events in IndexedDB. Keep the tab open for updates. **Remove** clears the local cache for a folder.

| Agent | Log folders |
| --- | --- |
| Codex | `~/.codex/sessions`, `~/.codex/archived_sessions` |
| Claude Code | `~/.claude/projects` |
| Gemini CLI | `~/.gemini/tmp` |

Enable **Include compressed history** for older Codex logs in local mode. The browser uses [fzstd](docs/vendor/fzstd-LICENSE.txt) for Zstandard. Purposes are inferred and token counts depend on recorded usage.
