import { marked } from "marked";
import { useMemo } from "react";
import { ask } from "@tauri-apps/plugin-dialog";
import { openUrl } from "../lib/api";
import { Button, inputCls } from "./ui";

/** Split markdown editor and preview. */
export function NotesEditor(props: {
  value: string; onChange: (v: string) => void; onRegenerate: () => void; onPolish?: () => void; polishing?: boolean;
}) {
  // Raw HTML in notes is escaped: commit messages are untrusted input. `&` goes first so
  // entities in commit messages render literally and the escapes below are not doubled.
  const html = useMemo(() => {
    const escaped = props.value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const out = marked.parse(escaped, { async: false }) as string;
    // Only http(s) links survive; javascript: and friends are neutralised.
    return out.replace(/href="(?!https?:\/\/)[^"]*"/gi, 'href="#"').replace(/<a /g, '<a rel="noreferrer" ');
  }, [props.value]);

  async function regenerate() {
    if (props.value.trim() && !(await ask("Replace the current notes with notes generated from the commits? Your edits will be lost.", { title: "Regenerate notes", kind: "warning" }))) return;
    props.onRegenerate();
  }

  // Links open in the system browser; the webview itself never navigates.
  function onPreviewClick(e: React.MouseEvent<HTMLDivElement>) {
    const a = (e.target as HTMLElement).closest("a");
    if (!a) return;
    e.preventDefault();
    const href = a.getAttribute("href") ?? "";
    if (/^https?:\/\//i.test(href)) void openUrl(href);
  }

  return (
    <div className="flex h-full flex-col gap-2">
      <div className="flex justify-end gap-2">
        {props.onPolish && <Button disabled={props.polishing} onClick={props.onPolish}>{props.polishing ? "Polishing…" : "Polish with AI…"}</Button>}
        <Button onClick={regenerate}>Regenerate from commits…</Button>
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-2 gap-3">
        <div className="flex min-h-0 flex-col">
          <div className="mb-1 text-[11px] font-medium text-mute" aria-hidden>Markdown</div>
          <textarea aria-label="Release notes (Markdown)" className={`${inputCls} min-h-0 flex-1 resize-none font-mono leading-5`} value={props.value}
            onChange={(e) => props.onChange(e.target.value)} spellCheck={false} />
        </div>
        <div className="flex min-h-0 flex-col">
          <div className="mb-1 text-[11px] font-medium text-mute" aria-hidden>Preview</div>
          <div role="region" aria-label="Preview" tabIndex={0} onClick={onPreviewClick}
            className="md min-h-0 flex-1 overflow-auto rounded-md border border-line bg-bg p-3" dangerouslySetInnerHTML={{ __html: html }} />
        </div>
      </div>
    </div>
  );
}
