import test from "node:test";
import assert from "node:assert/strict";
import { goalReached, goalsFromHistory, goalsOnDay } from "../src/store.js";
import { DEFAULT_ORDER, NAV_SIZE, moveItem, normalizeOrder, tabsFromOrder } from "../src/nav.js";
import { linePoints, monthDays, niceMax, pathFor, stackedBars, weekDays, yTicks } from "../src/charts.js";

test("the chart covers every day of the month, or the Sunday-to-Saturday week", () => {
  const december = monthDays(new Date(2026, 11, 6));
  assert.equal(december.length, 31);
  assert.equal(december[0].getDate(), 1);
  assert.equal(monthDays(new Date(2027, 1, 10)).length, 28);
  assert.equal(monthDays(new Date(2028, 1, 10)).length, 29);

  // Dec 6 2026 is a Sunday, so its week starts that day; so does the week of Wed Dec 9.
  for (const day of [new Date(2026, 11, 6), new Date(2026, 11, 9), new Date(2026, 11, 12)]) {
    const week = weekDays(day);
    assert.equal(week.length, 7);
    assert.equal(week[0].getDay(), 0);
    assert.deepEqual([week[0].getMonth(), week[0].getDate()], [11, 6]);
    assert.deepEqual([week[6].getMonth(), week[6].getDate()], [11, 12]);
  }
  // A week can cross into the next month.
  assert.deepEqual(weekDays(new Date(2026, 11, 30)).map((day) => day.getDate()), [27, 28, 29, 30, 31, 1, 2]);
});

test("chart axes leave headroom and points land inside the plotting area", () => {
  assert.equal(niceMax(150), 175);
  assert.equal(niceMax(0), 50);
  assert.deepEqual(yTicks(100), [0, 25, 50, 75, 100]);

  const box = { left: 10, top: 10, width: 200, height: 100 };
  const points = linePoints([0, 50, 100, 500, -5], box, 100);
  assert.deepEqual(points.slice(0, 3).map((point) => [point.x, point.y]), [[10, 110], [60, 60], [110, 10]]);
  assert.equal(points[3].y, 10, "values above the top are held at the top");
  assert.equal(points[4].y, 110, "values below zero are held at the bottom");
  assert.equal(linePoints([5], box, 10)[0].x, 110, "a single point sits in the middle");
  assert.equal(pathFor(points.slice(0, 2)), "M10.0 110.0 L60.0 60.0");
});

test("stacked bars sit side by side and grow upward from the baseline", () => {
  const box = { left: 10, top: 10, width: 200, height: 100 };
  const bars = stackedBars([[20, 30], null, [0, 50]], box, 100, 0);
  assert.equal(bars.length, 3);
  assert.equal(bars[0].width, bars[1].width);
  assert.ok(bars[1].x > bars[0].x, "each day keeps its own slot");
  assert.equal(bars[1].total, null, "a future day draws nothing");
  assert.deepEqual(bars[1].segments, []);
  assert.equal(bars[0].total, 50);
  assert.deepEqual(bars[0].segments.map((segment) => [segment.y, segment.height]), [[90, 20], [60, 30]]);
  assert.equal(bars[2].segments[0].height, 0, "a zero macro adds no height");
  assert.equal(bars[2].segments[1].y, 60);
});

test("a missing day breaks the line instead of dropping it to zero", () => {
  const box = { left: 0, top: 0, width: 300, height: 100 };
  const points = linePoints([100, 50, null, null, 0, 100], box, 100);
  assert.deepEqual(points.map((point) => point.y), [0, 50, null, null, 100, 0]);
  assert.equal(points[2].x, 120, "the gap still takes up its place on the x axis");
  assert.equal(pathFor(points), "M0.0 0.0 L60.0 50.0 M240.0 100.0 L300.0 0.0", "the line restarts after the gap");
  assert.equal(pathFor(linePoints([null, null], box, 100)), "", "nothing to draw when every day is missing");
});

test("the saved page order always lists every page once, and the bar shows the top four", () => {
  assert.equal(DEFAULT_ORDER.length, 7);
  assert.equal(DEFAULT_ORDER.includes("settings"), false, "Settings stays out of the list");
  assert.equal(DEFAULT_ORDER.includes("charts"), true, "Charts can be put in the bar");
  assert.deepEqual(tabsFromOrder(DEFAULT_ORDER), ["home", "train", "diet", "macros"]);

  const custom = ["home", "calendar", "diet-history", "diet", "train", "macros", "charts"];
  assert.deepEqual(normalizeOrder(custom), custom, "a full order is kept as saved");
  assert.deepEqual(tabsFromOrder(custom), ["home", "calendar", "diet-history", "diet"]);

  // Home is fixed at the top, even if an older save put it somewhere else.
  assert.deepEqual(normalizeOrder(["calendar", "home", "diet-history", "diet", "train", "macros", "charts"]), custom);

  // An older save held only the four chosen pages: they stay on top, the rest follow.
  assert.deepEqual(normalizeOrder(["home", "calendar", "diet", "macros"]), [
    "home", "calendar", "diet", "macros", "train", "charts", "diet-history",
  ]);
  // A save from before Charts existed gets it added at the end.
  assert.deepEqual(normalizeOrder(["home", "calendar", "diet-history", "diet", "train", "macros"]), custom);
  // A saved Settings entry is dropped, and the next page moves up into the bar.
  assert.deepEqual(normalizeOrder(["settings", "home", "calendar", "diet"]), [
    "home", "calendar", "diet", "train", "macros", "charts", "diet-history",
  ]);
  assert.deepEqual(normalizeOrder(["macros", "macros", "nope", "home"]).slice(0, 2), ["home", "macros"]);

  for (const bad of [undefined, null, "home", {}, []]) {
    assert.deepEqual(normalizeOrder(bad), DEFAULT_ORDER, "missing or damaged data gives the default");
  }
  assert.equal(tabsFromOrder(DEFAULT_ORDER).length, NAV_SIZE);
});

test("moving a page in the list changes only its position", () => {
  const list = ["a", "b", "c", "d"];
  assert.deepEqual(moveItem(list, 0, 2), ["b", "c", "a", "d"]);
  assert.deepEqual(moveItem(list, 3, 0), ["d", "a", "b", "c"]);
  assert.deepEqual(moveItem(list, 1, 1), list);
  assert.deepEqual(moveItem(list, 0, 9), list, "out-of-range moves change nothing");
  assert.deepEqual(list, ["a", "b", "c", "d"], "the original list is not modified");
});

test("a past day keeps the goals it ended with and never picks up later ones", () => {
  const today = { preset: "Keto", calories: 2000 };
  const log = {
    "2026-12-01": { preset: "Balanced", calories: 2200 },
    "2026-12-04": { preset: "High Protein", calories: 2400 },
  };

  assert.equal(goalsOnDay(log, "2026-12-01").preset, "Balanced");
  assert.equal(goalsOnDay(log, "2026-12-03").preset, "Balanced");
  assert.equal(goalsOnDay(log, "2026-12-04").preset, "High Protein");
  assert.equal(goalsOnDay(log, "2026-12-09").preset, "High Protein");
  assert.equal(goalsOnDay(log, "2026-11-30", today), today);
  assert.equal(goalsOnDay({}, "2026-12-03", today), today);
  assert.equal(goalsOnDay(undefined, "2026-12-03"), null);
});

test("unrecorded past days take the last calculation saved that day", () => {
  const calc = (day, hour, preset, calories) => ({
    createdAt: new Date(2026, 11, day, hour).toISOString(),
    result: { preset, calories, proteinG: 100, carbsG: 200, fatG: 60 },
  });
  const log = goalsFromHistory([
    calc(5, 18, "Keto", 2100),
    calc(5, 9, "Balanced", 2000),
    calc(6, 10, "Low Fat", 2300),
    { createdAt: new Date(2026, 11, 4, 9).toISOString(), result: {} },
  ], "2026-12-06");

  assert.deepEqual(Object.keys(log), ["2026-12-05"]);
  assert.equal(log["2026-12-05"].preset, "Keto");
  assert.equal(log["2026-12-05"].protein, 100);
});

test("a day reaches its goal with calories within 10% and protein at 90% or more", () => {
  const goals = { calories: 2000, protein: 150 };
  const meal = (calories, protein) => [{ calories, protein }];

  assert.equal(goalReached(goals, meal(2000, 150)), true);
  assert.equal(goalReached(goals, meal(1800, 135)), true);
  assert.equal(goalReached(goals, meal(2200, 200)), true);
  assert.equal(goalReached(goals, meal(1799, 150)), false);
  assert.equal(goalReached(goals, meal(2201, 150)), false);
  assert.equal(goalReached(goals, meal(2000, 134)), false);
  assert.equal(goalReached(goals, [{ calories: 1000, protein: 70 }, { calories: 1000, protein: 70 }]), true);
  assert.equal(goalReached(goals, undefined), false);
});
