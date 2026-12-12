# Agent Orbit

Follow local agent activity and replay tool calls in desktop Chrome or Edge. No account, Python service, SSH or cloud storage required.

Under **Local sources**, choose **+ Add** to copy the default path and open the folder picker. Press Shift–Command–G on macOS or Ctrl+L on Windows, paste the path and confirm read access. If automatic copying is blocked, copy the selected path manually and choose **Open folder**.

| Source | Folder | Logs |
| --- | --- | --- |
| Codex | `~/.codex/sessions` | Rollout JSONL, optional Zstandard archives |
| Claude Code | `~/.claude/projects` | JSONL |
| Gemini CLI | `~/.gemini/tmp` | Chat JSONL and JSON |

Use **Sources** to add, resume or remove folders. **Include compressed history** indexes older Codex files in the background. Large archives can take minutes. Select **All time** and **Replay** for history. Add `~/.codex/archived_sessions` separately if needed.

The browser caches derived events and folder handles in IndexedDB. No logs are uploaded. **Remove** forgets a folder and its cache without deleting files. The browser may ask for access again. Keep the tab open for live updates. The next visit checks for missed changes to retained logs.

Token counts depend on recorded usage. Purposes are inferred. Gemini CLI support excludes Antigravity databases.

Serve `docs/` over HTTPS or localhost. The legacy Python collector is optional. The bundled [fzstd](docs/vendor/fzstd-LICENSE.txt) decoder provides offline Zstandard support.
