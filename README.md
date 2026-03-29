# Launchd Command Center

A lightweight TypeScript dashboard for local `launchd` jobs.

## What it shows

- All plist-backed jobs found in:
  - `~/Library/LaunchAgents`
  - `/Library/LaunchAgents`
  - `/Library/LaunchDaemons`
- Frequency derived from `StartInterval`, `StartCalendarInterval`, and related plist keys
- Current `launchctl` state, run count, and last exit code
- Last triggered signal based on configured stdout/stderr log file modification time

## Run

```bash
bun src/server.ts
```

The server listens on `http://localhost:3210` by default.

If that port is already in use:

```bash
PORT=3211 bun src/server.ts
```

## Notes

- `launchd` does not expose a simple universal "last triggered at" field through `launchctl`.
- This app uses log file mtimes as a lightweight last-run proxy when `StandardOutPath` or `StandardErrorPath` is configured.
- Jobs without configured log files will show `Unavailable` for the last-triggered timestamp.
