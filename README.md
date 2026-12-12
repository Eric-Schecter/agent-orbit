# Agent Orbit

Explore Codex tool calls, session activity and reported token usage entirely in your browser.

1. Open the GitHub Pages site in desktop Chrome or Edge.
2. Choose **Open Codex folder** and select `~/.codex/sessions` (Windows: `%USERPROFILE%\.codex\sessions`). On macOS press Shift–Command–G in the picker. A dated subfolder also works.
3. Use **Live** to follow changes, or **Replay** and **All time** to explore history.

The page reads Codex rollout JSONL files in a worker. It caches derived events and a read-only folder handle in IndexedDB. Clear the site's data to remove the cache. Only grant folder access to a trusted site. No logs are uploaded. No Python, SSH or pairing is required.

Keep the tab open for monitoring. Background tabs may be throttled. Reopening checks for missed changes and may require renewed permission. Large folders take time to index. Token counts depend on recorded usage. Purpose and object labels are inferred locally.

Deploy the contents of `docs/` on HTTPS or localhost. The older Python collector is separate and is not used by the web dashboard.
