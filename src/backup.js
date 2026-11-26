/**
 * Backup file format and merging. A backup is one JSON document holding every
 * setting, calculation, and meal, so it can be saved anywhere and restored later.
 */
export const BACKUP_APP = "macromuscle";
export const BACKUP_VERSION = 1;
const SETTING_KEYS = ["profile", "theme", "goals", "navTabs", "textSize"];

export function buildBackup(snapshot, now = new Date()) {
  return {
    app: BACKUP_APP,
    version: BACKUP_VERSION,
    exportedAt: now.toISOString(),
    settings: snapshot.settings ?? {},
    history: snapshot.history ?? [],
    meals: snapshot.meals ?? [],
  };
}

export const REMINDER_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Whole days since the last backup, or null when there has never been one. */
export function daysSinceBackup(lastBackup, now = new Date()) {
  const time = Date.parse(lastBackup ?? "");
  if (Number.isNaN(time)) return null;
  return Math.max(0, Math.floor((now.getTime() - time) / DAY_MS));
}

/** True when there is no backup yet, or the last one is more than a week old. */
export function backupOverdue(lastBackup, now = new Date()) {
  const time = Date.parse(lastBackup ?? "");
  if (Number.isNaN(time)) return true;
  return now.getTime() - time > REMINDER_DAYS * DAY_MS;
}

export function backupFileName(now = new Date()) {
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `macromuscle-backup-${now.getFullYear()}-${month}-${day}.json`;
}

/** Read backup text and return a clean snapshot, or throw an error that is safe to show. */
export function parseBackup(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("That file isn't a MacroMuscle backup.");
  }
  if (!data || data.app !== BACKUP_APP) throw new Error("That file isn't a MacroMuscle backup.");
  if (typeof data.version !== "number" || data.version > BACKUP_VERSION) {
    throw new Error("This backup was made by a newer version of the app.");
  }

  const settings = {};
  for (const key of SETTING_KEYS) {
    const row = data.settings?.[key];
    if (row && typeof row === "object" && "value" in row) {
      settings[key] = { value: row.value, updatedAt: String(row.updatedAt ?? "") };
    }
  }
  const rows = (list) => (Array.isArray(list) ? list : []).filter((row) => row && typeof row.id === "string");
  return { settings, history: rows(data.history), meals: rows(data.meals) };
}

function newer(candidate, current, field) {
  return !current || String(candidate[field] ?? "") >= String(current[field] ?? "");
}

/** Keep every record from both sides. When both have the same one, the later copy wins. */
export function mergeSnapshots(local, incoming) {
  const settings = { ...(local?.settings ?? {}) };
  for (const [key, row] of Object.entries(incoming?.settings ?? {})) {
    if (newer(row, settings[key], "updatedAt")) settings[key] = row;
  }

  const mergeRows = (left, right) => {
    const byId = new Map();
    for (const row of [...(left ?? []), ...(right ?? [])]) {
      if (newer(row, byId.get(row.id), "createdAt")) byId.set(row.id, row);
    }
    return [...byId.values()];
  };

  return {
    settings,
    history: mergeRows(local?.history, incoming?.history),
    meals: mergeRows(local?.meals, incoming?.meals),
  };
}
