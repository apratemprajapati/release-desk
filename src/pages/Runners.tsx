import { useCallback, useEffect, useState } from "react";
import { ask } from "@tauri-apps/plugin-dialog";
import { api, errText, GhRunner, LocalRunner, Project } from "../lib/api";
import { REFRESH_EVENT } from "../lib/nav";
import { Badge, Button, Card, Field, inputCls, Log, Notice, PageHeader, Spinner } from "../components/ui";

/** Self-hosted Actions runner panel: GitHub-side status plus start/stop of a local runner folder. */
export default function Runners() {
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [pid, setPid] = useState<number | null>(null);
  const [local, setLocal] = useState<LocalRunner | null>(null);
  const [remote, setRemote] = useState<GhRunner[] | null>(null);
  const [remoteErr, setRemoteErr] = useState("");
  const [log, setLog] = useState("");
  const [err, setErr] = useState("");
  const [listErr, setListErr] = useState("");
  const [busy, setBusy] = useState<"start" | "stop" | null>(null);
  const [tick, setTick] = useState(0);

  const reload = useCallback(() => setTick((n) => n + 1), []);

  useEffect(() => {
    window.addEventListener(REFRESH_EVENT, reload);
    return () => window.removeEventListener(REFRESH_EVENT, reload);
  }, [reload]);

  useEffect(() => {
    let live = true;
    api
      .listProjects()
      .then((ps) => {
        if (!live) return;
        setProjects(ps);
        setListErr("");
        setPid((cur) => (cur != null && ps.some((p) => p.id === cur) ? cur : ps.find((p) => p.options?.runner_dir)?.id ?? ps[0]?.id ?? null));
      })
      .catch((e) => live && setListErr(errText(e)));
    return () => { live = false; };
  }, [tick]);

  const project = projects?.find((p) => p.id === pid);
  const runnerDir = project?.options?.runner_dir ?? null;
  const localOnly = project?.local_only ?? false;

  // Reset per-project state on switch so the previous project's data never shows.
  useEffect(() => {
    setLocal(null);
    setRemote(null);
    setRemoteErr("");
    setLog("");
    setErr("");
  }, [pid]);

  useEffect(() => {
    if (!pid || !runnerDir) return;
    let live = true;
    const t = () => {
      api.runnerStatus(pid).then((s) => { if (live) { setLocal(s); setErr(""); } }).catch((e) => live && (setLocal(null), setErr(errText(e))));
      api.runnerLog(pid).then((l) => live && setLog(l)).catch(() => {});
    };
    t();
    const a = setInterval(t, 3000);
    return () => { live = false; clearInterval(a); };
  }, [pid, runnerDir, tick]);

  useEffect(() => {
    if (!pid || localOnly) return;
    let live = true;
    const t = () =>
      api.githubRunners(pid).then((r) => { if (live) { setRemote(r); setRemoteErr(""); } }).catch((e) => live && setRemoteErr(errText(e)));
    t();
    const b = setInterval(t, 10000);
    return () => { live = false; clearInterval(b); };
  }, [pid, localOnly, tick]);

  async function act(kind: "start" | "stop") {
    if (!pid || busy) return;
    if (kind === "stop" && local?.running && !(await ask("Stop the runner? A job it is running will fail.", { kind: "warning" }))) return;
    setBusy(kind);
    try {
      setLocal(kind === "start" ? await api.runnerStart(pid) : await api.runnerStop(pid));
      setErr("");
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(null);
    }
  }

  if (projects === null) {
    return (
      <div className="max-w-4xl p-6">
        <PageHeader title="Self-hosted runners" />
        {listErr ? <Notice tone="bad">{listErr}</Notice> : <p className="flex items-center gap-2 text-mute" role="status"><Spinner /> Loading projects…</p>}
      </div>
    );
  }

  return (
    <div className="max-w-4xl space-y-5 p-6">
      <PageHeader title="Self-hosted runners" sub={project ? project.name : undefined}>
        {projects.length > 0 && (
          <div className="w-72">
            <Field label="Project">
              <select className={inputCls} value={pid ?? ""} onChange={(e) => setPid(+e.target.value)}>
                {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </Field>
          </div>
        )}
      </PageHeader>
      <Notice tone="bad">{listErr}</Notice>

      {projects.length === 0 ? (
        <Card className="p-5">
          <p className="text-mute">Add a project first. Runners are set per project under Edit project.</p>
        </Card>
      ) : (
        <>
          <Card className="p-5">
            <h2 className="mb-3 font-semibold">This PC</h2>
            {!runnerDir ? (
              <p className="text-mute">No runner folder set. Add one under Edit project → Self-hosted runner folder.</p>
            ) : (
              <>
                <div className="mb-3 flex flex-wrap items-center gap-2 text-[13px]">
                  <span className="font-mono">{runnerDir}</span>
                  {!local && !err && <Spinner className="text-mute" />}
                  {local && (
                    <>
                      {local.running ? <Badge tone="ok">running · pid {local.pid}</Badge> : <Badge tone="mute">stopped</Badge>}
                      {!local.exists && <Badge tone="bad">run script not found</Badge>}
                      {local.exists && !local.configured && <Badge tone="warn">not configured</Badge>}
                    </>
                  )}
                </div>
                <Notice tone="bad" className="mb-3">{err}</Notice>
                <div className="mb-3 flex gap-2">
                  <Button
                    variant="primary"
                    disabled={!!busy || !local?.exists || !local.configured || local.running}
                    aria-busy={busy === "start"}
                    onClick={() => act("start")}
                  >
                    {busy === "start" && <Spinner />}
                    {busy === "start" ? "Starting…" : "Start"}
                  </Button>
                  <Button disabled={!!busy || !local?.running} aria-busy={busy === "stop"} onClick={() => act("stop")}>
                    {busy === "stop" && <Spinner />}
                    {busy === "stop" ? "Stopping…" : "Stop…"}
                  </Button>
                </div>
                {local?.exists && !local.configured && project && (
                  <p className="mb-3 text-xs text-mute">
                    Register it once from a terminal in that folder with <code className="font-mono">config.cmd --url https://github.com/{project.owner}/{project.repo} --token &lt;token&gt;</code>.
                    The token comes from GitHub → repo Settings → Actions → Runners → New self-hosted runner.
                  </p>
                )}
                <div className="h-56 rounded-md border border-line bg-bg"><Log text={log || "No runner output yet."} /></div>
              </>
            )}
          </Card>

          <Card className="p-5">
            <h2 className="mb-3 font-semibold">Registered on GitHub</h2>
            {localOnly ? (
              <p className="text-mute">This project is local-only, so GitHub is not queried.</p>
            ) : (
              <>
                <Notice tone="warn">{remoteErr}</Notice>
                {remote === null && !remoteErr && <p className="flex items-center gap-2 text-mute" role="status"><Spinner /> Loading runners…</p>}
                {remote && !remote.length && <p className="text-mute">No self-hosted runners registered for this repo.</p>}
                {remote?.map((r) => (
                  <div key={r.id} className="flex items-center gap-3 border-b border-line py-2 text-[13px] last:border-0">
                    <Badge tone={r.status === "online" ? (r.busy ? "accent" : "ok") : "mute"}>{r.status === "online" ? (r.busy ? "busy" : "idle") : r.status}</Badge>
                    <span className="font-medium">{r.name}</span>
                    <span className="text-mute">{r.os}</span>
                    <span className="ml-auto text-xs text-mute">{r.labels.map((l) => l.name).join(", ")}</span>
                  </div>
                ))}
              </>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
