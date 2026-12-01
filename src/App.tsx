import { useCallback, useEffect, useState } from "react";
import Dashboard from "./pages/Dashboard";
import AddProject from "./pages/AddProject";
import Wizard from "./pages/Wizard";
import History from "./pages/History";
import Settings from "./pages/Settings";
import Runners from "./pages/Runners";
import { canLeave, REFRESH_EVENT } from "./lib/nav";
import { Kbd } from "./components/ui";

export type Route =
  | { page: "dashboard" }
  | { page: "add" }
  | { page: "edit"; id: number }
  | { page: "wizard"; id: number; runId?: number }
  | { page: "history"; id?: number }
  | { page: "runners" }
  | { page: "settings" };

const NAV: { key: Route["page"]; label: string; hotkey: string }[] = [
  { key: "dashboard", label: "Projects", hotkey: "1" },
  { key: "history", label: "History", hotkey: "2" },
  { key: "runners", label: "Runners", hotkey: "3" },
  { key: "settings", label: "Settings", hotkey: "4" },
];

const isActive = (key: Route["page"], page: Route["page"]) =>
  page === key || (key === "dashboard" && ["add", "edit", "wizard"].includes(page));

export default function App() {
  const [route, setRoute] = useState<Route>({ page: "dashboard" });

  // Every navigation asks the current page's leave guard first (e.g. a live release run).
  const go = useCallback(async (r: Route) => {
    if (await canLeave()) setRoute(r);
  }, []);

  useEffect(() => {
    // Ctrl+1..4 switch sections; Ctrl+N adds a project; F5 / Ctrl+R refresh the page's data
    // instead of reloading the window (a reload would drop an in-progress release run).
    const k = (e: KeyboardEvent) => {
      if (e.key === "F5" || (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === "r")) {
        e.preventDefault();
        window.dispatchEvent(new Event(REFRESH_EVENT));
        return;
      }
      if (!e.ctrlKey || e.altKey || e.shiftKey) return;
      const n = NAV.find((x) => x.hotkey === e.key);
      if (n) {
        e.preventDefault();
        go({ page: n.key } as Route);
      } else if (e.key.toLowerCase() === "n") {
        e.preventDefault();
        go({ page: "add" });
      }
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [go]);

  return (
    <div className="flex h-full">
      <nav aria-label="Sections" className="flex w-48 shrink-0 flex-col border-r border-line bg-panel p-3">
        <div className="mb-5 px-2 pt-1">
          <div className="text-[15px] font-semibold">Release Desk</div>
          <div className="text-[11px] text-mute">commit to release</div>
        </div>
        {NAV.map((n) => {
          const on = isActive(n.key, route.page);
          return (
            <button
              key={n.key}
              type="button"
              aria-current={on ? "page" : undefined}
              onClick={() => go({ page: n.key } as Route)}
              className={`mb-0.5 flex items-center justify-between rounded-md px-2 py-1.5 text-left text-[13px] ${
                on ? "bg-panel2 text-ink" : "text-mute hover:bg-panel2/60 hover:text-ink"
              }`}
            >
              {n.label}
              <Kbd>Ctrl {n.hotkey}</Kbd>
            </button>
          );
        })}
        <div className="mt-auto space-y-1 px-2 text-[11px] leading-4 text-mute">
          <div><Kbd>Ctrl N</Kbd> add project</div>
          <div><Kbd>F5</Kbd> refresh</div>
        </div>
      </nav>
      <main className="min-w-0 flex-1 overflow-auto">
        {route.page === "dashboard" && <Dashboard go={go} />}
        {route.page === "add" && <AddProject go={go} />}
        {route.page === "edit" && <AddProject key={route.id} go={go} editId={route.id} />}
        {route.page === "wizard" && <Wizard key={`${route.id}-${route.runId ?? ""}`} id={route.id} resumeRunId={route.runId} go={go} />}
        {route.page === "history" && <History key={route.id ?? "all"} projectId={route.id} go={go} />}
        {route.page === "runners" && <Runners />}
        {route.page === "settings" && <Settings />}
      </main>
    </div>
  );
}
