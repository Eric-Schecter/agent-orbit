# Agent Orbit

A local dashboard for Codex and Antigravity activity. Replay tool calls, follow agent handoffs, and inspect reported token usage.

## Run

Use Python 3.9+ with the standard library.

```sh
python3 server.py --open
```

The collector reads local logs and serves the dashboard at `http://127.0.0.1:8765`. Missing token counts stay unreported.

## Optional connections

- **Windows peer** — Set `ORBIT_SSH_HOST` to a trusted SSH alias with key-based access and Python 3 available through `py -3`. The collector runs over SSH without installing a service.
- **GitHub Pages** — Publish `main /docs`, set `ORBIT_PAGES_URL` to your dashboard’s full HTTPS URL, and restart the collector. Open `http://127.0.0.1:8765/pair` to authorize the dashboard for up to eight hours.

Only pair with a trusted origin. The dashboard can read project names, filenames, session identifiers and usage metadata. Keep the collector running while viewing live data.
