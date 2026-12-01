import { FormEvent, useEffect, useRef, useState } from "react";
import { ask } from "@tauri-apps/plugin-dialog";
import { Account, api, DeviceCode, errText, openUrl } from "../lib/api";
import { Button, Card, Field, inputCls, Notice, PageHeader, Spinner } from "../components/ui";
import { check } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { getVersion } from "@tauri-apps/api/app";

type Msg = { tone: "ok" | "warn" | "bad" | "mute"; text: string } | null;

function Status({ m, className = "mt-3" }: { m: Msg; className?: string }) {
  return m ? <Notice tone={m.tone} className={className}>{m.text}</Notice> : null;
}

export default function Settings() {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [label, setLabel] = useState("");
  const [token, setToken] = useState("");
  const [gitPath, setGitPath] = useState("");
  const [tagFmt, setTagFmt] = useState("v{version}");
  const [busy, setBusy] = useState(false);
  const [clientId, setClientId] = useState("");
  const [device, setDevice] = useState<DeviceCode | null>(null);
  const [aiKey, setAiKey] = useState("");
  const [aiModel, setAiModel] = useState("");
  const [aiSet, setAiSet] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [appVersion, setAppVersion] = useState("");
  const [updBusy, setUpdBusy] = useState(false);
  const [genBusy, setGenBusy] = useState(false);
  // One status line per card, shown next to the action that produced it.
  const [accMsg, setAccMsg] = useState<Msg>(null);
  const [aiMsg, setAiMsg] = useState<Msg>(null);
  const [updMsg, setUpdMsg] = useState<Msg>(null);
  const [genMsg, setGenMsg] = useState<Msg>(null);

  const mounted = useRef(true);
  /** Incremented to cancel the running device-flow sign-in loop. */
  const signInRun = useRef(0);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      signInRun.current++;
    };
  }, []);

  const loadAccounts = () =>
    api.accounts()
      .then((a) => mounted.current && setAccounts(a))
      .catch((e) => mounted.current && setAccMsg({ tone: "bad", text: `Could not load accounts: ${errText(e)}` }));
  const loadSettings = () =>
    api.settings()
      .then((s) => {
        if (!mounted.current) return;
        setGitPath(s.git_path); setTagFmt(s.default_tag_format); setClientId(s.oauth_client_id); setAiModel(s.ai_model); setAiSet(s.ai_key_set);
      })
      .catch((e) => mounted.current && setGenMsg({ tone: "bad", text: `Could not load settings: ${errText(e)}` }));
  useEffect(() => {
    loadAccounts();
    loadSettings();
    getVersion().then((v) => mounted.current && setAppVersion(v)).catch(() => {});
  }, []);

  async function addAccount(e?: FormEvent) {
    e?.preventDefault();
    if (busy || !token.trim()) return;
    setBusy(true); setAccMsg(null);
    try {
      const a = await api.addAccount(label, token);
      setAccMsg({ tone: "ok", text: `Added ${a.label} (@${a.github_login}). Token stored in the OS keychain.` });
      setToken(""); setLabel(""); loadAccounts();
    } catch (e) { setAccMsg({ tone: "bad", text: errText(e) }); } finally { setBusy(false); }
  }

  async function removeAccount(a: Account) {
    setAccMsg(null);
    try {
      if (!(await ask(`Remove ${a.label}? The token is deleted from the keychain.`, { kind: "warning" }))) return;
      await api.removeAccount(a.id);
      setAccMsg({ tone: "ok", text: `Removed ${a.label}.` });
      loadAccounts();
    } catch (e) { setAccMsg({ tone: "bad", text: errText(e) }); }
  }

  async function signIn(e?: FormEvent) {
    e?.preventDefault();
    if (!clientId.trim() || device) return;
    const run = ++signInRun.current;
    const alive = () => mounted.current && signInRun.current === run;
    setAccMsg(null);
    try {
      await api.setSetting("oauth_client_id", clientId.trim());
      const d = await api.deviceStart();
      if (!alive()) return;
      setDevice(d);
      await openUrl(d.verification_uri);
      let interval = d.interval;
      const deadline = Date.now() + d.expires_in * 1000;
      while (Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, interval * 1000));
        if (!alive()) return;
        const r = await api.devicePoll(d.device_code, interval, label);
        if (!alive()) return;
        if (r.state === "done") {
          setAccMsg({ tone: "ok", text: `Signed in as @${r.account!.github_login}. Token stored in the OS keychain.` });
          setDevice(null); setLabel(""); loadAccounts();
          return;
        }
        interval = r.interval;
      }
      setAccMsg({ tone: "bad", text: "The code expired. Start again." });
    } catch (e) {
      if (!alive()) return;
      setAccMsg({ tone: "bad", text: errText(e) });
    }
    setDevice(null);
  }

  function cancelSignIn() {
    signInRun.current++;
    setDevice(null);
    setAccMsg({ tone: "mute", text: "Sign-in cancelled." });
  }

  async function saveAi(e?: FormEvent) {
    e?.preventDefault();
    if (aiBusy) return;
    setAiMsg(null); setAiBusy(true);
    try {
      const key = aiKey.trim();
      // An empty key would delete the stored one: only send it when the user typed a new key.
      if (key) await api.setAiKey(key);
      await api.setSetting("ai_model", aiModel.trim());
      setAiKey("");
      setAiMsg({ tone: "ok", text: key ? "AI settings saved. The key is in the OS keychain." : "AI model saved." });
      loadSettings();
    } catch (e) { setAiMsg({ tone: "bad", text: errText(e) }); } finally { setAiBusy(false); }
  }

  async function removeAiKey() {
    setAiMsg(null);
    try {
      if (!(await ask("Remove the Anthropic API key from the OS keychain? AI polishing stops until you add a key again.", { kind: "warning" }))) return;
      setAiBusy(true);
      await api.setAiKey("");
      setAiKey("");
      setAiMsg({ tone: "ok", text: "AI key removed." });
      loadSettings();
    } catch (e) { setAiMsg({ tone: "bad", text: errText(e) }); } finally { setAiBusy(false); }
  }

  async function checkUpdate() {
    if (updBusy) return;
    setUpdBusy(true);
    setUpdMsg({ tone: "mute", text: "Checking…" });
    try {
      const u = await check();
      if (!u) { setUpdMsg({ tone: "ok", text: "You have the latest version." }); return; }
      setUpdMsg({ tone: "mute", text: `Downloading ${u.version}…` });
      await u.downloadAndInstall();
      setUpdMsg({ tone: "ok", text: `Installed ${u.version}. Restarting…` });
      await relaunch();
    } catch (e) {
      const m = errText(e);
      setUpdMsg({ tone: "bad", text: /pubkey|public key|signature|latest\.json|release json|404/i.test(m)
        ? "Updates aren't set up for this build yet (no signed releases). Install new versions from the GitHub releases page."
        : `Update check failed: ${m}` });
    } finally {
      if (mounted.current) setUpdBusy(false);
    }
  }

  const tagOk = tagFmt.includes("{version}");

  async function save(e?: FormEvent) {
    e?.preventDefault();
    if (!tagOk || genBusy) return;
    setGenMsg(null); setGenBusy(true);
    try {
      await api.setSetting("git_path", gitPath.trim());
      await api.setSetting("default_tag_format", tagFmt.trim());
      setGenMsg({ tone: "ok", text: "Saved." });
    } catch (e) { setGenMsg({ tone: "bad", text: errText(e) }); } finally { setGenBusy(false); }
  }

  return (
    <div className="max-w-3xl space-y-5 p-6">
      <PageHeader title="Settings" />

      <Card className="p-5">
        <h2 className="mb-1 font-semibold">GitHub account</h2>
        <p className="mb-4 text-xs text-mute">
          Use a fine-grained personal access token limited to the repos you release. Permissions: Contents, Pull requests
          and Actions read/write (Metadata read is automatic). The token is checked against GitHub, then kept only in the Windows Credential Manager.
        </p>
        {accounts.map((a) => (
          <div key={a.id} className="mb-2 flex items-center justify-between rounded-md border border-line bg-bg px-3 py-2">
            <span>{a.label} <span className="text-mute">@{a.github_login}</span></span>
            <Button variant="danger" onClick={() => removeAccount(a)}>Remove</Button>
          </div>
        ))}
        <form onSubmit={addAccount} className="mt-3 grid grid-cols-[160px_1fr_auto] items-end gap-2">
          <Field label="Label"><input className={inputCls} value={label} onChange={(e) => setLabel(e.target.value)} placeholder="personal" /></Field>
          <Field label="Token">
            <input className={`${inputCls} font-mono`} type="password" autoComplete="off" value={token}
              onChange={(e) => setToken(e.target.value)} placeholder="github_pat_…" />
          </Field>
          <Button type="submit" variant="primary" disabled={busy || !token.trim()}>{busy ? <><Spinner /> Checking…</> : "Add"}</Button>
        </form>
        <p className="mt-2 text-[11px] text-mute">Each project chooses its account under Edit project; projects without one use the first account. Press Enter in the token field to add.</p>

        <div className="mt-5 border-t border-line pt-4">
          <h3 className="mb-1 text-[13px] font-semibold">Or sign in with GitHub (device flow)</h3>
          <p className="mb-3 text-xs text-mute">
            Needs the client ID of a GitHub OAuth App you register once (Settings → Developer settings → OAuth Apps, with
            "Enable Device Flow" ticked). The token gets the repo and workflow scopes.
          </p>
          <form onSubmit={signIn} className="grid grid-cols-[1fr_auto] items-end gap-2">
            <Field label="OAuth App client ID"><input className={`${inputCls} font-mono`} value={clientId} onChange={(e) => setClientId(e.target.value)} placeholder="Ov23li…" /></Field>
            <Button type="submit" variant="primary" disabled={!clientId.trim() || !!device}>Sign in with GitHub</Button>
          </form>
          {device && (
            <div className="mt-3 rounded-md border border-accent/40 bg-accent/10 p-3 text-[13px]">
              Enter this code at <button type="button" className="text-accent underline" onClick={() => openUrl(device.verification_uri)}>{device.verification_uri}</button>:
              <div className="my-2 font-mono text-2xl tracking-widest">{device.user_code}</div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs text-mute"><Spinner /> Waiting for approval… (the label above is used for the account)</span>
                <Button size="sm" onClick={cancelSignIn}>Cancel</Button>
              </div>
            </div>
          )}
        </div>
        <Status m={accMsg} />
      </Card>

      <Card className="p-5">
        <h2 className="mb-1 font-semibold">AI notes polishing (optional)</h2>
        <p className="mb-4 text-xs text-mute">
          Off unless you add your own Anthropic API key. Only the release notes text is sent, and only when you press
          "Polish with AI" and confirm. {aiSet ? "A key is stored in the OS keychain." : "No key stored."}
        </p>
        <form onSubmit={saveAi} className="grid grid-cols-[1fr_200px_auto_auto] items-end gap-2">
          <Field label="API key"><input className={`${inputCls} font-mono`} type="password" autoComplete="off" value={aiKey}
            onChange={(e) => setAiKey(e.target.value)} placeholder={aiSet ? "stored; type to replace" : "sk-ant-…"} /></Field>
          <Field label="Model"><input className={`${inputCls} font-mono`} value={aiModel} onChange={(e) => setAiModel(e.target.value)} /></Field>
          <Button type="submit" variant="primary" disabled={aiBusy}>Save</Button>
          <Button variant="danger" disabled={!aiSet || aiBusy} onClick={removeAiKey}>Remove key</Button>
        </form>
        <p className="mt-2 text-[11px] text-mute">Leave the key blank to keep the stored one and only save the model.</p>
        <Status m={aiMsg} />
      </Card>

      <Card className="p-5">
        <h2 className="mb-1 font-semibold">Updates</h2>
        <p className="mb-3 text-xs text-mute">Release Desk {appVersion}. Updates come from the signed releases of apratemprajapati/release-desk.</p>
        <div className="flex items-center gap-3">
          <Button onClick={checkUpdate} disabled={updBusy}>{updBusy && <Spinner />} Check for updates</Button>
          <Status m={updMsg} className="text-xs" />
        </div>
      </Card>

      <Card className="p-5">
        <form onSubmit={save} className="space-y-4">
          <h2 className="font-semibold">General</h2>
          <Field label="Git executable" hint="Leave blank to use git from PATH.">
            <input className={inputCls} value={gitPath} onChange={(e) => setGitPath(e.target.value)} placeholder="C:\Program Files\Git\cmd\git.exe" />
          </Field>
          <Field label="Default tag format for new projects" hint="Must contain {version}, e.g. v{version}">
            <input className={inputCls} value={tagFmt} onChange={(e) => setTagFmt(e.target.value)} aria-invalid={!tagOk} />
          </Field>
          {!tagOk && <Notice tone="warn" className="text-xs">Tag format must contain {"{version}"} before it can be saved.</Notice>}
          <Button type="submit" variant="primary" disabled={!tagOk || genBusy}>{genBusy && <Spinner />} Save</Button>
          <Status m={genMsg} />
        </form>
      </Card>
    </div>
  );
}
