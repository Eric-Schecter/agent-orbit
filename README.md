# Agent Orbit

![Agent Orbit at 256× replay speed showing the activity graph, session hierarchy and token usage by model](guide/replay.gif)

Watch coding agents work, follow delegations and replay a session to see where tokens went.

[Open the live dashboard](https://eric-schecter.github.io/agent-orbit/) · [Use local folders](https://eric-schecter.github.io/agent-orbit/?local)

Select an agent to inspect its sessions, or select a purpose to see the objects involved. Choose **Replay** for speeds up to 16384×, or drag the timeline to revisit a moment. At high speeds, dense bursts share moving lights. All events and token totals still count.

Bars above the timeline show event counts. Green bars below show token usage. Each has its own scale. Several tool calls can share one usage report.

## Token usage by provider

[![Token replay at 4096× showing comets passing the OpenAI, Google and DeepSeek planets and falling as colored sand](guide/token.gif)](https://eric-schecter.github.io/agent-orbit/#orbit)

[Open Token](https://eric-schecter.github.io/agent-orbit/#orbit) to replay usage by provider. In **Sand**, each planet orbits once a minute at any replay speed. Comets pick up a provider’s color as they pass its planet. At the disk, they break into grains that spiral inward and fall onto the pile.

One comet can carry several updates. The colored bands show each provider’s share of settled tokens. The total includes tokens in flight. Uncheck **Include cache** to exclude cached input.

An **≈** marks estimates. Hover over a provider for the breakdown. Reported models take priority. For missing or automatic labels, Orbit uses the provider seen in the same session if it is unambiguous. Without model evidence, it estimates Codex as OpenAI, Gemini as Google and Claude as Anthropic. Conflicting or unresolved usage stays unattributed. These estimates only affect Token. The **Models** table keeps the recorded labels.

Drag to rotate or scroll to zoom. Click or drag the timeline to jump. Replay continues unless you paused it. Switch to **Pieces** for bouncing cubes and spheres. Only Token requires WebGL 2. Three.js loads when the view opens, and Ammo.js loads only for Pieces.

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
