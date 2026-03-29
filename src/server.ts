import { access, readdir, stat } from "node:fs/promises";
import { constants as fsConstants } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

type DirectoryKind = "User LaunchAgent" | "Shared LaunchAgent" | "System LaunchDaemon";

type PlistJson = {
  Label?: string;
  Program?: string;
  ProgramArguments?: string[];
  StartInterval?: number;
  StartCalendarInterval?: CalendarSchedule | CalendarSchedule[];
  RunAtLoad?: boolean;
  KeepAlive?: boolean | Record<string, unknown>;
  WatchPaths?: string[];
  QueueDirectories?: string[];
  WorkingDirectory?: string;
  StandardOutPath?: string;
  StandardErrorPath?: string;
};

type CalendarSchedule = {
  Minute?: number;
  Hour?: number;
  Day?: number;
  Weekday?: number;
  Month?: number;
};

type LaunchJob = {
  label: string;
  plistPath: string;
  directoryKind: DirectoryKind;
  domain: string;
  state: string;
  frequency: string;
  frequencyDetail: string;
  lastTriggeredAt: string | null;
  lastTriggeredSource: string | null;
  program: string;
  runs: number | null;
  lastExitCode: string | null;
  workingDirectory: string | null;
  standardOutPath: string | null;
  standardErrorPath: string | null;
};

const userId = typeof Bun.env.UID === "string" ? Bun.env.UID : `${process.getuid?.() ?? 501}`;
const launchDirectories: Array<{ path: string; kind: DirectoryKind; domain: string }> = [
  {
    path: join(homedir(), "Library", "LaunchAgents"),
    kind: "User LaunchAgent",
    domain: `gui/${userId}`,
  },
  {
    path: "/Library/LaunchAgents",
    kind: "Shared LaunchAgent",
    domain: `gui/${userId}`,
  },
  {
    path: "/Library/LaunchDaemons",
    kind: "System LaunchDaemon",
    domain: "system",
  },
];

const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Launchd Command Center</title>
    <link rel="preconnect" href="https://fonts.googleapis.com" />
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
    <link href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,600&family=IBM+Plex+Sans:wght@400;500;600&display=swap" rel="stylesheet" />
    <link rel="stylesheet" href="/styles.css" />
  </head>
  <body>
    <div class="shell">
      <section class="hero">
        <article class="hero-card">
          <p class="eyebrow">Launchd Dashboard</p>
          <h1>Scheduled jobs, schedule rules, and the last time they fired.</h1>
          <p>
            This dashboard reads local plist files, enriches them with <code>launchctl</code> runtime
            state, and uses configured log-file activity as the last-trigger signal when available.
          </p>
          <div class="hero-actions">
            <button class="primary" id="refresh">Refresh</button>
            <button class="secondary" type="button" disabled>Updated <span id="generated-at">-</span></button>
          </div>
        </article>
        <aside class="hero-card stats">
          <div class="stat">
            <strong id="total-jobs">0</strong>
            <span class="meta">Jobs discovered</span>
          </div>
          <div class="stat">
            <strong id="loaded-jobs">0</strong>
            <span class="meta">Loaded in launchctl</span>
          </div>
          <div class="stat">
            <strong id="interval-jobs">0</strong>
            <span class="meta">Interval-based schedules</span>
          </div>
          <div class="stat">
            <strong id="triggered-recently">0</strong>
            <span class="meta">Triggered in the last 24h</span>
          </div>
        </aside>
      </section>

      <section class="panel toolbar">
        <input id="search" type="search" placeholder="Filter by label, executable, or schedule" />
        <select id="kind">
          <option value="all">All job types</option>
          <option value="User LaunchAgent">User LaunchAgents</option>
          <option value="Shared LaunchAgent">Shared LaunchAgents</option>
          <option value="System LaunchDaemon">System LaunchDaemons</option>
        </select>
        <span class="subtle" id="error"></span>
      </section>

      <section class="panel table-wrap">
        <table>
          <thead>
            <tr>
              <th>Job</th>
              <th>State</th>
              <th>Frequency</th>
              <th>Last Triggered</th>
              <th>Runs</th>
              <th>Program</th>
              <th>Source</th>
            </tr>
          </thead>
          <tbody id="jobs-body">
            <tr>
              <td colspan="7" class="empty">Loading launchd jobs...</td>
            </tr>
          </tbody>
        </table>
      </section>
    </div>
    <script type="module" src="/app.js"></script>
  </body>
</html>`;

function run(command: string[], cwd = process.cwd()): { ok: boolean; stdout: string; stderr: string } {
  const result = Bun.spawnSync(command, {
    cwd,
    stdout: "pipe",
    stderr: "pipe",
  });

  return {
    ok: result.exitCode === 0,
    stdout: new TextDecoder().decode(result.stdout).trim(),
    stderr: new TextDecoder().decode(result.stderr).trim(),
  };
}

async function fileExists(path: string): Promise<boolean> {
  try {
    await access(path, fsConstants.R_OK);
    return true;
  } catch {
    return false;
  }
}

async function readPlistJson(path: string): Promise<PlistJson | null> {
  const result = run(["plutil", "-convert", "json", "-o", "-", path]);
  if (!result.ok || !result.stdout) return null;

  try {
    return JSON.parse(result.stdout) as PlistJson;
  } catch {
    return null;
  }
}

function formatInterval(seconds: number): string {
  if (seconds < 60) return `Every ${seconds} seconds`;
  if (seconds % 3600 === 0) return `Every ${seconds / 3600} hour${seconds === 3600 ? "" : "s"}`;
  if (seconds % 60 === 0) return `Every ${seconds / 60} minute${seconds === 60 ? "" : "s"}`;
  return `Every ${seconds} seconds`;
}

function twoDigit(value: number): string {
  return String(value).padStart(2, "0");
}

function weekdayName(value?: number): string | null {
  const map: Record<number, string> = {
    0: "Sunday",
    1: "Sunday",
    2: "Monday",
    3: "Tuesday",
    4: "Wednesday",
    5: "Thursday",
    6: "Friday",
    7: "Saturday",
  };
  return value === undefined ? null : map[value] ?? null;
}

function describeCalendarEntry(entry: CalendarSchedule): string {
  const time =
    entry.Hour !== undefined || entry.Minute !== undefined
      ? `${twoDigit(entry.Hour ?? 0)}:${twoDigit(entry.Minute ?? 0)}`
      : "unspecified time";
  const weekday = weekdayName(entry.Weekday);

  if (weekday) return `Every ${weekday} at ${time}`;
  if (entry.Day !== undefined && entry.Month !== undefined) return `Every year on ${entry.Month}/${entry.Day} at ${time}`;
  if (entry.Day !== undefined) return `Day ${entry.Day} of each month at ${time}`;
  return `Every day at ${time}`;
}

function describeFrequency(plist: PlistJson): { summary: string; detail: string } {
  if (typeof plist.StartInterval === "number") {
    return {
      summary: formatInterval(plist.StartInterval),
      detail: `StartInterval = ${plist.StartInterval} seconds`,
    };
  }

  if (plist.StartCalendarInterval) {
    const entries = Array.isArray(plist.StartCalendarInterval)
      ? plist.StartCalendarInterval
      : [plist.StartCalendarInterval];
    return {
      summary: entries.length === 1 ? describeCalendarEntry(entries[0]) : `${entries.length} calendar rules`,
      detail: entries.map(describeCalendarEntry).join(" • "),
    };
  }

  if (plist.WatchPaths?.length) {
    return {
      summary: "On watched path changes",
      detail: plist.WatchPaths.join(" • "),
    };
  }

  if (plist.QueueDirectories?.length) {
    return {
      summary: "When queue directories change",
      detail: plist.QueueDirectories.join(" • "),
    };
  }

  if (plist.KeepAlive) {
    return {
      summary: "KeepAlive",
      detail: "Relaunches according to KeepAlive policy",
    };
  }

  if (plist.RunAtLoad) {
    return {
      summary: "On load",
      detail: "Runs when the job is loaded",
    };
  }

  return {
    summary: "Unspecified",
    detail: "No schedule key found in plist",
  };
}

function parseLaunchctlPrint(domain: string, label: string): {
  state: string;
  runs: number | null;
  lastExitCode: string | null;
} {
  const result = run(["launchctl", "print", `${domain}/${label}`]);
  if (!result.ok) {
    return {
      state: "Not loaded",
      runs: null,
      lastExitCode: null,
    };
  }

  const state = result.stdout.match(/^\s*state = (.+)$/m)?.[1]?.trim() ?? "Loaded";
  const runsText = result.stdout.match(/^\s*runs = (\d+)$/m)?.[1] ?? null;
  const lastExitCode = result.stdout.match(/^\s*last exit code = (.+)$/m)?.[1]?.trim() ?? null;

  return {
    state,
    runs: runsText ? Number(runsText) : null,
    lastExitCode,
  };
}

async function getLatestLogTimestamp(paths: Array<string | null | undefined>): Promise<{
  timestamp: string | null;
  source: string | null;
}> {
  const candidates = (await Promise.all(
    paths
      .filter((value): value is string => Boolean(value))
      .map(async (path) => {
        if (!(await fileExists(path))) return null;
        const info = await stat(path);
        return { path, modifiedAt: info.mtime.toISOString() };
      }),
  )).filter((entry): entry is { path: string; modifiedAt: string } => entry !== null);

  if (candidates.length === 0) {
    return {
      timestamp: null,
      source: null,
    };
  }

  candidates.sort((left, right) => right.modifiedAt.localeCompare(left.modifiedAt));
  return {
    timestamp: candidates[0].modifiedAt,
    source: `Log file mtime: ${candidates[0].path}`,
  };
}

export async function discoverJobs(): Promise<LaunchJob[]> {
  const jobs: LaunchJob[] = [];

  for (const directory of launchDirectories) {
    if (!(await fileExists(directory.path))) continue;

    const files = await readdir(directory.path);
    const plistFiles = files.filter((file) => file.endsWith(".plist")).sort();

    for (const plistFile of plistFiles) {
      const plistPath = join(directory.path, plistFile);
      const plist = await readPlistJson(plistPath);
      if (!plist?.Label) continue;

      const frequency = describeFrequency(plist);
      const runtime = parseLaunchctlPrint(directory.domain, plist.Label);
      const lastTriggered = await getLatestLogTimestamp([plist.StandardOutPath, plist.StandardErrorPath]);

      jobs.push({
        label: plist.Label,
        plistPath,
        directoryKind: directory.kind,
        domain: directory.domain,
        state: runtime.state,
        frequency: frequency.summary,
        frequencyDetail: frequency.detail,
        lastTriggeredAt: lastTriggered.timestamp,
        lastTriggeredSource: lastTriggered.source,
        program: plist.Program ?? plist.ProgramArguments?.[0] ?? "Unknown program",
        runs: runtime.runs,
        lastExitCode: runtime.lastExitCode,
        workingDirectory: plist.WorkingDirectory ?? null,
        standardOutPath: plist.StandardOutPath ?? null,
        standardErrorPath: plist.StandardErrorPath ?? null,
      });
    }
  }

  return jobs.sort((left, right) => left.label.localeCompare(right.label));
}

async function buildClientBundle(): Promise<string> {
  const clientBuild = await Bun.build({
    entrypoints: [join(import.meta.dir, "client.ts")],
    target: "browser",
    format: "esm",
    minify: false,
  });

  if (!clientBuild.success || clientBuild.outputs.length === 0) {
    const message = clientBuild.logs.map((log) => log.message).join("\n");
    throw new Error(`Failed to build client bundle.\n${message}`);
  }

  return clientBuild.outputs[0].text();
}

async function startServer(): Promise<void> {
  const clientScript = await buildClientBundle();
  const styles = await Bun.file(join(import.meta.dir, "styles.css")).text();
  const server = Bun.serve({
    port: Number(Bun.env.PORT ?? 3210),
    routes: {
      "/": new Response(html, {
        headers: { "content-type": "text/html; charset=utf-8" },
      }),
      "/styles.css": new Response(styles, {
        headers: { "content-type": "text/css; charset=utf-8" },
      }),
      "/app.js": new Response(clientScript, {
        headers: { "content-type": "application/javascript; charset=utf-8" },
      }),
      "/api/jobs": async () =>
        Response.json({
          generatedAt: new Date().toISOString(),
          jobs: await discoverJobs(),
        }),
    },
    fetch(request) {
      return new Response(`Not found: ${new URL(request.url).pathname}`, { status: 404 });
    },
  });

  console.log(`Launchd dashboard running at http://localhost:${server.port}`);
}

if (Bun.env.NO_SERVER !== "1") {
  await startServer();
}
