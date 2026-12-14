# Agent Orbit

Watch coding agents work live. Replay a session to see who delegated each task and where the tokens went.

[Live demo](https://eric-schecter.github.io/agent-orbit/) · [Use local logs](https://eric-schecter.github.io/agent-orbit/?local) · [Setup and privacy](guide/setup.md)

[![Agent activity, session hierarchy and model usage at 256× replay speed](guide/replay.gif)](https://eric-schecter.github.io/agent-orbit/)

## Token usage by provider

Each planet represents a model provider. The layers of colored sand show each provider’s share of token usage. **≈** marks estimates.

[![Token replay at 4096× with OpenAI, Google and DeepSeek](guide/token.gif)](https://eric-schecter.github.io/agent-orbit/#orbit)

<details>
<summary>How it works</summary>

The public demo shows up to seven days of anonymized activity. Local mode reads logs in your browser without uploading them.

```mermaid
flowchart LR
  A[Agent logs] --> B[Local collector] --> C[Firestore] --> D[Dashboard]
  A -->|Local mode| D
```

</details>
