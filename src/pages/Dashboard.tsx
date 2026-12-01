import { useCallback, useEffect, useRef, useState } from "react";
import { api, errText, Overview } from "../lib/api";
import { REFRESH_EVENT } from "../lib/nav";
import { Badge, Button, Card, Notice, PageHeader, Spinner } from "../components/ui";
import type { Route } from "../App";

export default function Dashboard({ go }: { go: (r: Route) => void }) {
  const [items, setItems] = useState<Overview[] | null>(null);
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(false);
  const live = useRef(true);

  const load = useCallback(() => {
    setLoading(true);
    return api
      .dashboard()
      .then((d) => {
        if (!live.current) return;
        setItems(d);
        setErr("");
      })
      .catch((e) => live.current && setErr(errText(e)))
      .finally(() => live.current && setLoading(false));
  }, []);

  useEffect(() => {
    live.current = true;
    load();
    const t = setInterval(load, 15000);
    const onRefresh = () => void load();
    window.addEventListener(REFRESH_EVENT, onRefresh);
    return () => {
      live.current = false;
      clearInterval(t);
      window.removeEventListener(REFRESH_EVENT, onRefresh);
    };
  }, [load]);

  const sub = items ? `${items.length} project${items.length === 1 ? "" : "s"}` : loading ? "Loading…" : undefined;

  return (
    <div className="p-6">
      <PageHeader title="Projects" sub={sub}>
        <Button onClick={() => void load()} disabled={loading} title="Refresh (F5)" aria-busy={loading}>
          {loading && <Spinner />}
          Refresh
        </Button>
        <Button variant="primary" onClick={() => go({ page: "add" })}>+ Add project</Button>
      </PageHeader>
      <Notice tone="bad" className="mb-3">{err}</Notice>
      {items === null && !err && (
        <p className="flex items-center gap-2 text-mute" role="status">
          <Spinner /> Loading projects…
        </p>
      )}
      {items && items.length === 0 && (
        <Card className="p-10 text-center">
          <p className="mb-3 text-mute">No projects yet. Add a local git repository to start.</p>
          <Button variant="primary" onClick={() => go({ page: "add" })}>Add project</Button>
        </Card>
      )}
      <div className="grid grid-cols-[repeat(auto-fill,minmax(320px,1fr))] gap-4">
        {items?.map((o) => (
          <Card key={o.project.id} className="flex flex-col p-4">
            <div className="mb-1 flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h2 className="truncate text-[15px] font-semibold">{o.project.name}</h2>
                <div className="truncate text-xs text-mute">
                  {o.project.owner ? `${o.project.owner}/${o.project.repo}` : "no GitHub remote"}
                </div>
              </div>
              <div className="flex shrink-0 gap-1">
                {o.project.local_only && <Badge tone="warn">local-only</Badge>}
                {o.path_missing ? <Badge tone="bad">missing</Badge> : o.dirty ? <Badge tone="warn">{o.dirty} changed</Badge> : <Badge tone="ok">clean</Badge>}
              </div>
            </div>
            <dl className="my-3 grid grid-cols-[max-content_1fr] gap-x-6 gap-y-1.5 text-[13px]">
              <dt className="text-mute">Version</dt>
              <dd className="min-w-0 font-mono" title={o.version_error ?? ""}>
                {o.version ?? <span className="text-bad">unreadable</span>}
              </dd>
              {o.version == null && o.version_error && (
                <dd className="col-span-2 break-words text-[11px] leading-4 text-bad">{o.version_error}</dd>
              )}
              <dt className="text-mute">Branch</dt>
              <dd className="font-mono">
                {o.branch || "-"}
                {(o.ahead > 0 || o.behind > 0) && (
                  <span className="ml-1 text-mute" aria-label={`${o.ahead} ahead, ${o.behind} behind`}>
                    <span aria-hidden>↑{o.ahead} ↓{o.behind}</span>
                  </span>
                )}
              </dd>
              <dt className="text-mute">Last release</dt>
              <dd className="font-mono">{o.last_tag ?? "none"}</dd>
              <dt className="text-mute">Unreleased</dt>
              <dd>{o.unreleased} commit{o.unreleased === 1 ? "" : "s"}</dd>
            </dl>
            <div className="mt-auto flex items-center gap-2">
              <Button
                variant="primary"
                size="md"
                disabled={o.path_missing}
                title={o.path_missing ? "Project folder is missing" : `Start a release of ${o.project.name}`}
                onClick={() => go({ page: "wizard", id: o.project.id })}
              >
                Release
              </Button>
              <Button onClick={() => go({ page: "history", id: o.project.id })}>History</Button>
              <Button onClick={() => go({ page: "edit", id: o.project.id })}>Edit</Button>
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}
