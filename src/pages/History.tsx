import { useCallback, useEffect, useState } from "react";
import { api, errText, Project, Run } from "../lib/api";
import { REFRESH_EVENT } from "../lib/nav";
import { Badge, Button, Card, inputCls, Log, Notice, PageHeader, Spinner, Tone } from "../components/ui";
import type { Route } from "../App";

const tone = (s: string): Tone =>
  s === "done" || s === "ok" ? "ok" : s === "failed" ? "bad" : s === "dry-run" ? "warn" : s === "running" ? "accent" : "mute";

export default function History({ projectId, go }: { projectId?: number; go: (r: Route) => void }) {
  const [projects, setProjects] = useState<Project[]>([]);
  const [pid, setPid] = useState<number | null>(projectId ?? null);
  const [runs, setRuns] = useState<Run[] | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(false);
  const [tick, setTick] = useState(0);

  const reload = useCallback(() => setTick((n) => n + 1), []);

  useEffect(() => {
    let live = true;
    api.listProjects().then((p) => live && setProjects(p)).catch((e) => live && setErr(errText(e)));
    return () => { live = false; };
  }, [tick]);

  useEffect(() => {
    let live = true;
    setLoading(true);
    api
      .history(pid)
      .then((r) => { if (live) { setRuns(r); setErr(""); } })
      .catch((e) => live && setErr(errText(e)))
      .finally(() => live && setLoading(false));
    return () => { live = false; };
  }, [pid, tick]);

  useEffect(() => {
    window.addEventListener(REFRESH_EVENT, reload);
    return () => window.removeEventListener(REFRESH_EVENT, reload);
  }, [reload]);

  const name = (id: number) => projects.find((p) => p.id === id)?.name ?? `#${id}`;

  return (
    <div className="p-6">
      <PageHeader
        title="History"
        sub={runs ? `${runs.length} run${runs.length === 1 ? "" : "s"}${loading ? " · refreshing…" : ""}` : undefined}
      >
        <select
          aria-label="Filter by project"
          className={`${inputCls} !w-56`}
          value={pid ?? ""}
          onChange={(e) => { setPid(e.target.value ? +e.target.value : null); setOpen(null); }}
        >
          <option value="">All projects</option>
          {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <Button onClick={reload} disabled={loading} title="Refresh (F5)">
          {loading && <Spinner />}
          Refresh
        </Button>
      </PageHeader>
      <Notice tone="bad" className="mb-3">{err}</Notice>
      {runs === null && !err && (
        <p className="flex items-center gap-2 text-mute" role="status"><Spinner /> Loading runs…</p>
      )}
      {runs && !runs.length && <p className="text-mute">No release runs yet.</p>}
      <div className="space-y-2">
        {runs?.map((r) => {
          const isOpen = open === r.id;
          return (
            <Card key={r.id}>
              <button
                aria-expanded={isOpen}
                aria-controls={`run-${r.id}`}
                className="flex w-full items-center gap-3 px-4 py-3 text-left"
                onClick={() => setOpen(isOpen ? null : r.id)}
              >
                <span aria-hidden className="w-3 text-mute">{isOpen ? "▾" : "▸"}</span>
                <span className="w-12 font-mono text-mute">#{r.id}</span>
                <span className="w-40 truncate font-medium">{name(r.project_id)}</span>
                <span className="font-mono">{r.from_version} → {r.to_version}</span>
                {r.dry_run && r.status !== "dry-run" && <Badge tone="warn">dry run</Badge>}
                <Badge tone={tone(r.status)}>{r.status}</Badge>
                <span className="ml-auto text-xs text-mute">{new Date(r.started_at).toLocaleString()}</span>
              </button>
              {(r.status === "failed" || r.status === "running") && (
                <div className="-mt-1 px-4 pb-3">
                  <Button variant="primary" onClick={() => go({ page: "wizard", id: r.project_id, runId: r.id })}>
                    Resume run #{r.id}
                  </Button>
                </div>
              )}
              {isOpen && (
                <div id={`run-${r.id}`} className="border-t border-line">
                  {r.steps.map((s) => (
                    <details key={s.id} className="border-b border-line last:border-0">
                      <summary className="flex cursor-pointer items-center gap-3 px-4 py-2 text-[13px]">
                        <span className="w-20 font-medium">{s.step_key}</span>
                        <Badge tone={tone(s.status)}>{s.status}</Badge>
                        <span className="ml-auto text-xs text-mute">{new Date(s.started_at).toLocaleTimeString()}</span>
                      </summary>
                      <Log text={s.log} className="max-h-72 bg-bg" />
                      <pre className="overflow-auto bg-bg px-3 pb-3 font-mono text-[11px] text-mute">{prettify(s.meta_json)}</pre>
                    </details>
                  ))}
                  {!r.steps.length && <p className="px-4 py-3 text-mute">No steps recorded.</p>}
                </div>
              )}
            </Card>
          );
        })}
      </div>
    </div>
  );
}

function prettify(j: string) {
  try { return JSON.stringify(JSON.parse(j), null, 2); } catch { return j; }
}
