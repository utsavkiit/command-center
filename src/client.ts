type Job = {
  label: string;
  plistPath: string;
  directoryKind: string;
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

type ApiResponse = {
  generatedAt: string;
  jobs: Job[];
};

const state = {
  allJobs: [] as Job[],
  filteredJobs: [] as Job[],
};

const refs = {
  search: document.querySelector<HTMLInputElement>("#search"),
  kind: document.querySelector<HTMLSelectElement>("#kind"),
  refresh: document.querySelector<HTMLButtonElement>("#refresh"),
  generatedAt: document.querySelector<HTMLElement>("#generated-at"),
  tbody: document.querySelector<HTMLElement>("#jobs-body"),
  totalJobs: document.querySelector<HTMLElement>("#total-jobs"),
  loadedJobs: document.querySelector<HTMLElement>("#loaded-jobs"),
  intervalJobs: document.querySelector<HTMLElement>("#interval-jobs"),
  triggeredRecently: document.querySelector<HTMLElement>("#triggered-recently"),
  error: document.querySelector<HTMLElement>("#error"),
};

function formatRelative(iso: string | null): string {
  if (!iso) return "Unavailable";

  const then = new Date(iso).getTime();
  const now = Date.now();
  const diffMs = now - then;
  const absMs = Math.abs(diffMs);
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });

  const units: Array<[Intl.RelativeTimeFormatUnit, number]> = [
    ["day", 86_400_000],
    ["hour", 3_600_000],
    ["minute", 60_000],
  ];

  for (const [unit, value] of units) {
    if (absMs >= value || unit === "minute") {
      return rtf.format(-Math.round(diffMs / value), unit);
    }
  }

  return "just now";
}

function formatTimestamp(iso: string | null): string {
  if (!iso) return "Unavailable";
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(iso));
}

function stateClass(value: string): string {
  const normalized = value.toLowerCase();
  if (normalized.includes("running")) return "running";
  if (normalized.includes("scheduled") || normalized.includes("spawn")) return "scheduled";
  if (normalized.includes("loaded") || normalized.includes("waiting")) return "loaded";
  if (normalized.includes("not running") || normalized.includes("stopped")) return "stopped";
  return "unknown";
}

function applyFilters(): void {
  const query = refs.search?.value.trim().toLowerCase() ?? "";
  const kind = refs.kind?.value ?? "all";

  state.filteredJobs = state.allJobs.filter((job) => {
    const matchesQuery =
      !query ||
      job.label.toLowerCase().includes(query) ||
      job.program.toLowerCase().includes(query) ||
      job.frequency.toLowerCase().includes(query);
    const matchesKind = kind === "all" || job.directoryKind === kind;
    return matchesQuery && matchesKind;
  });

  render();
}

function render(): void {
  if (!refs.tbody) return;

  refs.totalJobs!.textContent = String(state.allJobs.length);
  refs.loadedJobs!.textContent = String(
    state.allJobs.filter((job) => !job.state.toLowerCase().includes("not loaded")).length,
  );
  refs.intervalJobs!.textContent = String(
    state.allJobs.filter((job) => job.frequency.toLowerCase().startsWith("every")).length,
  );
  refs.triggeredRecently!.textContent = String(
    state.allJobs.filter((job) => {
      if (!job.lastTriggeredAt) return false;
      return Date.now() - new Date(job.lastTriggeredAt).getTime() < 86_400_000;
    }).length,
  );

  if (state.filteredJobs.length === 0) {
    refs.tbody.innerHTML = `
      <tr>
        <td colspan="7" class="empty">No launchd jobs match the current filters.</td>
      </tr>
    `;
    return;
  }

  refs.tbody.innerHTML = state.filteredJobs
    .map((job) => {
      const lastTriggeredMeta = job.lastTriggeredSource
        ? `<small>${job.lastTriggeredSource}</small>`
        : `<small>No timestamp source found</small>`;

      return `
        <tr>
          <td>
            <div class="label">${job.label}</div>
            <div class="subtle">${job.plistPath}</div>
          </td>
          <td>
            <span class="badge ${stateClass(job.state)}">${job.state}</span>
            <div class="subtle">${job.domain}</div>
          </td>
          <td>
            <div>${job.frequency}</div>
            <small>${job.frequencyDetail}</small>
          </td>
          <td>
            <div>${formatTimestamp(job.lastTriggeredAt)}</div>
            <small>${formatRelative(job.lastTriggeredAt)}</small><br />
            ${lastTriggeredMeta}
          </td>
          <td>
            <div>${job.runs ?? "Unavailable"}</div>
            <small>Last exit: ${job.lastExitCode ?? "Unavailable"}</small>
          </td>
          <td>
            <div>${job.program}</div>
            <small>${job.workingDirectory ?? "No working directory"}</small>
          </td>
          <td>
            <div>${job.directoryKind}</div>
            <small>${job.standardOutPath ?? job.standardErrorPath ?? "No log file configured"}</small>
          </td>
        </tr>
      `;
    })
    .join("");
}

async function loadJobs(): Promise<void> {
  refs.error!.textContent = "";
  refs.refresh!.disabled = true;
  refs.refresh!.textContent = "Refreshing...";

  try {
    const response = await fetch("/api/jobs");
    if (!response.ok) {
      throw new Error(`API returned ${response.status}`);
    }

    const payload = (await response.json()) as ApiResponse;
    state.allJobs = payload.jobs;
    refs.generatedAt!.textContent = new Intl.DateTimeFormat(undefined, {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(payload.generatedAt));
    applyFilters();
  } catch (error) {
    refs.error!.textContent = error instanceof Error ? error.message : "Unknown error";
    refs.tbody!.innerHTML = `
      <tr>
        <td colspan="7" class="error">Failed to load launchd jobs.</td>
      </tr>
    `;
  } finally {
    refs.refresh!.disabled = false;
    refs.refresh!.textContent = "Refresh";
  }
}

refs.search?.addEventListener("input", applyFilters);
refs.kind?.addEventListener("change", applyFilters);
refs.refresh?.addEventListener("click", () => {
  void loadJobs();
});

void loadJobs();
