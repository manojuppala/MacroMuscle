/**
 * Calorie and macronutrient estimation.
 *
 * BMR uses Mifflin-St Jeor or Katch-McArdle. TDEE is BMR times an activity
 * factor. Goal offsets follow the common 3,500 kcal ≈ 1 lb rule of thumb
 * (500 kcal/day per 1 lb per week). Macro grams use 4 / 4 / 9 kcal per gram.
 */

export const KCAL_PER_LB = 3500;
export const GRAMS_PER_LB = 453.59237;
export const CM_PER_INCH = 2.54;

export const ACTIVITIES = [
  { id: "bmr", label: "Basal Metabolic Rate (BMR)", factor: 1, hint: "Calories at rest, with no activity added." },
  { id: "sedentary", label: "Sedentary: little or no exercise", factor: 1.2, hint: "Desk job, minimal movement." },
  { id: "light", label: "Light: exercise 1–3 times/week", factor: 1.375, hint: "Exercise: 15–30 minutes of elevated heart rate." },
  { id: "moderate", label: "Moderate: exercise 4–5 times/week", factor: 1.465, hint: "Exercise: 15–30 minutes of elevated heart rate." },
  { id: "active", label: "Active: daily exercise or intense exercise 3–4 times/week", factor: 1.55, hint: "Intense exercise: 45–120 minutes of elevated heart rate." },
  { id: "very", label: "Very Active: intense exercise 6–7 times/week", factor: 1.725, hint: "Intense exercise: 45–120 minutes of elevated heart rate." },
  { id: "extra", label: "Extra Active: very intense exercise daily, or physical job", factor: 1.9, hint: "Very intense exercise: 2+ hours of elevated heart rate." },
];

/** Weekly change in pounds. Negative means loss. */
export const GOALS = [
  { id: "maintain", label: "Maintain weight", weeklyLb: 0 },
  { id: "lose-mild", label: "Mild weight loss of 0.5 lb (0.25 kg) per week", weeklyLb: -0.5 },
  { id: "lose", label: "Weight loss of 1 lb (0.5 kg) per week", weeklyLb: -1 },
  { id: "lose-extreme", label: "Extreme weight loss of 2 lb (1 kg) per week", weeklyLb: -2 },
  { id: "gain-mild", label: "Mild weight gain of 0.5 lb (0.25 kg) per week", weeklyLb: 0.5 },
  { id: "gain", label: "Weight gain of 1 lb (0.5 kg) per week", weeklyLb: 1 },
  { id: "gain-extreme", label: "Extreme weight gain of 2 lb (1 kg) per week", weeklyLb: 2 },
];

/**
 * Preset splits. Protein / carbs / fat as fractions of calories.
 * "Balanced" is the common 30/40/30 starting point.
 */
export const PRESETS = [
  { id: "balanced", label: "Balanced", protein: 0.3, carbs: 0.4, fat: 0.3 },
  { id: "high-protein", label: "High Protein", protein: 0.4, carbs: 0.3, fat: 0.3 },
  { id: "low-carb", label: "Low Carb", protein: 0.4, carbs: 0.2, fat: 0.4 },
  { id: "low-fat", label: "Low Fat", protein: 0.3, carbs: 0.5, fat: 0.2 },
  { id: "keto", label: "Keto", protein: 0.25, carbs: 0.05, fat: 0.7 },
];

export const AGE_MIN = 15;
export const AGE_MAX = 80;
export const HEIGHT_CM_MIN = 90;
export const HEIGHT_CM_MAX = 250;
export const WEIGHT_KG_MIN = 30;
export const WEIGHT_KG_MAX = 300;
export const BODY_FAT_MIN = 3;
export const BODY_FAT_MAX = 60;

export function round(value, digits = 0) {
  const factor = 10 ** digits;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

export function lbToKg(lb) {
  return lb * 0.45359237;
}

export function kgToLb(kg) {
  return kg / 0.45359237;
}

export function feetInchesToCm(feet, inches) {
  return (Number(feet) * 12 + Number(inches)) * CM_PER_INCH;
}

export function cmToFeetInches(cm) {
  const totalInches = cm / CM_PER_INCH;
  let feet = Math.floor(totalInches / 12);
  let inches = round(totalInches - feet * 12, 1);
  if (inches >= 12) {
    feet += 1;
    inches = round(inches - 12, 1);
  }
  return { feet, inches };
}

export function findActivity(id) {
  return ACTIVITIES.find((item) => item.id === id) ?? null;
}

export function findGoal(id) {
  return GOALS.find((item) => item.id === id) ?? null;
}

export function findPreset(id) {
  return PRESETS.find((item) => item.id === id) ?? null;
}

/**
 * Mifflin-St Jeor BMR.
 * Men:   10W + 6.25H − 5A + 5
 * Women: 10W + 6.25H − 5A − 161
 * W in kg, H in cm, A in years.
 */
export function mifflinStJeor({ gender, weightKg, heightCm, age }) {
  const base = 10 * weightKg + 6.25 * heightCm - 5 * age;
  return gender === "female" ? base - 161 : base + 5;
}

/**
 * Katch-McArdle resting energy from lean body mass.
 * BMR = 370 + 21.6 × LBM(kg)
 * LBM = weight × (1 − bodyFat%)
 */
export function katchMcArdle({ weightKg, bodyFatPct }) {
  const leanKg = weightKg * (1 - bodyFatPct / 100);
  return 370 + 21.6 * leanKg;
}

export function normalizeProfile(input) {
  const units = input.units === "us" ? "us" : "metric";
  const gender = input.gender === "female" ? "female" : "male";
  const formula = input.formula === "katch" ? "katch" : "mifflin";
  const age = Number(input.age);

  let heightCm;
  let weightKg;
  if (units === "us") {
    heightCm = feetInchesToCm(input.feet, input.inches);
    weightKg = lbToKg(input.pounds);
  } else {
    heightCm = Number(input.heightCm);
    weightKg = Number(input.weightKg);
  }

  const activity = findActivity(input.activity);
  const goal = findGoal(input.goal);
  const preset = findPreset(input.preset) ?? PRESETS[0];
  const bodyFatPct = input.bodyFatPct === "" || input.bodyFatPct == null
    ? null
    : Number(input.bodyFatPct);

  const errors = [];
  if (!Number.isFinite(age) || age < AGE_MIN || age > AGE_MAX) {
    errors.push(`Age must be between ${AGE_MIN} and ${AGE_MAX}.`);
  }
  if (!Number.isFinite(heightCm) || heightCm < HEIGHT_CM_MIN || heightCm > HEIGHT_CM_MAX) {
    errors.push("Height looks out of range. Use a realistic adult height.");
  }
  if (!Number.isFinite(weightKg) || weightKg < WEIGHT_KG_MIN || weightKg > WEIGHT_KG_MAX) {
    errors.push("Weight looks out of range. Use a realistic body weight.");
  }
  if (!activity) errors.push("Choose an activity level.");
  if (!goal) errors.push("Choose a goal.");
  if (formula === "katch") {
    if (!Number.isFinite(bodyFatPct) || bodyFatPct < BODY_FAT_MIN || bodyFatPct > BODY_FAT_MAX) {
      errors.push(`Body fat must be between ${BODY_FAT_MIN}% and ${BODY_FAT_MAX}% for Katch-McArdle.`);
    }
  }

  return {
    units,
    gender,
    age,
    heightCm,
    weightKg,
    activityId: activity?.id ?? input.activity,
    goalId: goal?.id ?? input.goal,
    formula,
    bodyFatPct,
    presetId: preset.id,
    activity,
    goal,
    preset,
    errors,
  };
}

export function calculate(input) {
  const profile = normalizeProfile(input);
  if (profile.errors.length) {
    return { ok: false, errors: profile.errors, profile };
  }

  const bmr = profile.formula === "katch"
    ? katchMcArdle({ weightKg: profile.weightKg, bodyFatPct: profile.bodyFatPct })
    : mifflinStJeor(profile);

  const tdee = bmr * profile.activity.factor;
  const dailyDelta = (profile.goal.weeklyLb * KCAL_PER_LB) / 7;
  const calories = Math.max(0, tdee + dailyDelta);

  const proteinG = (calories * profile.preset.protein) / 4;
  const carbsG = (calories * profile.preset.carbs) / 4;
  const fatG = (calories * profile.preset.fat) / 9;

  const proteinPerKg = proteinG / profile.weightKg;
  const bmi = profile.weightKg / (profile.heightCm / 100) ** 2;

  return {
    ok: true,
    errors: [],
    profile,
    bmr: round(bmr),
    tdee: round(tdee),
    calories: round(calories),
    dailyDelta: round(dailyDelta),
    weeklyLb: profile.goal.weeklyLb,
    proteinG: round(proteinG),
    carbsG: round(carbsG),
    fatG: round(fatG),
    proteinPct: round(profile.preset.protein * 100),
    carbsPct: round(profile.preset.carbs * 100),
    fatPct: round(profile.preset.fat * 100),
    proteinPerKg: round(proteinPerKg, 2),
    bmi: round(bmi, 1),
    presetLabel: profile.preset.label,
  };
}

/** Ideal body-weight range from BMI 18.5–24.9, returned in the profile's units. */
export function healthyWeightRange(heightCm, units) {
  const meters = heightCm / 100;
  const minKg = 18.5 * meters * meters;
  const maxKg = 24.9 * meters * meters;
  if (units === "us") {
    return {
      min: round(kgToLb(minKg), 1),
      max: round(kgToLb(maxKg), 1),
      unit: "lb",
    };
  }
  return { min: round(minKg, 1), max: round(maxKg, 1), unit: "kg" };
}
