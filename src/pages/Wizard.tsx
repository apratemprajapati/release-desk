import { useCallback, useEffect, useRef, useState } from "react";
import { ask as nativeAsk } from "@tauri-apps/plugin-dialog";
import { Account, api, Base, Bump, errText, openUrl, Plan, PrStatus, Project, StepOutcome, WorkflowRun } from "../lib/api";
import { Badge, Button, Card, Confirm, inputCls, Kbd, Log, Spinner } from "../components/ui";
import { isTyping, setLeaveGuard } from "../lib/nav";
import { Changes } from "../components/Changes";
import { NotesEditor } from "../components/NotesEditor";
import { ActionsMonitor } from "../components/ActionsMonitor";
import type { Route } from "../App";

type Key = "changes" | "push" | "merge" | "version" | "notes" | "tag" | "actions" | "release" | "publish";
type State = "idle" | "running" | "ok" | "dry" | "fail" | "skip";

const STEPS: { key: Key; label: string; remote: boolean }[] = [
  { key: "changes", label: "Status & commit", remote: false },
  { key: "push", label: "Push", remote: true },
  { key: "merge", label: "Merge", remote: false },
  { key: "version", label: "Version bump", remote: false },
  { key: "notes", label: "Release notes", remote: false },
  { key: "tag", label: "Release commit + tag", remote: false },
  { key: "actions", label: "Actions", remote: true },
  { key: "release", label: "Draft release", remote: true },
  { key: "publish", label: "Publish", remote: true },
];

/** Audit-log step keys → wizard steps (used when resuming). */
const FROM_LOG: Record<string, Key> = {
  commit: "changes", push: "push", pr: "merge", merge: "merge", version: "version", notes: "notes",
  tag: "tag", dispatch: "actions", release: "release", attach: "release", publish: "publish",
};

const ICON: Record<State, string> = { idle: "○", running: "", ok: "✓", dry: "◌", fail: "✗", skip: "-" };
const STATE_LABEL: Record<State, string> = { idle: "not run", running: "running", ok: "done", dry: "simulated", fail: "failed", skip: "skipped" };
const BUMPS: { kind: "auto" | "patch" | "minor" | "major" | "prerelease" | "custom"; label: string }[] = [
  { kind: "auto", label: "Auto" }, { kind: "patch", label: "Patch" }, { kind: "minor", label: "Minor" },
  { kind: "major", label: "Major" }, { kind: "prerelease", label: "Prerelease" }, { kind: "custom", label: "Custom" },
];
const TONE: Record<State, string> = { idle: "text-mute", running: "text-accent", ok: "text-ok", dry: "text-warn", fail: "text-bad", skip: "text-mute" };

const initialStates = (p: Project | null) =>
  Object.fromEntries(STEPS.map((s) => [s.key, p?.local_only && s.remote ? "skip" : "idle"])) as Record<Key, State>;

export default function Wizard({ id, resumeRunId, go }: { id: number; resumeRunId?: number; go: (r: Route) => void }) {
  const [project, setProject] = useState<Project | null>(null);
  const [dry, setDry] = useState(true);
  const [runId, setRunId] = useState<number | null>(null);
  const [account, setAccount] = useState<Account | null>(null);
  const [active, setActive] = useState<Key>("changes");
  const [state, setState] = useState<Record<Key, State>>(initialStates(null));
  const [log, setLog] = useState("");
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [bump, setBump] = useState<Bump>({ kind: "auto" });
  const [livePlan, setPlan] = useState<Plan | null>(null);
  // Once the version is written, the plan is frozen so a refresh cannot bump twice.
  const [frozen, setFrozen] = useState<Plan | null>(null);
  const plan = frozen ?? livePlan;
  const [planErr, setPlanErr] = useState("");
  const [notes, setNotes] = useState("");
  const [prerelease, setPrerelease] = useState(false);
  const [releaseId, setReleaseId] = useState<number | null>(null);
  const [releaseUrl, setReleaseUrl] = useState("");
  const [prNumber, setPrNumber] = useState<number | null>(null);
  const [prStatus, setPrStatus] = useState<PrStatus | null>(null);
  const [allowFailing, setAllowFailing] = useState(false);
  const [actionsRun, setActionsRun] = useState<WorkflowRun | null>(null);
  const [actionsRunId, setActionsRunId] = useState<number | null>(null);
  const [repoConfig, setRepoConfig] = useState<string[]>([]);
  const [aiReady, setAiReady] = useState(false);
  const [confirm, setConfirm] = useState<null | { title: string; lines: [string, string][]; run: () => void; danger?: boolean }>(null);
  // True once the run is closed (published, finished or abandoned): nothing left to lose on leave.
  const [finished, setFinished] = useState(false);
  const [customDraft, setCustomDraft] = useState("");

  // ---------------------------------------------------------------- load / resume
  useEffect(() => {
    (async () => {
      // Effective settings: the repo's release-desk.json applied on top.
      const eff = await api.effectiveProject(id).catch(() => null);
      const p = eff?.project ?? null;
      if (eff) setRepoConfig(eff.repo_config);
      if (eff?.repo_config_error) append("release-desk.json", `ERROR: ${eff.repo_config_error}`);
      setProject(p);
      api.settings().then((s) => setAiReady(s.ai_key_set)).catch(() => {});
      setState(initialStates(p));
      const accts = await api.accounts();
      setAccount(accts.find((a) => a.id === p?.account_id) ?? accts[0] ?? null);
      if (!resumeRunId || !p) return;
      try {
        const info = await api.resumeInfo(resumeRunId);
        setRunId(info.run_id);
        setDry(info.dry_run);
        const st = initialStates(p);
        for (const [k, v] of Object.entries(info.steps)) {
          const key = FROM_LOG[k];
          if (key) st[key] = v === "failed" ? "fail" : v === "dry-run" ? "dry" : "ok";
        }
        setState(st);
        if (info.to_version && info.to_version !== info.from_version) {
          const fp = await api.plan(id, { kind: "custom", version: info.to_version });
          setFrozen(fp);
          setNotes(info.notes ?? fp.notes);
        } else if (info.notes) {
          setNotes(info.notes);
        }
        setPrNumber(info.pr_number);
        setReleaseId(info.release_id);
        setActionsRunId(info.actions_run_id);
        const firstOpen = STEPS.find((s) => st[s.key] === "fail" || st[s.key] === "idle");
        if (firstOpen) setActive(firstOpen.key);
        append("Resume", `resumed run #${info.run_id} (${info.from_version} → ${info.to_version}), was ${info.status}`);
      } catch (e) {
        append("Resume", `ERROR: ${errText(e)}`);
      }
    })();
  }, [id, resumeRunId]);

  const loadPlan = useCallback((b: Bump) => {
    setPlanErr("");
    api.plan(id, b).then((p) => { setPlan(p); setNotes((n) => (frozen ? n : p.notes)); })
      .catch((e) => { setPlan(null); setPlanErr(errText(e)); });
  }, [id, frozen]);
  useEffect(() => { if (!frozen) loadPlan(bump); }, [bump, refresh]);

  // Custom version: debounce typing so every keystroke does not recompute the plan.
  useEffect(() => {
    if (bump.kind !== "custom" || customDraft === bump.version) return;
    const t = setTimeout(() => setBump({ kind: "custom", version: customDraft.trim() }), 350);
    return () => clearTimeout(t);
  }, [customDraft, bump.kind]); // switching away from Custom cancels a pending update

  // Leaving mid-run: warn while a step runs or a live run is open. The run stays resumable from History.
  const guardState = useRef({ busy, runId, finished, dry });
  guardState.current = { busy, runId, finished, dry };
  useEffect(() => {
    setLeaveGuard(async () => {
      const g = guardState.current;
      if (g.busy) return nativeAsk("A step is still running. Leave anyway? Its result is still recorded in History.", { title: "Leave release", kind: "warning" });
      if (g.runId && !g.finished && !g.dry)
        return nativeAsk(`Run #${g.runId} is not finished. Leave it open? You can resume it from History.`, { title: "Leave release", kind: "warning" });
      // A dry run changes nothing: close it so History does not list it as still running.
      if (g.runId && !g.finished && g.dry) await api.finishRun(g.runId, "dry-run").catch(() => {});
      return true;
    });
    return () => setLeaveGuard(null);
  }, []);

  // Poll PR checks every 5 s while the merge step is open.
  useEffect(() => {
    if (active !== "merge" || !prNumber || !project || project.local_only) return;
    let live = true;
    const tick = () => api.prStatus(id, prNumber).then((s) => live && setPrStatus(s)).catch((e) => live && append("PR", `ERROR: ${errText(e)}`));
    tick();
    const t = setInterval(tick, 5000);
    return () => { live = false; clearInterval(t); };
  }, [active, prNumber]);

  const append = (title: string, o: StepOutcome | string) =>
    setLog((l) => `${l}${l ? "\n" : ""}── ${title} ${new Date().toLocaleTimeString()}\n${typeof o === "string" ? o : o.log}`);

  async function ensureRun(): Promise<number> {
    if (runId) return runId;
    const r = await api.startRun(id, dry);
    setRunId(r.run_id);
    if (r.account) setAccount(r.account);
    return r.run_id;
  }

  /** The first step at or after `k` that this project runs and is allowed to run (skips
   *  steps left out of the pipeline and remote steps of a local-only project). */
  const advance = (k: Key): Key => {
    if (!project) return k;
    const runs = (s: (typeof STEPS)[number]) =>
      !(project.local_only && s.remote) &&
      (!project.pipeline.length || (s.key === "changes" ? true : project.pipeline.includes(s.key)));
    return STEPS.slice(STEPS.findIndex((s) => s.key === k)).find(runs)?.key ?? k;
  };

  async function exec(key: Key, fn: (b: Base) => Promise<StepOutcome>, next?: Key, title?: string) {
    setBusy(true);
    setState((s) => ({ ...s, [key]: "running" }));
    try {
      const rid = await ensureRun();
      const o = await fn({ runId: rid, id, dryRun: dry });
      append(title ?? STEPS.find((s) => s.key === key)!.label, o);
      setState((s) => ({ ...s, [key]: o.ok ? (dry ? "dry" : "ok") : "fail" }));
      if (o.ok) {
        if (key === "publish") setFinished(true); // the backend closes the run on publish
        if (!dry) setRefresh((n) => n + 1);
        if (next) setActive(advance(next));
      }
      return o;
    } catch (e) {
      append(title ?? key, `ERROR: ${errText(e)}`);
      setState((s) => ({ ...s, [key]: "fail" }));
    } finally {
      setBusy(false);
    }
  }

  const target = project ? `${project.owner}/${project.repo}` : "";
  const acctLine: [string, string] = ["Account", account ? `${account.label} (@${account.github_login})` : "none configured"];
  const ask = (title: string, lines: [string, string][], run: () => void, danger = false) =>
    setConfirm({ title, lines: [acctLine, ["Repository", target], ...lines], run, danger });
  const skip = (k: Key, next: Key) => { setState((s) => ({ ...s, [k]: "skip" })); setActive(advance(next)); };

  const startOver = async () => {
    if (busy) return;
    if (runId && !finished && !dry &&
      !(await nativeAsk(`Abandon run #${runId}? Changes already made (commits, tags, pushes) stay; the run is marked abandoned.`, { title: "Start over", kind: "warning" })))
      return;
    if (runId && !finished) await api.finishRun(runId, dry ? "dry-run" : "abandoned").catch(() => {});
    setRunId(null);
    setFinished(false);
    setState(initialStates(project));
    setReleaseId(null); setReleaseUrl(""); setFrozen(null); setPrNumber(null); setPrStatus(null);
    setActionsRun(null); setActionsRunId(null); setAllowFailing(false); setPrerelease(false);
    setBump({ kind: "auto" }); setCustomDraft(""); setNotes("");
    setActive("changes");
    setLog("");
    setRefresh((n) => n + 1);
  };

  const finishRun = async () => {
    if (runId && !finished) {
      try {
        await api.finishRun(runId, dry ? "dry-run" : "done");
      } catch (e) {
        append("Finish", `ERROR: ${errText(e)}`);
        return;
      }
    }
    setFinished(true);
    guardState.current.finished = true; // the guard runs before React re-renders
    go({ page: "history", id });
  };

  const doRollback = () => {
    if (!plan) return;
    ask("Roll back local release", [["Undo", `tag ${plan.tag}, release commit, version files`], ["Safety", "refused if already pushed"]], async () => {
      const o = await exec("tag", (b) => api.rollback({ ...b, next: plan.next }), undefined, "Rollback");
      if (o?.ok && !dry) {
        setFrozen(null);
        setState((s) => ({ ...s, version: "idle", tag: "idle" }));
        setActive("version");
      }
    }, true);
  };

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (confirm) return; // the dialog owns the keyboard
      if (e.ctrlKey && e.key === "Enter") {
        e.preventDefault();
        (document.querySelector("[data-primary]:not([disabled])") as HTMLButtonElement | null)?.click();
      } else if (e.altKey && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
        e.preventDefault();
        const vis = STEPS.filter((s) => !project?.pipeline.length || (s.key === "changes" ? true : project.pipeline.includes(s.key)));
        const i = vis.findIndex((s) => s.key === active) + (e.key === "ArrowDown" ? 1 : -1);
        if (vis[i]) setActive(vis[i].key);
      } else if (e.altKey && e.key === "ArrowLeft" && !isTyping(e)) {
        e.preventDefault();
        go({ page: "dashboard" });
      }
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [active, project, confirm, go]);

  if (!project) return <p className="p-6 text-mute">Loading…</p>;
  const o = project.options;
  const locked = (k: Key) => project.local_only && STEPS.find((s) => s.key === k)!.remote;
  const enabled = (k: Key) => !project.pipeline.length || (k === "changes"
    ? project.pipeline.includes("status") || project.pipeline.includes("commit")
    : project.pipeline.includes(k));
  const visible = STEPS.filter((s) => enabled(s.key));
  const needPlan = (k: Key) => ["tag", "actions", "release", "publish"].includes(k) && !plan;
  // A semver prerelease (1.2.0-rc.1) must be marked as one on GitHub; the box only adds it otherwise.
  const forcedPre = !!plan?.next.includes("-");
  const isPre = prerelease || forcedPre;

  return (
    <div className="flex h-full flex-col">
      <header className="flex items-center gap-3 border-b border-line px-5 py-3">
        <Button onClick={() => go({ page: "dashboard" })} aria-label="Back to projects" title="Back to projects (Alt+←)">←</Button>
        <div className="min-w-0">
          <div className="truncate font-semibold">Release {project.name}</div>
          <div className="truncate text-xs text-mute">
            {project.local_only ? "local-only" : `${target} · ${account ? `@${account.github_login}` : "no account"}`}
            {runId ? ` · run #${runId}${finished ? " (closed)" : ""}` : ""}
          </div>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <label className={`flex items-center gap-2 rounded-md border px-3 py-1.5 text-[13px] ${dry ? "border-warn/50 bg-warn/10 text-warn" : "border-bad/50 bg-bad/10 text-bad"}`}
            title={runId ? "Start over to change mode" : "Untick to make real changes"}>
            <input type="checkbox" checked={dry} disabled={!!runId} onChange={(e) => setDry(e.target.checked)} />
            {dry ? "Dry run (no changes)" : "Live: makes real changes"}
          </label>
          {runId && !finished && <Button disabled={busy} onClick={finishRun} title="Close this run and open its history">Finish run</Button>}
          <Button disabled={busy} onClick={startOver}>Start over</Button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        <ol aria-label="Release steps" className="w-56 shrink-0 overflow-auto border-r border-line p-3">
          {visible.map((s, i) => (
            <li key={s.key}>
              <button type="button" onClick={() => setActive(s.key)} aria-current={active === s.key ? "step" : undefined}
                title={`${s.label}: ${STATE_LABEL[state[s.key]]}`}
                className={`mb-0.5 flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] ${active === s.key ? "bg-panel2 text-ink" : "hover:bg-panel2/60"}`}>
                <span className={`grid w-4 place-items-center ${TONE[state[s.key]]}`} aria-hidden>
                  {state[s.key] === "running" ? <Spinner /> : ICON[state[s.key]]}
                </span>
                <span className={`truncate ${locked(s.key) ? "text-mute line-through" : ""}`}>{i + 1}. {s.label}</span>
                <span className="sr-only">({STATE_LABEL[state[s.key]]})</span>
              </button>
            </li>
          ))}
          <div className="mt-4 space-y-1 px-2 text-[11px] leading-4 text-mute">
            <div><Kbd>Ctrl Enter</Kbd> run the step</div>
            <div><Kbd>Alt ↑</Kbd> <Kbd>Alt ↓</Kbd> move between steps</div>
            <div><Kbd>Alt ←</Kbd> back to projects</div>
          </div>
          {repoConfig.length > 0 && (
            <p className="mt-3 px-2 text-[11px] leading-4 text-accent" title={repoConfig.join(", ")}>
              release-desk.json applies {repoConfig.length} setting{repoConfig.length === 1 ? "" : "s"}
            </p>
          )}
        </ol>

        <section className="min-w-0 flex-1 overflow-auto p-5">
          {active === "changes" && (
            <div className="flex h-full min-h-[420px] flex-col">
              <div className="min-h-0 flex-1">
                <Changes projectId={id} busy={busy} refreshKey={refresh}
                  onSkip={() => skip("changes", "push")}
                  onCommit={(files, message, allowSecrets) => exec("changes", (b) => api.commit({ ...b, files, message, allowSecrets }), "push")} />
              </div>
            </div>
          )}

          {active === "push" && (
            <StepBox title="Push branch" locked={locked("push")}>
              <p className="mb-4 text-mute">Runs <code className="font-mono">git push origin &lt;current branch&gt;</code> with your existing git credentials. Never forced.</p>
              <div className="flex gap-2">
                <Button data-primary variant="primary" disabled={busy}
                  onClick={() => ask("Push branch", [["Command", "git push origin <branch>"]], () => exec("push", api.push, "merge"))}>Push…</Button>
                <Button onClick={() => skip("push", "merge")}>Skip</Button>
              </div>
            </StepBox>
          )}

          {active === "merge" && (
            <StepBox title={`Merge into ${project.default_branch}`}>
              {o.merge_mode === "none" && (
                <>
                  <p className="mb-4 text-mute">Merging is off for this project: the release is made from the current branch. Turn it on under Edit project.</p>
                  <Button data-primary onClick={() => skip("merge", "version")}>Continue</Button>
                </>
              )}
              {o.merge_mode === "ff" && (
                <>
                  <p className="mb-4 text-mute">Local fast-forward: checks out <code className="font-mono">{project.default_branch}</code> and runs <code className="font-mono">git merge --ff-only</code> with the current branch. Nothing is pushed here.</p>
                  <div className="flex gap-2">
                    <Button data-primary variant="primary" disabled={busy}
                      onClick={() => exec("merge", api.mergeFf, "version")}>Fast-forward {project.default_branch}</Button>
                    <Button onClick={() => skip("merge", "version")}>Skip</Button>
                  </div>
                </>
              )}
              {o.merge_mode === "pr" && (locked("merge") ? (
                <p className="text-warn">Pull requests are disabled for local-only projects. Use the fast-forward merge mode instead.</p>
              ) : (
                <>
                  {!prNumber && (
                    <>
                      <p className="mb-4 text-mute">Opens a PR from the current branch into {project.default_branch} (or reuses an open one), waits for checks, then merges with <b>{o.merge_method}</b>.</p>
                      <div className="flex gap-2">
                        <Button data-primary variant="primary" disabled={busy}
                          onClick={() => ask("Open pull request", [["Into", project.default_branch], ["Request", `POST /repos/${target}/pulls`]], async () => {
                            const r = await exec("merge", (b) => api.openPr({ ...b, title: plan ? `Release ${plan.tag}` : "Release", body: notes }), undefined, "Open PR");
                            if (r?.ok) {
                              if (r.meta.pr) setPrNumber(r.meta.pr);
                              setState((s) => ({ ...s, merge: "idle" }));
                              if (dry) append("Open PR", "dry run: no PR exists, so checks and merge can only be simulated");
                            }
                          })}>Open PR…</Button>
                        {dry && <Button disabled={busy} onClick={() => exec("merge", (b) => api.mergePr({ ...b, number: 0, allowFailing: true }), "version", "Merge PR")}>Simulate merge</Button>}
                        <Button onClick={() => skip("merge", "version")}>Skip</Button>
                      </div>
                    </>
                  )}
                  {prNumber && (
                    <>
                      <div className="mb-3 flex items-center gap-2">
                        <span className="font-medium">PR #{prNumber}</span>
                        {prStatus && <Button size="sm" onClick={() => openUrl(prStatus.pr.html_url)}>Open on GitHub</Button>}
                        {prStatus?.pr.merged && <Badge tone="ok">merged</Badge>}
                        {prStatus?.pr.mergeable === false && <Badge tone="bad">conflicts</Badge>}
                      </div>
                      {prStatus ? (
                        <>
                          <div className="mb-2 flex gap-2 text-xs">
                            <Badge tone="ok">{prStatus.checks.passed} passed</Badge>
                            <Badge tone={prStatus.checks.failed ? "bad" : "mute"}>{prStatus.checks.failed} failed</Badge>
                            <Badge tone={prStatus.checks.pending ? "accent" : "mute"}>{prStatus.checks.pending} pending</Badge>
                            <span className="text-mute">refreshing every 5 s</span>
                          </div>
                          <ul className="mb-4 max-h-48 overflow-auto rounded-md border border-line bg-bg p-2 text-[12px]">
                            {prStatus.checks.runs.map((c, i) => (
                              <li key={i} className="flex gap-2">
                                <span className={`grid w-4 place-items-center ${c.status !== "completed" ? "text-accent" : c.conclusion === "success" ? "text-ok" : c.conclusion === "skipped" || c.conclusion === "neutral" ? "text-mute" : "text-bad"}`}>
                                  {c.status !== "completed" ? <Spinner /> : c.conclusion === "success" ? "✓" : c.conclusion === "skipped" || c.conclusion === "neutral" ? "-" : "✗"}
                                </span>
                                {c.html_url ? <button type="button" className="text-left hover:underline" onClick={() => openUrl(c.html_url!)}>{c.name}</button> : c.name}
                              </li>
                            ))}
                            {!prStatus.checks.total && <li className="text-mute">No checks reported for this commit.</li>}
                          </ul>
                        </>
                      ) : <p className="mb-3 text-mute">Loading checks…</p>}
                      <label className="mb-3 flex items-center gap-2 text-xs">
                        <input type="checkbox" checked={allowFailing} onChange={(e) => setAllowFailing(e.target.checked)} />
                        Merge even if checks are pending or failing
                      </label>
                      {prStatus?.pr.merged ? (
                        <Button data-primary variant="primary" onClick={() => { setState((s) => ({ ...s, merge: dry ? "dry" : "ok" })); setActive("version"); }}>
                          Already merged: continue →
                        </Button>
                      ) : (
                      <Button data-primary variant="primary"
                        disabled={busy || prStatus?.pr.mergeable === false || (!allowFailing && !!prStatus && (prStatus.checks.pending > 0 || prStatus.checks.failed > 0))}
                        onClick={() => ask("Merge pull request", [["PR", `#${prNumber} → ${project.default_branch}`], ["Method", o.merge_method],
                          ["Then", `checkout ${project.default_branch}, fast-forward from origin`]],
                          () => exec("merge", (b) => api.mergePr({ ...b, number: prNumber, allowFailing }), "version", "Merge PR"), true)}>
                        Merge…
                      </Button>
                      )}
                      {prStatus?.pr.mergeable === false && !prStatus.pr.merged && (
                        <p className="mt-2 text-xs text-bad">The PR has conflicts. Resolve them on GitHub or locally, push, and the status updates here.</p>
                      )}
                    </>
                  )}
                </>
              ))}
            </StepBox>
          )}

          {active === "version" && (
            <StepBox title="Version bump">
              <fieldset disabled={!!frozen} className="mb-4">
                <legend className="mb-2 text-xs font-medium text-mute">Bump{frozen ? " (locked: the version is already written)" : ""}</legend>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[13px]">
                  {BUMPS.map((b) => (
                    <label key={b.kind} className="flex items-center gap-1.5">
                      <input type="radio" name="bump" value={b.kind} checked={bump.kind === b.kind}
                        onChange={() => {
                          if (b.kind === "prerelease") setBump({ kind: "prerelease", id: "rc" });
                          else if (b.kind === "custom") { const v = plan?.next ?? ""; setCustomDraft(v); setBump({ kind: "custom", version: v }); }
                          else setBump({ kind: b.kind });
                        }} />
                      {b.kind === "auto" && plan ? `Auto (${plan.suggested_level})` : b.label}
                    </label>
                  ))}
                  {bump.kind === "prerelease" && (
                    <select aria-label="Prerelease identifier" className={`${inputCls} !w-24`} value={bump.id}
                      onChange={(e) => setBump({ kind: "prerelease", id: e.target.value })}>
                      {["alpha", "beta", "rc"].map((x) => <option key={x}>{x}</option>)}
                    </select>
                  )}
                  {bump.kind === "custom" && (
                    <input aria-label="Custom version" className={`${inputCls} !w-36 font-mono`} value={customDraft} placeholder="1.2.3"
                      spellCheck={false} onChange={(e) => setCustomDraft(e.target.value)} />
                  )}
                </div>
              </fieldset>
              {planErr && <p className="mb-3 text-bad">{planErr}</p>}
              {plan && (
                <>
                  <div className="mb-4 flex items-center gap-3 font-mono text-lg">
                    <span className="text-mute">{plan.current}</span><span>→</span><span className="text-ok">{plan.next}</span>
                    <Badge tone="accent">{plan.tag}</Badge>
                    {plan.tag_exists && <Badge tone="warn">tag exists</Badge>}
                    {frozen && <Badge tone="mute">locked for this run</Badge>}
                  </div>
                  <div className="mb-3 text-xs text-mute">
                    Files: {plan.edits.length ? plan.edits.map((e) => e.path).join(", ") : "none (git-tag only)"} · {plan.commits.length} commits since {plan.prev_tag ?? "the start"}
                  </div>
                  <ul className="mb-4 max-h-48 overflow-auto rounded-md border border-line bg-bg p-2 font-mono text-[12px]">
                    {plan.commits.map((c) => (
                      <li key={c.sha} className="truncate">
                        <span className="text-mute">{c.sha.slice(0, 7)}</span>{" "}
                        <span className={c.breaking ? "text-bad" : c.kind === "feat" ? "text-ok" : c.kind === "fix" ? "text-accent" : "text-mute"}>
                          {c.kind ?? "-"}{c.breaking ? "!" : ""}
                        </span>{" "}{c.description}
                      </li>
                    ))}
                    {!plan.commits.length && <li className="text-mute">No commits since the last tag.</li>}
                  </ul>
                  <div className="flex gap-2">
                    {frozen ? (
                      <Button data-primary variant="primary" onClick={() => setActive("notes")}>Continue to notes →</Button>
                    ) : (
                      <Button data-primary variant="primary"
                        disabled={busy || !!planErr || (bump.kind === "custom" && customDraft.trim() !== bump.version)}
                        onClick={async () => {
                          const p = plan;
                          const r = await exec("version", (b) => api.version({ ...b, next: p.next }), "notes");
                          if (r?.ok) setFrozen(p);
                        }}>Write {plan.next}</Button>
                    )}
                    {frozen && state.tag !== "ok" && <Button variant="danger" disabled={busy} onClick={doRollback}>Undo bump…</Button>}
                  </div>
                </>
              )}
            </StepBox>
          )}

          {active === "notes" && (
            <div className="flex h-full min-h-[420px] flex-col gap-3">
              <NotesEditor value={notes} onChange={setNotes} onRegenerate={() => plan && api.plan(id, { kind: "custom", version: plan.next }).then((p) => setNotes(p.notes))}
                onPolish={aiReady ? async () => {
                  if (!(await nativeAsk("Send these release notes (text only) to the Anthropic API with your key to polish them?", { title: "Polish with AI", kind: "info" }))) return;
                  setBusy(true);
                  try { setNotes(await api.polishNotes(notes)); append("Notes", "polished with AI: review before using"); }
                  catch (e) { append("Notes", `ERROR: ${errText(e)}`); }
                  finally { setBusy(false); }
                } : undefined} polishing={busy} />
              <div className="flex justify-end">
                <Button data-primary variant="primary" disabled={busy || !notes.trim()}
                  onClick={() => exec("notes", (b) => api.notes({ ...b, notes }), "tag")}>Use these notes</Button>
              </div>
            </div>
          )}

          {active === "tag" && plan && (
            <StepBox title="Release commit and tag">
              <ul className="mb-4 list-disc pl-5 text-mute">
                <li>Commit version files as <code className="font-mono text-ink">chore(release): {plan.tag}</code></li>
                <li>Create annotated tag <code className="font-mono text-ink">{plan.tag}</code> with the notes</li>
                {project.local_only ? <li className="text-warn">Local-only: nothing is pushed</li> : <li>Push the branch and the tag to origin{o.workflow && !o.dispatch ? ` (this triggers ${o.workflow} if it runs on tags)` : ""}</li>}
              </ul>
              {plan.tag_exists && <p className="mb-3 text-warn">Tag {plan.tag} already exists: this step only pushes it.</p>}
              <div className="flex gap-2">
                <Button data-primary variant="primary" disabled={busy}
                  onClick={() => {
                    const run = () => exec("tag", (b) => api.tag({ ...b, next: plan.next, notes }), project.local_only ? undefined : "actions");
                    project.local_only ? run() : ask("Commit, tag and push", [["Tag", plan.tag], ["Pushes", "branch + tag"]], run);
                  }}>
                  {project.local_only ? "Commit and tag locally" : "Commit, tag and push…"}
                </Button>
                {(state.tag === "fail" || (project.local_only && state.tag === "ok")) && (
                  <Button variant="danger" disabled={busy} onClick={doRollback}>Roll back…</Button>
                )}
                {project.local_only && (state.tag === "ok" || state.tag === "dry") && <Button disabled={busy} onClick={finishRun}>Finish run</Button>}
              </div>
              <p className="mt-3 text-[11px] text-mute">Roll back deletes the local tag, drops the release commit with a soft reset and restores the version files. It refuses once anything is on the remote and never force-pushes.</p>
            </StepBox>
          )}

          {active === "actions" && plan && (
            <StepBox title="GitHub Actions" locked={locked("actions")}>
              <div className="mb-4 flex flex-wrap items-center gap-2">
                {o.dispatch && o.workflow ? (
                  <Button data-primary variant="primary" disabled={busy}
                    onClick={() => ask("Trigger workflow", [["Workflow", o.workflow!], ["Ref", plan.tag],
                      ["Inputs", Object.entries(o.dispatch_inputs).map(([k, v]) => `${k}=${v}`).join(", ") || "none"]],
                      () => exec("actions", (b) => api.dispatch({ ...b, next: plan.next, notes }), undefined, "Dispatch"))}>
                    Run {o.workflow}…
                  </Button>
                ) : (
                  <span className="text-xs text-mute">
                    {o.workflow ? `${o.workflow} should start from the tag push.` : "No workflow set. Pick one under Edit project to dispatch it from here."}
                  </span>
                )}
                <Button onClick={() => skip("actions", "release")}>Skip</Button>
                {actionsRun && (
                  <Button variant="primary" onClick={() => { setActionsRunId(actionsRun.id); setState((s) => ({ ...s, actions: dry ? "dry" : "ok" })); setActive("release"); }}>
                    Use run #{actionsRun.run_number} →
                  </Button>
                )}
              </div>
              <ActionsMonitor projectId={id} gitRef={plan.tag_exists || state.tag === "ok" ? plan.tag : null} selected={actionsRun?.id ?? actionsRunId}
                onSelect={setActionsRun}
                onControl={(r, action) => ask(action === "cancel" ? "Cancel workflow run" : "Re-run failed jobs",
                  [["Run", `${r.name} #${r.run_number}`]],
                  () => exec("actions", (b) => api.actionsControl({ ...b, actionsRun: r.id, action }), undefined, `Actions ${action}`), action === "cancel")} />
            </StepBox>
          )}

          {active === "release" && plan && (
            <StepBox title="Draft GitHub release" locked={locked("release")}>
              <label className="mb-4 flex items-center gap-2" title={forcedPre ? `${plan.next} is a prerelease version` : ""}>
                <input type="checkbox" checked={isPre} disabled={forcedPre} onChange={(e) => setPrerelease(e.target.checked)} />
                Mark as prerelease{forcedPre && <span className="text-xs text-mute">(required for {plan.next})</span>}
              </label>
              <div className="flex flex-wrap gap-2">
                <Button data-primary variant="primary" disabled={busy}
                  onClick={() => ask("Create draft release", [["Tag", plan.tag], ["Prerelease", isPre ? "yes" : "no"], ["Request", `POST /repos/${target}/releases`]], async () => {
                    const r = await exec("release", (b) => api.release({ ...b, next: plan.next, notes, prerelease: isPre }));
                    if (r?.ok) { setReleaseId(r.meta.release_id ?? 0); setReleaseUrl(r.meta.url ?? ""); }
                  })}>{releaseId !== null ? "Update draft…" : "Create draft…"}</Button>
                {o.attach_artifacts && (
                  <Button disabled={busy || releaseId === null || !actionsRunId}
                    title={!actionsRunId ? "Pick a workflow run in the Actions step first" : ""}
                    onClick={() => ask("Attach build artifacts", [["From run", `${actionsRunId}`], ["To release", `${releaseId || "(dry-run)"}`]],
                      () => exec("release", (b) => api.attach({ ...b, releaseId: releaseId ?? 0, actionsRun: actionsRunId! }), undefined, "Attach artifacts"))}>
                    Attach artifacts…
                  </Button>
                )}
                {releaseId !== null && <Button onClick={() => setActive("publish")}>Next →</Button>}
              </div>
              {o.attach_artifacts && !actionsRunId && <p className="mt-3 text-xs text-mute">To attach build output, choose the finished run in the Actions step.</p>}
              {releaseUrl && <p className="mt-3 text-xs">Draft: <button className="text-accent" onClick={() => openUrl(releaseUrl)}>{releaseUrl}</button></p>}
            </StepBox>
          )}

          {active === "publish" && plan && (
            <StepBox title="Publish release" locked={locked("publish")}>
              {state.publish === "ok" || state.publish === "dry" ? (
                <div className="space-y-3">
                  <p className="text-ok">{state.publish === "dry" ? `Dry run complete for ${plan.tag}. Nothing was changed.` : `${plan.tag} is published.`}</p>
                  <div className="flex flex-wrap gap-2">
                    {state.publish === "ok" && target && <Button onClick={() => openUrl(`https://github.com/${target}/releases/tag/${encodeURIComponent(plan.tag)}`)}>Open release</Button>}
                    <Button data-primary variant="primary" onClick={() => go({ page: "history", id })}>View history</Button>
                    <Button onClick={() => go({ page: "dashboard" })}>Back to projects</Button>
                  </div>
                </div>
              ) : (
                <>
                  <p className="mb-4 text-mute">{releaseId === null ? "Create the draft in the previous step first." : `Publishes draft #${releaseId || "(dry-run)"} for ${plan.tag}. Watchers are notified.`}</p>
                  <div className="flex gap-2">
                    <Button data-primary variant="primary" disabled={busy || releaseId === null}
                      onClick={() => ask("Publish release", [["Tag", plan.tag], ["Request", `PATCH /repos/${target}/releases/${releaseId}`]],
                        () => exec("publish", (b) => api.publish({ ...b, releaseId: releaseId ?? 0 })), true)}>Publish…</Button>
                    {releaseId === null && <Button onClick={() => setActive("release")}>← Draft release</Button>}
                  </div>
                </>
              )}
            </StepBox>
          )}
          {needPlan(active) && <p className="text-mute">{planErr || "Computing version…"}</p>}
        </section>
      </div>

      <div className="h-48 shrink-0 border-t border-line bg-panel">
        <Log text={log || "Step output appears here."} />
      </div>

      <Confirm open={!!confirm} title={confirm?.title ?? ""} lines={confirm?.lines ?? []} dryRun={dry} danger={confirm?.danger}
        onCancel={() => setConfirm(null)} onConfirm={() => { const r = confirm!.run; setConfirm(null); r(); }} />
    </div>
  );
}

function StepBox({ title, locked, children }: { title: string; locked?: boolean; children: React.ReactNode }) {
  return (
    <Card className="max-w-4xl p-5">
      <h2 className="mb-3 text-base font-semibold">{title}</h2>
      {locked ? <p className="text-warn">This project is local-only. This step is disabled here and refused by the backend.</p> : children}
    </Card>
  );
}
