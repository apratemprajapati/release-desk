import { useEffect, useMemo, useState } from "react";
import { ask } from "@tauri-apps/plugin-dialog";
import { api, errText, looksSecret, Status } from "../lib/api";
import { Badge, Button, Field, inputCls, Notice, Spinner } from "./ui";

const TYPES = ["feat", "fix", "perf", "refactor", "docs", "test", "build", "ci", "chore", "style", "revert"];
const SUBJECT_MAX = 72;

function Diff({ text }: { text: string }) {
  return (
    <pre tabIndex={0} aria-label="Diff" className="h-full overflow-auto p-3 font-mono text-[12px] leading-5">
      {text.split("\n").map((l, i) => (
        <div
          key={i}
          className={
            l.startsWith("+++") || l.startsWith("---") ? "text-mute"
            : l.startsWith("+") ? "bg-ok/10 text-ok"
            : l.startsWith("-") ? "bg-bad/10 text-bad"
            : l.startsWith("@@") ? "text-accent" : "text-mute"
          }
        >
          {l || " "}
        </div>
      ))}
    </pre>
  );
}

/** Status + diff + staging + Conventional Commit editor. */
export function Changes(props: {
  projectId: number;
  busy: boolean;
  refreshKey: number;
  onCommit: (files: string[], message: string, allowSecrets: boolean) => void;
  onSkip: () => void;
}) {
  const [st, setSt] = useState<Status | null>(null);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [cur, setCur] = useState<string | null>(null);
  const [diff, setDiff] = useState<string | null>(null);
  const [err, setErr] = useState("");
  const [type, setType] = useState("feat");
  const [scope, setScope] = useState("");
  const [bang, setBang] = useState(false);
  const [desc, setDesc] = useState("");
  const [body, setBody] = useState("");

  useEffect(() => {
    let live = true;
    api.gitStatus(props.projectId).then((s) => {
      if (!live) return;
      setErr("");
      setSt(s);
      // Only already-tracked, non-secret changes start ticked. New files are opt-in.
      setSel(new Set(s.files.filter((f) => f.code !== "??" && !looksSecret(f.path)).map((f) => f.path)));
      setCur((c) => (c && s.files.some((f) => f.path === c) ? c : s.files[0]?.path ?? null));
    }).catch((e) => live && setErr(errText(e)));
    return () => { live = false; };
  }, [props.projectId, props.refreshKey]);

  useEffect(() => {
    if (!cur || !st) { setDiff(""); return; }
    let live = true;
    setDiff(null);
    const f = st.files.find((x) => x.path === cur);
    api.gitDiff(props.projectId, cur, f?.code === "??")
      .then((d) => live && setDiff(d))
      .catch((e) => live && setDiff(errText(e)));
    return () => { live = false; };
  }, [cur, st, props.projectId]);

  const subject = `${type}${scope.trim() ? `(${scope.trim()})` : ""}${bang ? "!" : ""}: ${desc.trim()}`;
  const message = useMemo(
    () => (body.trim() ? `${subject}\n\n${body.trim()}\n` : `${subject}\n`),
    [subject, body],
  );

  const toggle = (p: string) => setSel((s) => { const n = new Set(s); n.has(p) ? n.delete(p) : n.add(p); return n; });
  const canCommit = !props.busy && sel.size > 0 && !!desc.trim();
  async function commit() {
    if (!canCommit) return;
    const secrets = [...sel].filter(looksSecret);
    if (secrets.length) {
      const ok = await ask(
        `These files look like secrets (keys, certificates, .env):\n\n${secrets.join("\n")}\n\nCommitting them publishes them to everyone with access to the repository. Commit anyway?`,
        { title: "Commit secret files?", kind: "warning", okLabel: "Commit anyway", cancelLabel: "Cancel" },
      );
      if (!ok) return;
    }
    props.onCommit([...sel], message, secrets.length > 0);
  }

  const untrackedCount = st?.files.filter((f) => f.code === "??").length ?? 0;
  const secretCount = st?.files.filter((f) => looksSecret(f.path)).length ?? 0;

  if (err) return <Notice tone="bad">{err}</Notice>;
  if (!st) return <p className="flex items-center gap-2 text-mute" role="status"><Spinner /> Reading status…</p>;

  return (
    <div className="flex h-full flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3 text-[13px]">
        <span className="font-mono">{st.branch}</span>
        {st.upstream && <span className="text-mute">→ {st.upstream}</span>}
        <Badge tone={st.ahead ? "accent" : "mute"}><span aria-hidden>↑&nbsp;</span>{st.ahead} ahead</Badge>
        <Badge tone={st.behind ? "warn" : "mute"}><span aria-hidden>↓&nbsp;</span>{st.behind} behind</Badge>
      </div>
      {st.files.length === 0 ? (
        <div className="flex items-center justify-between gap-3 rounded-md border border-line bg-bg p-3">
          <p className="text-mute">Working tree is clean. Nothing to commit.</p>
          <Button data-primary variant="primary" onClick={props.onSkip}>Continue →</Button>
        </div>
      ) : (
        <>
          {(secretCount > 0 || untrackedCount > 0) && (
            <Notice tone={secretCount ? "bad" : "mute"} className="!text-xs">
              {secretCount > 0 && `${secretCount} file${secretCount === 1 ? "" : "s"} look like secrets and are hidden from preview. Move them out of the repo or add them to .gitignore. `}
              {untrackedCount > 0 && "New (untracked) files start unticked: tick the ones you mean to add."}
            </Notice>
          )}
          <div className="grid min-h-[220px] flex-1 grid-cols-[minmax(180px,280px)_1fr] overflow-hidden rounded-md border border-line">
            <div className="overflow-auto border-r border-line bg-bg">
              <label className="flex items-center gap-2 border-b border-line px-2 py-1.5 text-xs text-mute">
                <input type="checkbox" checked={sel.size === st.files.length}
                  onChange={(e) => setSel(e.target.checked ? new Set(st.files.map((f) => f.path)) : new Set())} />
                {sel.size}/{st.files.length} selected
              </label>
              <ul aria-label="Changed files">
                {st.files.map((f) => {
                  const active = cur === f.path;
                  return (
                    <li key={f.path} className={`flex items-center gap-2 px-2 text-[12px] ${active ? "bg-panel2" : "hover:bg-panel"}`}>
                      <input type="checkbox" aria-label={`Include ${f.path}`} checked={sel.has(f.path)} onChange={() => toggle(f.path)} />
                      <button
                        className="flex min-w-0 flex-1 items-center gap-2 py-1 text-left"
                        aria-pressed={active}
                        aria-current={active ? "true" : undefined}
                        title={f.path}
                        onClick={() => setCur(f.path)}
                      >
                        <span className="w-5 shrink-0 font-mono text-warn">{f.code.replace(/\./g, "").slice(0, 2) || "M"}</span>
                        <span className="truncate font-mono">{f.path}</span>
                        {looksSecret(f.path) && <Badge tone="bad">secret?</Badge>}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
            <div className="min-w-0 bg-bg">
              {diff === null ? (
                <p className="flex items-center gap-2 p-3 text-[12px] text-mute" role="status"><Spinner /> Loading diff…</p>
              ) : diff.trim() === "" ? (
                <p className="p-3 text-[12px] text-mute">No diff (binary or unchanged)</p>
              ) : (
                <Diff text={diff} />
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <div className="w-[120px]">
              <Field label="Type">
                <select className={inputCls} value={type} onChange={(e) => setType(e.target.value)}>
                  {TYPES.map((t) => <option key={t}>{t}</option>)}
                </select>
              </Field>
            </div>
            <div className="w-[160px]">
              <Field label="Scope"><input className={inputCls} value={scope} onChange={(e) => setScope(e.target.value)} placeholder="optional" /></Field>
            </div>
            <div className="min-w-[200px] flex-1">
              <Field label="Description">
                <input className={inputCls} value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="imperative, lower case"
                  onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); commit(); } }} />
              </Field>
            </div>
            <label className="flex items-center gap-1.5 pb-2 text-xs"><input type="checkbox" checked={bang} onChange={(e) => setBang(e.target.checked)} />breaking</label>
          </div>
          <textarea aria-label="Commit body" className={`${inputCls} h-16 font-mono`} placeholder="Body (optional). Add 'BREAKING CHANGE: …' for a major bump."
            value={body} onChange={(e) => setBody(e.target.value)} />
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div className="min-w-0 flex-1">
              <div className="text-[11px] font-medium text-mute">Commit message</div>
              <code className="block break-all font-mono text-xs">{subject}</code>
              {subject.length > SUBJECT_MAX && (
                <Notice tone="warn" className="!text-[11px]">Subject is {subject.length} characters; keep it under {SUBJECT_MAX}.</Notice>
              )}
            </div>
            <div className="flex shrink-0 gap-2">
              <Button onClick={props.onSkip}>Skip</Button>
              <Button variant="primary" data-primary disabled={!canCommit} onClick={commit} title="Commit (Enter in Description)">
                Commit {sel.size} file{sel.size === 1 ? "" : "s"}
              </Button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
