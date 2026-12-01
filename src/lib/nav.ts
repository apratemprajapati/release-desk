/** Leave guard: a page with unsaved or in-flight work registers a check that
 *  runs before the app navigates away from it. One guard at a time. */
type Guard = () => Promise<boolean> | boolean;

let guard: Guard | null = null;

export function setLeaveGuard(g: Guard | null) {
  guard = g;
}

export async function canLeave(): Promise<boolean> {
  return guard ? await guard() : true;
}

/** App-wide refresh request (F5 / Ctrl+R). Pages that show remote or git state listen for it. */
export const REFRESH_EVENT = "rd:refresh";

/** True when the key event comes from a text field, so page shortcuts should not fire. */
export function isTyping(e: KeyboardEvent): boolean {
  const t = e.target as HTMLElement | null;
  if (!t) return false;
  const tag = t.tagName;
  if (tag === "TEXTAREA" || tag === "SELECT" || t.isContentEditable) return true;
  if (tag === "INPUT") {
    const type = (t as HTMLInputElement).type;
    return !["checkbox", "radio", "button", "submit"].includes(type);
  }
  return false;
}
