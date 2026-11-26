/**
 * Daily goals: which goals applied on a given day, and whether a day met them.
 */

/**
 * Goals in effect on a day. The log maps "YYYY-MM-DD" to the goals last saved
 * that day; a day uses the latest entry on or before it, else the fallback.
 */
export function goalsOnDay(log, day, fallback = null) {
  const days = Object.keys(log ?? {}).filter((key) => key <= day).sort();
  return days.length ? log[days[days.length - 1]] : fallback;
}

/**
 * A day's goal is reached when calories land within 10% of the goal and
 * protein is at least 90% of its goal. Carbs and fat follow from calories.
 */
export const GOAL_TOLERANCE = 0.1;

export function goalReached(goals, meals) {
  const used = { calories: 0, protein: 0 };
  for (const meal of meals ?? []) {
    used.calories += Number(meal.calories) || 0;
    used.protein += Number(meal.protein) || 0;
  }
  const caloriesOk = Math.abs(used.calories - goals.calories) <= goals.calories * GOAL_TOLERANCE;
  const proteinOk = used.protein >= goals.protein * (1 - GOAL_TOLERANCE);
  return caloriesOk && proteinOk;
}

/**
 * Rebuild past goals from saved calculations: for each local day, the last
 * calculation made that day. Used once to fill days that were never recorded.
 */
export function goalsFromHistory(history, skipDay) {
  const log = {};
  const rows = [...(history ?? [])].sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
  for (const row of rows) {
    const date = new Date(row.createdAt);
    if (Number.isNaN(date.getTime()) || row.result?.calories == null) continue;
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const dayOfMonth = String(date.getDate()).padStart(2, "0");
    const day = `${date.getFullYear()}-${month}-${dayOfMonth}`;
    if (day === skipDay) continue;
    log[day] = {
      preset: row.result.preset,
      calories: row.result.calories,
      protein: row.result.proteinG,
      carbs: row.result.carbsG,
      fat: row.result.fatG,
    };
  }
  return log;
}
