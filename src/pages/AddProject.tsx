import { useEffect, useRef, useState } from "react";
import { open, ask } from "@tauri-apps/plugin-dialog";
import { Account, Adapter, ALL_STEPS, api, defaultOptions, errText, Project, ProjectOptions, TEMPLATES } from "../lib/api";
import { Badge, Button, Card, Field, inputCls, Kbd, Notice, PageHeader, Spinner } from "../components/ui";
import { isTyping, setLeaveGuard } from "../lib/nav";
import type { Route } from "../App";

const blank: Project = {
  id: 0, name: "", path: "", owner: "", repo: "", account_id: null, default_branch: "main",
  release_branch: "main", tag_format: "v{version}", local_only: false, adapters: [], pipeline: [],
  options: defaultOptions(),
};

const DEFAULT_FILE: Record<string, string> = {
  npm: "package.json", "plain-file": "VERSION", cargo: "Cargo.toml", python: "pyproject.toml",
  tauri: "src-tauri/tauri.conf.json", android: "app/build.gradle.kts",
};

const ADAPTER_KINDS: { kind: Adapter["kind"]; label: string }[] = [
  { kind: "npm", label: "npm (package.json)" },
  { kind: "cargo", label: "cargo (Cargo.toml)" },
  { kind: "python", label: "python (pyproject.toml)" },
  { kind: "tauri", label: "tauri (tauri.conf.json)" },
  { kind: "android", label: "android (build.gradle.kts)" },
  { kind: "plain-file", label: "plain file (VERSION)" },
  { kind: "regex", label: "regex (any file, custom pattern)" },
  { kind: "git-tag", label: "git tag (no file written)" },
];

const FF_NOTE = "Local-only is on, so merge switched from pull request to local fast-forward.";

export default function AddProject({ go, editId }: { go: (r: Route) => void | Promise<unknown>; editId?: number }) {
  const [p, setP] = useState<Project>(blank);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [note, setNote] = useState<string[]>([]);
  const [err, setErr] = useState("");
  const [workflows, setWorkflows] = useState<string[]>([]);
  const [inputsText, setInputsText] = useState("version={version}");
  const [repoConfig, setRepoConfig] = useState<string[]>([]);
  const [loaded, setLoaded] = useState(!editId);
  const [missing, setMissing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [ffNote, setFfNote] = useState("");
  const dialogOpen = useRef(false);
  const set = (patch: Partial<Project>) => setP((x) => ({ ...x, ...patch }));
  const setOpt = (patch: Partial<ProjectOptions>) => setP((x) => ({ ...x, options: { ...x.options, ...patch } }));
  const parseInputs = (t: string) =>
    Object.fromEntries(t.split("\n").map((l) => l.trim()).filter((l) => l.includes("=")).map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim()]));

  /** Runs a native dialog while marking it open, so Escape is not handled by the page meanwhile. */
  async function dialog<T>(f: () => Promise<T>): Promise<T> {
    dialogOpen.current = true;
    try {
      return await f();
    } finally {
      dialogOpen.current = false;
    }
  }

  useEffect(() => {
    let live = true;
    setLoaded(!editId);
    setMissing(false);
    api.accounts().then((a) => live && setAccounts(a)).catch((e) => live && setErr(`Could not load accounts: ${errText(e)}`));
    if (editId)
      api.listProjects()
        .then((ps) => {
          if (!live) return;
          const found = ps.find((x) => x.id === editId);
          if (!found) {
            setMissing(true);
            setErr(`Project #${editId} was not found. It may have been removed.`);
            return;
          }
          const options = { ...defaultOptions(), ...found.options };
          setP({ ...found, options });
          setInputsText(Object.entries(options.dispatch_inputs).map(([k, v]) => `${k}=${v}`).join("\n"));
          setLoaded(true);
          api.detectProject(found.path).then((d) => live && setWorkflows(d.workflows)).catch(() => {});
          api.effectiveProject(found.id).then((e) => live && setRepoConfig(e.repo_config)).catch(() => {});
        })
        .catch((e) => {
          if (!live) return;
          setMissing(true);
          setErr(`Could not load the project: ${errText(e)}`);
        });
    else
      api.settings()
        .then((s) => live && set({ tag_format: s.default_tag_format }))
        .catch((e) => live && setErr(`Could not load settings: ${errText(e)}`));
    return () => {
      live = false;
    };
  }, [editId]);

  // A pull request merge needs remote access: local-only forces fast-forward.
  useEffect(() => {
    if (p.local_only && p.options.merge_mode === "pr") {
      setOpt({ merge_mode: "ff" });
      setFfNote(FF_NOTE);
    } else if (!p.local_only) setFfNote("");
  }, [p.local_only, p.options.merge_mode]);

  async function pick() {
    let dir: string | string[] | null;
    try {
      dir = await dialog(() => open({ directory: true, title: "Choose a git repository folder" }));
    } catch (e) {
      setErr(errText(e));
      return;
    }
    if (!dir || Array.isArray(dir)) return;
    setErr("");
    try {
      const d = await api.detectProject(dir);
      const n: string[] = [];
      if (!d.remote_url) n.push("No 'origin' remote: the project is set to local-only.");
      else if (!d.owner) n.push(`Remote ${d.remote_url} is not on GitHub: releases will be unavailable.`);
      if (d.has_claude_md_push_ban) n.push("CLAUDE.md in this repo forbids pushing: local-only is switched on.");
      if (d.workflows.length) n.push(`Workflows found: ${d.workflows.join(", ")}`);
      setWorkflows(d.workflows);
      setNote(n);
      set({
        name: d.name, path: d.path, owner: d.owner, repo: d.repo, default_branch: d.default_branch,
        release_branch: d.default_branch, adapters: d.adapters,
        options: { ...defaultOptions(), workflow: d.workflows.find((w) => /release/i.test(w)) ?? null },
        local_only: d.has_claude_md_push_ban || !d.owner,
      });
    } catch (e) {
      setErr(errText(e));
    }
  }

  async function pickRunner() {
    try {
      const d = await dialog(() => open({ directory: true, title: "Choose the actions-runner folder" }));
      if (d && !Array.isArray(d)) setOpt({ runner_dir: d });
    } catch (e) {
      setErr(errText(e));
    }
  }

  const blocker = !loaded
    ? "The project is still loading."
    : !p.path
      ? "Choose a repository folder first."
      : !p.adapters.length
        ? "Add at least one version file."
        : p.adapters.some((a) => a.kind === "regex" && (!a.file.trim() || !a.pattern.trim()))
          ? "Each regex version file needs a file and a pattern."
          : !p.tag_format.includes("{version}")
            ? "Tag format must contain {version}."
            : "";
  const canSave = !blocker && !saving && !missing;

  async function save() {
    if (!canSave) return;
    setErr("");
    setSaving(true);
    try {
      const full = { ...p, options: { ...p.options, dispatch_inputs: parseInputs(inputsText) } };
      if (editId) await api.updateProject(full);
      else await api.addProject(full);
      leaving.current = true;
      await go({ page: "dashboard" });
    } catch (e) {
      setErr(errText(e));
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    setErr("");
    try {
      const ok = await dialog(() =>
        ask(`Remove "${p.name}" from Release Desk? The repository folder is not touched; its release history is deleted.`, { kind: "warning" }),
      );
      if (!ok) return;
      await api.removeProject(p.id);
      leaving.current = true;
      await go({ page: "dashboard" });
    } catch (e) {
      setErr(errText(e));
    }
  }

  const cancel = () => go({ page: "dashboard" });

  // Unsaved changes: leaving by any route (Escape, Cancel, sidebar, Ctrl+N) asks first.
  // Edit mode compares with the project as loaded; add mode counts as changed once a folder is chosen.
  const snapshot = JSON.stringify([p, inputsText]);
  const baseline = useRef<string | null>(null);
  useEffect(() => {
    if (editId && loaded && baseline.current === null) baseline.current = snapshot;
  }, [loaded, editId, snapshot]);
  const dirtyRef = useRef(false);
  dirtyRef.current = editId ? baseline.current !== null && snapshot !== baseline.current : !!p.path;
  const leaving = useRef(false); // set by save and remove, which navigate on purpose
  useEffect(() => {
    setLeaveGuard(async () =>
      leaving.current || !dirtyRef.current ||
      (await dialog(() => ask("Discard your unsaved changes to this project?", { title: "Unsaved changes", kind: "warning", okLabel: "Discard", cancelLabel: "Keep editing" }))));
    return () => setLeaveGuard(null);
  }, []);

  // Keyboard: Ctrl+S saves, Ctrl+O browses (add mode), Escape cancels.
  const keys = useRef({ save, pick, cancel, canSave, editId });
  keys.current = { save, pick, cancel, canSave, editId };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const k = keys.current;
      const ctrl = e.ctrlKey || e.metaKey;
      if (ctrl && !e.altKey && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (k.canSave) k.save();
      } else if (ctrl && !e.altKey && e.key.toLowerCase() === "o" && !k.editId) {
        e.preventDefault();
        if (!dialogOpen.current) k.pick();
      } else if (e.key === "Escape" && !e.defaultPrevented && !dialogOpen.current && !isTyping(e)) {
        e.preventDefault();
        k.cancel();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const setAdapter = (i: number, a: Adapter) => set({ adapters: p.adapters.map((x, j) => (j === i ? a : x)) });
  const addAdapter = (kind: string) => {
    if (!kind) return;
    const a: Adapter = kind === "regex" ? { kind: "regex", file: "", pattern: "" } : ({ kind } as Adapter);
    set({ adapters: [...p.adapters, a] });
  };
  const checkedSteps = p.pipeline.length || ALL_STEPS.length;

  const title = editId ? (loaded && p.name ? `Edit ${p.name}` : "Edit project") : "Add project";

  return (
    <div className="max-w-3xl p-6">
      <PageHeader title={title} />
      <Card className="space-y-4 p-5">
        {editId && !loaded && !missing && (
          <p className="text-[13px] text-mute"><Spinner /> Loading…</p>
        )}
        {loaded && (
          <>
            <Field label="Repository folder" group>
              <div className="flex gap-2">
                <input className={inputCls} value={p.path} readOnly aria-label="Repository folder" placeholder="E:\pp\my-project" />
                {!editId && <Button variant="primary" onClick={pick} title="Browse (Ctrl+O)">Browse…</Button>}
              </div>
            </Field>
            {note.map((n) => (
              <Notice key={n} tone="warn" className="text-xs">{n}</Notice>
            ))}
          </>
        )}
        {loaded && p.path && (
          <>
            <div className="grid grid-cols-2 gap-4">
              <Field label="Name"><input className={inputCls} value={p.name} onChange={(e) => set({ name: e.target.value })} /></Field>
              <Field label="GitHub account">
                <select className={inputCls} value={p.account_id ?? ""} onChange={(e) => set({ account_id: e.target.value ? +e.target.value : null })}>
                  <option value="">{accounts[0] ? `Default (${accounts[0].label})` : "None configured"}</option>
                  {accounts.map((a) => <option key={a.id} value={a.id}>{a.label} ({a.github_login})</option>)}
                </select>
              </Field>
              <Field label="Owner"><input className={inputCls} value={p.owner} onChange={(e) => set({ owner: e.target.value })} /></Field>
              <Field label="Repo"><input className={inputCls} value={p.repo} onChange={(e) => set({ repo: e.target.value })} /></Field>
              <Field label="Default branch"><input className={inputCls} value={p.default_branch} onChange={(e) => set({ default_branch: e.target.value })} /></Field>
              <Field label="Release branch"><input className={inputCls} value={p.release_branch} onChange={(e) => set({ release_branch: e.target.value })} /></Field>
              <Field label="Tag format" hint="Must contain {version}, e.g. v{version}">
                <input className={inputCls} value={p.tag_format} onChange={(e) => set({ tag_format: e.target.value })} />
              </Field>
              <Field label="Remote access" group>
                <label className="flex items-center gap-2 py-1.5">
                  <input type="checkbox" checked={p.local_only} onChange={(e) => set({ local_only: e.target.checked })} />
                  <span>Local-only</span>
                  <span className="text-xs text-mute">(blocks push and releases)</span>
                </label>
              </Field>
            </div>

            <div>
              <div className="mb-2 flex items-center justify-between gap-3">
                <span className="text-xs font-medium text-mute">Version files (the first one is the source of truth)</span>
                <select value="" aria-label="Add version file" onChange={(e) => addAdapter(e.target.value)}>
                  <option value="">Add version file…</option>
                  {ADAPTER_KINDS.map((k) => <option key={k.kind} value={k.kind}>{k.label}</option>)}
                </select>
              </div>
              <div className="space-y-2">
                {p.adapters.map((a, i) => (
                  <div key={i} className="flex items-center gap-2 rounded-md border border-line bg-bg p-2">
                    <Badge tone="accent">{a.kind}</Badge>
                    {a.kind !== "regex" && a.kind !== "git-tag" && (
                      <input className={inputCls} placeholder={DEFAULT_FILE[a.kind]} aria-label={`${a.kind} file`}
                        value={a.file ?? ""} onChange={(e) => setAdapter(i, { ...a, file: e.target.value || null })} />
                    )}
                    {a.kind === "regex" && (
                      <>
                        <input className={inputCls} placeholder="src/version.py" value={a.file} aria-label="Regex file"
                          onChange={(e) => setAdapter(i, { ...a, file: e.target.value })} />
                        <input className={`${inputCls} font-mono`} placeholder={'__version__ = "([^"]+)"'} value={a.pattern} aria-label="Regex pattern"
                          onChange={(e) => setAdapter(i, { ...a, pattern: e.target.value })} />
                      </>
                    )}
                    {a.kind === "git-tag" && <span className="flex-1 text-xs text-mute">version comes from the last tag; no file is written</span>}
                    <Button size="sm" onClick={() => set({ adapters: p.adapters.filter((_, j) => j !== i) })} aria-label={`Remove ${a.kind} version file`} title="Remove">✕</Button>
                  </div>
                ))}
              </div>
            </div>

            {repoConfig.length > 0 && (
              <p className="text-xs text-accent">
                This repo's release-desk.json overrides: {repoConfig.join(", ")}. Values below are the app's own settings.
              </p>
            )}
            <div className="grid grid-cols-2 gap-4 border-t border-line pt-4">
              <Field label="Template" hint="Fills the steps and options below; you can still change them">
                <select className={inputCls} value="" onChange={(e) => {
                  const t = TEMPLATES.find((x) => x.id === e.target.value);
                  if (t) { set({ pipeline: t.pipeline }); setOpt(t.options); }
                }}>
                  <option value="">Apply a template…</option>
                  {TEMPLATES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
                </select>
              </Field>
              <Field label="Steps" group>
                <div className="flex flex-wrap gap-x-3 gap-y-1 py-1 text-xs">
                  {ALL_STEPS.map((k) => {
                    const checked = !p.pipeline.length || p.pipeline.includes(k);
                    const last = checked && checkedSteps === 1;
                    return (
                      <label key={k} className="flex items-center gap-1" title={last ? "At least one step must stay on" : undefined}>
                        <input type="checkbox" checked={checked} disabled={last}
                          onChange={(e) => {
                            const cur = p.pipeline.length ? p.pipeline : [...ALL_STEPS];
                            const next = e.target.checked ? ALL_STEPS.filter((x) => cur.includes(x) || x === k) : cur.filter((x) => x !== k);
                            if (next.length) set({ pipeline: next });
                          }} />
                        {k}
                      </label>
                    );
                  })}
                </div>
              </Field>
              <div>
                <Field label="Merge before release" hint="PR needs a GitHub account; fast-forward is local only">
                  <select className={inputCls} value={p.options.merge_mode} onChange={(e) => { setFfNote(""); setOpt({ merge_mode: e.target.value as ProjectOptions["merge_mode"] }); }}>
                    <option value="none">None: release from the current branch</option>
                    <option value="pr" disabled={p.local_only}>Pull request, wait for checks, merge</option>
                    <option value="ff">Local fast-forward into default branch</option>
                  </select>
                </Field>
                <Notice tone="warn" className="mt-1 text-xs">{ffNote}</Notice>
              </div>
              <Field label="PR merge method">
                <select className={inputCls} value={p.options.merge_method} disabled={p.options.merge_mode !== "pr"}
                  onChange={(e) => setOpt({ merge_method: e.target.value as ProjectOptions["merge_method"] })}>
                  <option value="squash">squash</option><option value="merge">merge commit</option><option value="rebase">rebase</option>
                </select>
              </Field>
              <Field label="Release workflow" hint="File in .github/workflows">
                <input className={inputCls} list="wf" value={p.options.workflow ?? ""} placeholder="release.yml"
                  onChange={(e) => setOpt({ workflow: e.target.value || null })} />
                <datalist id="wf">{workflows.map((w) => <option key={w} value={w} />)}</datalist>
              </Field>
              <Field label="Trigger">
                <select className={inputCls} value={p.options.dispatch ? "dispatch" : "tag"} onChange={(e) => setOpt({ dispatch: e.target.value === "dispatch" })}>
                  <option value="tag">Tag push starts the workflow</option>
                  <option value="dispatch">Call workflow_dispatch from the app</option>
                </select>
              </Field>
              {p.options.dispatch && (
                <Field label="Dispatch inputs (one name=value per line)" hint="Values can use {version}, {tag}, {notes}. Names must match the workflow's inputs.">
                  <textarea className={`${inputCls} h-16 font-mono`} value={inputsText} onChange={(e) => setInputsText(e.target.value)} />
                </Field>
              )}
              <Field label="Release assets">
                <select className={inputCls} value={p.options.attach_artifacts ? p.options.attach_mode : "off"}
                  onChange={(e) => e.target.value === "off" ? setOpt({ attach_artifacts: false }) : setOpt({ attach_artifacts: true, attach_mode: e.target.value as ProjectOptions["attach_mode"] })}>
                  <option value="files">Attach the files inside each artifact</option>
                  <option value="zip">Attach each artifact as a .zip</option>
                  <option value="off">Do not attach artifacts</option>
                </select>
              </Field>
              <Field label="Changelog" group>
                <div className="flex items-center gap-2 py-1">
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={p.options.changelog} onChange={(e) => setOpt({ changelog: e.target.checked })} />
                    <span>Add the notes to</span>
                  </label>
                  <input className="w-40" value={p.options.changelog_file} disabled={!p.options.changelog} aria-label="Changelog file"
                    onChange={(e) => setOpt({ changelog_file: e.target.value })} />
                </div>
              </Field>
              <Field label="Self-hosted runner folder" hint="Optional: an actions-runner folder on this PC, managed from the Runners page" group>
                <div className="flex gap-2">
                  <input className={inputCls} value={p.options.runner_dir ?? ""} placeholder="C:\actions-runner" aria-label="Self-hosted runner folder"
                    onChange={(e) => setOpt({ runner_dir: e.target.value || null })} />
                  <Button onClick={pickRunner}>Browse…</Button>
                </div>
              </Field>
            </div>
          </>
        )}
        <Notice tone="bad">{err}</Notice>
        <div className="flex justify-between gap-4 pt-2">
          <div>{editId && loaded && <Button variant="danger" onClick={remove}>Remove project</Button>}</div>
          <div className="flex flex-col items-end gap-1">
            <div className="flex items-center gap-2">
              <Button onClick={cancel} title="Cancel (Esc)">Cancel</Button>
              <Button variant="primary" disabled={!canSave} onClick={save} title="Save (Ctrl+S)">
                {saving && <Spinner />} Save
              </Button>
              <Kbd>Ctrl+S</Kbd>
            </div>
            {!missing && blocker && <span className="text-[11px] text-mute">{blocker}</span>}
          </div>
        </div>
      </Card>
    </div>
  );
}
