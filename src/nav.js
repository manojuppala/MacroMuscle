/**
 * The pages the bottom bar can show. The top NAV_SIZE of the user's list appear in the bar;
 * the rest stay reachable from the side menu. Settings is not in the list: it is only
 * in the side menu, so it can never be removed from reach.
 */
export const NAV_SIZE = 4;

export const PAGES = [
  { id: "home", label: "Home", icon: '<path d="M4 11.5 12 4l8 7.5"/><path d="M7 10.5V20h10v-9.5"/>' },
  { id: "train", label: "Train", icon: '<path d="M6 9v6M18 9v6M3 10.5v3M21 10.5v3M6 12h12"/>' },
  {
    id: "diet",
    label: "Diet",
    icon: '<path d="M12 20.5c-3.6 0-6-2.7-6-6.1C6 10.4 8.2 8 12 8s6 2.4 6 6.4c0 3.4-2.4 6.1-6 6.1z"/><path d="M12 8.2c.2-1.7 1.2-3 2.8-3.7"/><path d="M12.2 8c-.4-1.5-1.6-2.6-3.2-3"/>',
  },
  {
    id: "macros",
    label: "Macros",
    icon: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8.5 7h7M8.5 12h.01M12 12h.01M15.5 12h.01M8.5 16h.01M12 16h.01M15.5 16h.01"/>',
  },
  { id: "charts", label: "Charts", icon: '<path d="M4 19V5M4 19h16M8 15l3.2-3.8 2.4 2.2L19 8"/>' },
  {
    id: "calendar",
    label: "Calendar",
    icon: '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M8 3.5v3M16 3.5v3M4 10h16"/>',
  },
  { id: "diet-history", label: "History", icon: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>' },
];

export const DEFAULT_ORDER = PAGES.map((page) => page.id);

/** Home always stays first in the list, so the bottom bar always starts with it. */
export const FIXED_FIRST = "home";

/**
 * The saved order of every page. Unknown and repeated ids are dropped, and pages that are
 * missing are added at the end, so older or damaged data (such as a saved list of only
 * four pages) still gives a full list with those pages first.
 */
export function normalizeOrder(value) {
  const picked = Array.isArray(value)
    ? value.filter((id, index) => id !== FIXED_FIRST && DEFAULT_ORDER.includes(id) && value.indexOf(id) === index)
    : [];
  return [FIXED_FIRST, ...picked, ...DEFAULT_ORDER.filter((id) => id !== FIXED_FIRST && !picked.includes(id))];
}

/** The bottom bar shows the top NAV_SIZE pages of the list. */
export function tabsFromOrder(order) {
  return order.slice(0, NAV_SIZE);
}

/** A copy of the list with the item at `from` moved to position `to`. */
export function moveItem(list, from, to) {
  const next = [...list];
  if (from < 0 || from >= next.length || to < 0 || to >= next.length) return next;
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}
