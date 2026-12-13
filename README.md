# Agent Orbit

Watch coding agents work, follow delegations and replay a session to see where tokens went.

[Open the live dashboard](https://eric-schecter.github.io/agent-orbit/) · [Use local folders](https://eric-schecter.github.io/agent-orbit/?local)

![Public replay showing Codex and DeepSeek Harness activity, token usage and the event timeline](guide/replay.png)

In this replay, DeepSeek Harness is running a script. Select an agent to inspect its sessions, or select a purpose to see the objects involved. Drag the timeline to revisit a moment. Bars above the timeline show event counts. Green bars below show token usage. Each has its own scale. Several tool calls can share one usage report.

## How it works

```mermaid
flowchart LR
  A[Local agent logs] --> B[Node.js collector on each device]
  B --> C[Classify actions and mask identifiers]
  C --> D[(Cloud Firestore)]
  D -->|Public · last 7 days| E[Dashboard in the browser]
  D -->|Authorized owner · full history| E
  A -->|Local mode · selected folders only| E
  E --> F[Live graph and replay]
```

GitHub Pages serves the interface. The collector keeps prompts, replies, raw commands and file paths off the feed. Public activity can be copied while available. Only the owner can filter by device.

**Local mode** reads Codex, Claude Code and Gemini CLI folders in desktop Chrome or Edge without uploading logs. **Collector mode** also supports OpenCode, CodeBuddy, DeepSeek Harness and Antigravity.

## Development

Serve `docs/` on localhost and open `/?local`. For a deployment of your own, [configure your Firebase project](guide/setup.md#set-up-your-own-feed) before enabling sync.

Run the tests with Node.js 24.4 or newer.

```sh
node --test tests/*.mjs
```
