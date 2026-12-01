import { ReactNode, forwardRef, useEffect, useId, useRef } from "react";

type BtnProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "ghost" | "danger";
  size?: "md" | "sm";
};
export const Button = forwardRef<HTMLButtonElement, BtnProps>(function Button(
  { variant = "ghost", size = "md", className = "", type = "button", ...p },
  ref,
) {
  const v = {
    primary: "bg-accent text-white hover:brightness-110 border-accent",
    ghost: "bg-panel2 hover:bg-line border-line",
    danger: "bg-bad/15 text-bad hover:bg-bad/25 border-bad/40",
  }[variant];
  const s = size === "sm" ? "px-2 py-0.5 text-xs" : "px-3 py-1.5 text-[13px]";
  return (
    <button
      ref={ref}
      type={type}
      {...p}
      className={`inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border font-medium transition-[filter,background-color] disabled:cursor-not-allowed disabled:opacity-40 ${s} ${v} ${className}`}
    />
  );
});

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-lg border border-line bg-panel ${className}`}>{children}</div>;
}

export type Tone = "ok" | "warn" | "bad" | "mute" | "accent";

export function Badge({ tone = "mute", children, title }: { tone?: Tone; children: ReactNode; title?: string }) {
  const t = {
    ok: "text-ok border-ok/40 bg-ok/10",
    warn: "text-warn border-warn/40 bg-warn/10",
    bad: "text-bad border-bad/40 bg-bad/10",
    mute: "text-mute border-line bg-panel2",
    accent: "text-accent border-accent/40 bg-accent/10",
  }[tone];
  return (
    <span title={title} className={`inline-flex items-center whitespace-nowrap rounded border px-1.5 py-0.5 text-[11px] font-medium ${t}`}>
      {children}
    </span>
  );
}

/** Labelled form field. Wraps a single control in a <label>. Use `group` when the
 *  field holds several controls (checkbox lists, a checkbox plus an input): it then
 *  renders a role="group" so clicking the caption does not toggle the first control. */
export function Field({ label, hint, group, children }: { label: string; hint?: string; group?: boolean; children: ReactNode }) {
  const id = useId();
  const caption = <span id={id} className="mb-1 block text-xs font-medium text-mute">{label}</span>;
  const help = hint && <span className="mt-1 block text-[11px] leading-4 text-mute">{hint}</span>;
  if (group)
    return (
      <div role="group" aria-labelledby={id} className="block">
        {caption}
        {children}
        {help}
      </div>
    );
  return (
    <label className="block">
      {caption}
      {children}
      {help}
    </label>
  );
}

/** Layout only. Inputs and selects keep their native OS look: never add colours,
 *  borders, padding or `appearance` here. */
export const inputCls = "w-full box-border";

/** Inline status line (success, warning, error) announced to screen readers. */
export function Notice({ tone, children, className = "" }: { tone: "ok" | "warn" | "bad" | "mute"; children: ReactNode; className?: string }) {
  if (!children) return null;
  const t = { ok: "text-ok", warn: "text-warn", bad: "text-bad", mute: "text-mute" }[tone];
  return (
    <p role={tone === "bad" ? "alert" : "status"} className={`text-[13px] ${t} ${className}`}>
      {children}
    </p>
  );
}

export function Spinner({ className = "" }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={`inline-block h-3 w-3 animate-spin rounded-full border-2 border-current border-t-transparent align-[-1px] ${className}`}
    />
  );
}

export function Log({ text, className = "h-full" }: { text: string; className?: string }) {
  const ref = useRef<HTMLPreElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [text]);
  return (
    <pre
      ref={ref}
      tabIndex={0}
      aria-label="Log output"
      className={`overflow-auto whitespace-pre-wrap break-words p-3 font-mono text-[12px] leading-5 text-mute ${className}`}
    >
      {text.split("\n").map((l, i) => (
        <div
          key={i}
          className={
            l.startsWith("ERROR") ? "text-bad" : l.includes("[dry-run]") ? "text-warn" : l.startsWith("$") || l.startsWith("──") ? "text-ink" : ""
          }
        >
          {l || " "}
        </div>
      ))}
    </pre>
  );
}

/** Confirmation for every remote action. Shows account and target repo. */
export function Confirm(props: {
  open: boolean;
  title: string;
  lines: [string, string][];
  dryRun: boolean;
  danger?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const btn = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const cancel = useRef(props.onCancel);
  cancel.current = props.onCancel;

  useEffect(() => {
    if (!props.open) return;
    const before = document.activeElement as HTMLElement | null;
    btn.current?.focus();
    const k = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        cancel.current();
      } else if (e.key === "Tab" && box.current) {
        // Keep focus inside the dialog.
        const f = [...box.current.querySelectorAll<HTMLElement>("button:not([disabled])")];
        if (!f.length) return;
        const i = f.indexOf(document.activeElement as HTMLElement);
        const n = e.shiftKey ? (i <= 0 ? f.length - 1 : i - 1) : i === f.length - 1 ? 0 : i + 1;
        e.preventDefault();
        f[n].focus();
      }
    };
    window.addEventListener("keydown", k, true);
    return () => {
      window.removeEventListener("keydown", k, true);
      before?.focus?.();
    };
  }, [props.open]);

  if (!props.open) return null;
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4" onClick={props.onCancel}>
      <div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="w-full max-w-[480px] rounded-lg border border-line bg-panel p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-1 flex items-center gap-2">
          <h2 id={titleId} className="text-base font-semibold">{props.title}</h2>
          {props.dryRun ? <Badge tone="warn">DRY RUN</Badge> : <Badge tone="bad">LIVE</Badge>}
        </div>
        <p className="mb-4 text-xs text-mute">
          {props.dryRun ? "Nothing will change. Commands are only listed in the log." : "This changes a remote. Check the account and repository."}
        </p>
        <dl className="mb-5 grid grid-cols-[110px_1fr] gap-y-1.5 text-[13px]">
          {props.lines.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-mute">{k}</dt>
              <dd className="break-all font-mono">{v}</dd>
            </div>
          ))}
        </dl>
        <div className="flex justify-end gap-2">
          <Button onClick={props.onCancel}>Cancel</Button>
          <Button ref={btn} variant={props.danger && !props.dryRun ? "danger" : "primary"} onClick={props.onConfirm}>
            {props.dryRun ? "Simulate" : "Confirm"}
          </Button>
        </div>
      </div>
    </div>
  );
}

/** Page header: title on the left, actions on the right. */
export function PageHeader({ title, sub, children }: { title: string; sub?: ReactNode; children?: ReactNode }) {
  return (
    <header className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="truncate text-xl font-semibold">{title}</h1>
        {sub && <div className="mt-0.5 text-xs text-mute">{sub}</div>}
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </header>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="rounded border border-line bg-panel2 px-1 font-sans text-[10px] text-mute">{children}</kbd>;
}
