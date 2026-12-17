# Setup and data access

## Live and replay

Visitors can watch the last six hours without signing in. Choose **Last 7 days → Replay** for the rolling week. The public feed shows timestamps, agent families, purposes, pseudonymous collaboration links and objects, and token statistics. Anyone can copy public data while it is available.

Share the base URL for the public dashboard. It loads without Google sign-in, even in a browser that has an owner session.

Bookmark `?owner` for the owner dashboard and choose **Sign in with Google**. Firestore grants private access and **All time** only to the authorized account. Other accounts remain guests. **Sign out** clears the private view.

The collector runs on the computer with the logs. It omits prompts, replies, raw commands, paths and filenames. The owner's feed includes pseudonymous project IDs, tool names and file types. The public feed uses separate aliases and omits those details. Firestore enforces the seven-day limit on reads, even while the collector is offline. Removing a local file does not erase private history.

### Set up your own feed

1. Create a Firebase project with Firestore in production mode. Enable Google and Anonymous sign-in, authorize the dashboard domain and replace `docs/firebase-config.json` with your public web app configuration.
2. With Node.js 24.4 or newer, run `node sync/cli.mjs preview --archives` to check counts locally. Run `node sync/cli.mjs enroll` to register this device.
3. Save the viewer's Google email in `~/.agent-orbit/<projectId>/viewer.txt`. Run `node sync/cli.mjs rules` and publish the generated rules from that private directory in Firestore. Keep device credentials and generated rules out of Git.
4. Use `node sync/cli.mjs watch --public` for both feeds or `node sync/cli.mjs once --public` for one pass. On macOS, `node sync/login-agent.mjs start --public` installs or updates a background copy that starts at login. Use `status` or `stop` to check or disable it.

Open **Models** to compare token usage through the playhead. The report groups shared calls by request. Unreported models are never inferred from a previous event. **Last known** appears on a node when its newest event lacks a specific label.

Local and owner views show recognized model versions per event. **Auto** means the log records automatic selection without an exact model. Older events may only have the agent name. Hover over a node to see the breakdown up to the playhead.

To share model labels with visitors, use `--public --public-models` on each collector. Plain `--public` keeps models private. Upgrades read new and changed sessions without rewriting unchanged history.

Omit `--public` for private uploads only. Previously published copies remain readable until they expire. To revoke public access immediately, disable reads on both `orbitPublicV2` and the legacy `orbitPublicV1` in Firestore.

Guest data is grouped by UTC hour and compressed with gzip. The newest 256 events or fewer share a live document. Each collector merges completed hours into as few documents as size limits allow. Older collectors remain readable.

The guest view stores only validated public pages in IndexedDB. A return visit within six hours rechecks recent hours and fills any gaps. **Cached** indicates that live data is unavailable or still loading. The seven-day display limit still applies. Hidden guest tabs pause after one minute. Private history stays in memory for the authorized session only.

The collector checks live sessions every five seconds, publishes guest updates about every ten seconds and scans compressed history every 15 minutes. Initial sync, network outages and Firebase quotas can delay updates.

### Multiple devices

Enroll each computer separately and authorize each collector in the same project's writer list. Keep existing writers when adding a device. Each installation has its own stable pseudonym, independent of its operating system. Copying enrollment credentials would merge identities.

Only the authorized owner sees **All devices** in the `?owner` dashboard. Use **Mac 1234** or **Win ABCD** to filter both the graph and event feed. Run `node sync/cli.mjs device-id` on an enrolled computer to match its private ID by prefix. A legacy relay has its own code. Guest uploads omit device IDs and platforms, including when an older launch command still passes `--public-devices`.

New private events include device tags automatically. To label older sessions, keep the original collector identity and cache. Preview with `node sync/cli.mjs index-devices` on each machine. Add `--apply` to write an owner-only index from acknowledged session aliases without changing events or token counts. **Unassigned** covers missing or conflicting IDs.

### Additional automatic sources

Antigravity uses SQLite step metadata in `~/.gemini/antigravity/conversations`. For recognized delegations only, it checks the corresponding tool result locally for a CLI exit or WorkBuddy response. Codex checks terminal status on tool outputs matched by call ID. The collector keeps only the time and a fixed status for these returns. It discards the result text. Shared response usage counts once.

Antigravity also reads parent IDs from the local conversation index. It checks tool arguments locally for direct CLI requests, WorkBuddy task calls and addressed messages. A spawn points to a specific child only when the parent and agent type match. Repeated types also require distinct launch times and matching child start records. Rescanning existing databases updates the original events and preserves their usage groups.

The background collector also reads OpenCode (`~/.local/share/opencode/opencode.db` or the XDG data directory), CodeBuddy (`~/.codebuddy/projects` and `~/.codebuddy/sessions`) and DeepSeek Harness (`~/.dsh/sessions` or the configured `DSH_HOME/sessions`). These sources use the collector, outside the browser folder picker.

Each tool call is an event. Calls in one response share a single usage group. A billed response without a tool call appears as one reply. A session with no calls or reported usage can show a start without token counts. The reader ignores copied Harness history and uses OpenCode message usage without adding session totals.

### Include a Windows PC over SSH

Use an existing trusted SSH alias with key-based access to the Windows account that runs the agents. Install Node.js 22.14 or newer on the PC. Copy the entire `sync/` directory plus `docs/adapters.js`, `docs/codex-worker.js`, `docs/model-ids.mjs`, `docs/return-times.mjs` and `docs/vendor/` under `%USERPROFILE%\AppData\Local\AgentOrbit\app\`, keeping the directory structure.

On the enrolled Mac, run `node sync/login-agent.mjs start --public --windows YOUR_SSH_ALIAS`. The Mac starts the Windows reader over SSH and uploads both feeds. Windows keeps its masking key locally. No Firebase credential is copied. Both computers must be reachable for live Windows updates. After a disconnect, the collector reconciles history on reconnect. Run `node sync/login-agent.mjs start --public` to stop collecting new Windows activity.

## Local folders

Choose **Use local folders** or open `?local` in desktop Chrome or Edge. Drop a folder onto its source or choose **+ Add**. Orbit reads logs in the browser and stores handles and derived events in IndexedDB. Keep the tab open for updates. **Remove** clears the local cache for a folder.

| Agent | Log folders |
| --- | --- |
| Codex | `~/.codex/sessions`, `~/.codex/archived_sessions` |
| Claude Code | `~/.claude/projects` |
| Gemini CLI | `~/.gemini/tmp` |

Enable **Include compressed history** for older Codex logs in local mode. The browser uses [fzstd](../docs/vendor/fzstd-LICENSE.txt) for Zstandard. Purposes are inferred and token counts depend on recorded usage.

## Activity filters

The top selector applies to the graph, timeline and feed. The event-type menu further narrows only the feed. **Agent interactions** includes lifecycle events, delegations and messages. **Cross-agent** shows requests between different agent families and related work by the recipient. **Subagents** shows same-family launches, delegations and stops, plus work and replies from linked child sessions and instructions from their parents. Each matching event appears once, even when a child launches another subagent. **Messages** includes messages and replies with a recipient, excluding ordinary text responses.

In **Cross-agent**, click a request in the feed to replay its visible follow-up actions. A solid line marks a recorded relationship. A **Confirmed request** identifies the target agent family. A **Confirmed link** also identifies the recipient session.

A dashed amber line marks an **Inferred** match. Orbit looks for a single top-level session of the target family first seen within two minutes of the request. It checks the same device or local source. In guest mode the match is limited to the same public batch and the device is unknown. Competing requests or sessions leave the request unlinked.

Follow-up tracking ends at a return, reply, stop, failure, two minutes of inactivity or ten minutes after the request. The browser filters the original events and counts each usage group once.

Select **Returns** in the event feed and click an entry to replay the round trip. Solid green shows a recorded CLI exit or MCP response. Solid red shows a recorded failure. Neither implies the quality of the work. A dashed amber return means a matched session replied without a recorded receipt. Silence alone produces no return. A recorded result can coexist with an inferred receiving session. The return animates at the recorded time without adding a second event or token charge.

A **Delegation target** means the sender requested a known agent through a direct shell command or a recognized MCP task. Antigravity WorkBuddy task requests are grouped under CodeBuddy. It does not establish success or identify a receiving session. The parser recognizes direct prompt forms such as `codex exec`, `claude -p`, `gemini -p`, `opencode run`, `codebuddy -p` and `dsh headless`. Wrappers, compound scripts, missing arguments and metadata-only sources can leave gaps. The collector sends only a fixed family label for these targets. The collector leaves the original logs unchanged.
