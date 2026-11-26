import test from "node:test";
import assert from "node:assert/strict";
import {
  calculate,
  cmToFeetInches,
  feetInchesToCm,
  healthyWeightRange,
  katchMcArdle,
  kgToLb,
  lbToKg,
  mifflinStJeor,
} from "../src/calc.js";

const metricMale = {
  units: "metric",
  gender: "male",
  age: 25,
  heightCm: 180,
  weightKg: 75,
  activity: "moderate",
  goal: "maintain",
  formula: "mifflin",
  preset: "balanced",
};

test("Mifflin-St Jeor matches the published equation", () => {
  const male = mifflinStJeor({ gender: "male", weightKg: 75, heightCm: 180, age: 25 });
  const female = mifflinStJeor({ gender: "female", weightKg: 75, heightCm: 180, age: 25 });
  assert.equal(male, 10 * 75 + 6.25 * 180 - 5 * 25 + 5);
  assert.equal(female, male - 166);
});

test("Katch-McArdle uses lean mass", () => {
  const bmr = katchMcArdle({ weightKg: 80, bodyFatPct: 20 });
  assert.equal(bmr, 370 + 21.6 * 64);
});

test("maintenance calories are BMR times the moderate activity factor", () => {
  const result = calculate(metricMale);
  assert.equal(result.ok, true);
  const bmr = 10 * 75 + 6.25 * 180 - 5 * 25 + 5;
  assert.equal(result.bmr, Math.round(bmr));
  assert.equal(result.tdee, Math.round(bmr * 1.465));
  assert.equal(result.calories, result.tdee);
  assert.equal(result.proteinG, Math.round((result.calories * 0.3) / 4));
  assert.equal(result.carbsG, Math.round((result.calories * 0.4) / 4));
  assert.equal(result.fatG, Math.round((result.calories * 0.3) / 9));
  const reconstructed = result.proteinG * 4 + result.carbsG * 4 + result.fatG * 9;
  assert.ok(Math.abs(reconstructed - result.calories) <= 8);
});

test("a 1 lb weekly loss subtracts 500 kcal from maintenance", () => {
  const maintain = calculate(metricMale);
  const loss = calculate({ ...metricMale, goal: "lose" });
  assert.equal(loss.calories, maintain.calories - 500);
  assert.equal(loss.weeklyLb, -1);
});

test("a 2 lb weekly gain adds 1000 kcal", () => {
  const maintain = calculate(metricMale);
  const gain = calculate({ ...metricMale, goal: "gain-extreme" });
  assert.equal(gain.calories, maintain.calories + 1000);
});

test("US units convert before the equation runs", () => {
  const metric = calculate({
    ...metricMale,
    heightCm: feetInchesToCm(5, 11),
    weightKg: lbToKg(165),
  });
  const us = calculate({
    units: "us",
    gender: "male",
    age: 25,
    feet: 5,
    inches: 11,
    pounds: 165,
    activity: "moderate",
    goal: "maintain",
    formula: "mifflin",
    preset: "balanced",
  });
  assert.equal(us.bmr, metric.bmr);
  assert.equal(us.calories, metric.calories);
});

test("unit helpers round-trip", () => {
  assert.ok(Math.abs(kgToLb(lbToKg(180)) - 180) < 0.001);
  const cm = feetInchesToCm(6, 1);
  const back = cmToFeetInches(cm);
  assert.equal(back.feet, 6);
  assert.equal(back.inches, 1);
});

test("high-protein preset assigns 40% of calories to protein", () => {
  const result = calculate({ ...metricMale, preset: "high-protein" });
  assert.equal(result.proteinPct, 40);
  assert.equal(result.proteinG, Math.round((result.calories * 0.4) / 4));
});

test("Katch-McArdle requires a body-fat percentage", () => {
  const missing = calculate({ ...metricMale, formula: "katch", bodyFatPct: "" });
  assert.equal(missing.ok, false);
  const result = calculate({ ...metricMale, formula: "katch", bodyFatPct: 15 });
  assert.equal(result.ok, true);
  assert.equal(result.bmr, Math.round(370 + 21.6 * 75 * 0.85));
});

test("rejects ages and sizes outside the supported range", () => {
  assert.equal(calculate({ ...metricMale, age: 10 }).ok, false);
  assert.equal(calculate({ ...metricMale, heightCm: 40 }).ok, false);
  assert.equal(calculate({ ...metricMale, weightKg: 10 }).ok, false);
  assert.equal(calculate({ ...metricMale, activity: "nope" }).ok, false);
});

test("healthy weight range uses BMI 18.5 to 24.9", () => {
  const range = healthyWeightRange(180, "metric");
  assert.equal(range.min, Math.round(18.5 * 1.8 * 1.8 * 10) / 10);
  assert.equal(range.max, Math.round(24.9 * 1.8 * 1.8 * 10) / 10);
  assert.equal(range.unit, "kg");
});
