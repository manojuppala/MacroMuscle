import {
  ACTIVITIES,
  GOALS,
  PRESETS,
  calculate,
  cmToFeetInches,
  feetInchesToCm,
  healthyWeightRange,
  kgToLb,
  lbToKg,
} from "./src/calc.js";
import {
  deleteAllData,
  deleteMeal,
  getSetting,
  importSnapshot,
  initStorage,
  listHistory,
  listMeals,
  readSnapshot,
  saveHistoryEntry,
  saveMeal,
  saveSetting,
} from "./src/storage.js";
import { signInWithGoogle, signOut, getCurrentUser } from "./src/auth.js";
import { readSnapshotFromCache } from "./src/firestore-db.js";
import QRCode from "qrcode";
import { readProfileCache, clearProfileCache, refreshProfileCache } from "./src/user-profile.js";
import { goalReached, goalsFromHistory, goalsOnDay } from "./src/store.js";
import { lastNDays, linePoints, monthDays, niceMax, pathFor, stackedBars, weekDays, yTicks } from "./src/charts.js";
import {
  DEFAULT_ORDER,
  FIXED_FIRST,
  NAV_SIZE,
  PAGES,
  moveItem,
  normalizeOrder,
  tabsFromOrder,
} from "./src/nav.js";

const appScroll = document.querySelector("#app-scroll");
const appHeader = document.querySelector(".app-header");
const yearHead = document.querySelector(".year-head");
const form = document.querySelector("#calc-form");
const results = document.querySelector("#results");
const errors = document.querySelector("#form-errors");
const status = document.querySelector("#status");
const activityHint = document.querySelector("#activity-hint");
const installBtn = document.querySelector("#install-btn");

function isoDate(date) {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function birthdayForAge(age, today = new Date()) {
  return isoDate(new Date(today.getFullYear() - age, today.getMonth(), today.getDate()));
}

function ageFromBirthday(value, today = new Date()) {
  if (!value) return null;
  const [year, month, day] = value.split("-").map(Number);
  if (!year || !month || !day) return null;
  let age = today.getFullYear() - year;
  const beforeBirthday = today.getMonth() + 1 < month || (today.getMonth() + 1 === month && today.getDate() < day);
  if (beforeBirthday) age -= 1;
  return age;
}

const DEFAULTS = {
  units: "metric",
  gender: "male",
  birthday: birthdayForAge(25),
  heightCm: 180,
  weightKg: 75,
  feet: 5,
  inches: 11,
  pounds: 165,
  activity: "moderate",
  goal: "maintain",
  formula: "mifflin",
  bodyFatPct: 20,
  preset: "balanced",
};

let profile = { ...DEFAULTS };
let deferredInstall = null;

function closePickers(except) {
  document.querySelectorAll(".picker").forEach((picker) => {
    if (picker === except) return;
    picker.querySelector(".picker-btn").setAttribute("aria-expanded", "false");
    picker.querySelector(".picker-menu").hidden = true;
  });
}

function fillPicker(name, items, selected) {
  const picker = document.querySelector(`[data-picker="${name}"]`);
  const input = picker.querySelector("input");
  const value = picker.querySelector(".picker-value");
  const menu = picker.querySelector(".picker-menu");
  const current = items.find((item) => item.id === selected) ?? items[0];
  input.value = current.id;
  value.textContent = current.label;
  menu.replaceChildren(...items.map((item) => {
    const li = document.createElement("li");
    li.setAttribute("role", "presentation");
    const option = document.createElement("button");
    option.type = "button";
    option.setAttribute("role", "option");
    option.setAttribute("aria-selected", String(item.id === current.id));
    option.textContent = item.label;
    option.addEventListener("click", () => {
      input.value = item.id;
      value.textContent = item.label;
      menu.querySelectorAll("button").forEach((button) => {
        button.setAttribute("aria-selected", String(button === option));
      });
      closePickers();
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    li.append(option);
    return li;
  }));
}

document.querySelectorAll(".picker").forEach((picker) => {
  const button = picker.querySelector(".picker-btn");
  const menu = picker.querySelector(".picker-menu");
  button.addEventListener("click", () => {
    const open = button.getAttribute("aria-expanded") === "true";
    closePickers(picker);
    button.setAttribute("aria-expanded", String(!open));
    menu.hidden = open;
  });
});

document.addEventListener("click", (event) => {
  if (!event.target.closest(".picker")) closePickers();
});

function showStatus(message) {
  status.hidden = false;
  status.textContent = message;
  window.setTimeout(() => {
    status.hidden = true;
  }, 2800);
}

const ageLine = document.querySelector("#age-line");
const birthdayBtn = document.querySelector("#birthday-btn");
const birthdayValue = document.querySelector("#birthday-value");
const birthdayPopover = document.querySelector("#birthday-popover");
const birthMonthBtn = document.querySelector("#birth-month-btn");
const birthWeekdays = document.querySelector("#birth-weekdays");
const birthGrid = document.querySelector("#birth-grid");
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
let birthView = new Date();
let birthMode = "day";

function formatBirthday(value) {
  const [year, month, day] = value.split("-").map(Number);
  if (!year || !month || !day) return "Birthday";
  return new Date(year, month - 1, day).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function setBirthday(value, close = true) {
  form.elements.birthday.value = value;
  birthdayValue.textContent = formatBirthday(value);
  showAge(value);
  const [year, month] = value.split("-").map(Number);
  if (year && month) birthView = new Date(year, month - 1, 1);
  if (close) {
    birthdayPopover.hidden = true;
    birthdayBtn.setAttribute("aria-expanded", "false");
  }
}

function birthdayOn(year, monthIndex, day) {
  const maxDay = new Date(year, monthIndex + 1, 0).getDate();
  return isoDate(new Date(year, monthIndex, Math.min(day || 1, maxDay)));
}

function renderBirthday() {
  const selected = form.elements.birthday.value;
  const [selectedYear, selectedMonth, selectedDay] = selected.split("-").map(Number);
  const today = new Date();
  birthGrid.replaceChildren();
  birthWeekdays.hidden = birthMode !== "day";
  birthGrid.className = birthMode === "day" ? "date-grid" : "date-choices";

  if (birthMode === "year") {
    const start = Math.floor(birthView.getFullYear() / 12) * 12;
    birthMonthBtn.textContent = `${start} – ${start + 11}`;
    for (let year = start; year < start + 12; year += 1) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = year;
      if (year === selectedYear) button.className = "is-selected";
      button.addEventListener("click", () => {
        setBirthday(birthdayOn(year, birthView.getMonth(), selectedDay), false);
        birthMode = "month";
        renderBirthday();
      });
      birthGrid.append(button);
    }
    return;
  }

  if (birthMode === "month") {
    birthMonthBtn.textContent = String(birthView.getFullYear());
    MONTHS.forEach((name, index) => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = name.slice(0, 3);
      if (birthView.getFullYear() === selectedYear && index + 1 === selectedMonth) button.className = "is-selected";
      button.addEventListener("click", () => {
        setBirthday(birthdayOn(birthView.getFullYear(), index, selectedDay), false);
        birthMode = "day";
        renderBirthday();
      });
      birthGrid.append(button);
    });
    return;
  }

  const year = birthView.getFullYear();
  const month = birthView.getMonth();
  birthMonthBtn.textContent = birthView.toLocaleDateString(undefined, { month: "long", year: "numeric" });
  const offset = new Date(year, month, 1).getDay();
  const days = new Date(year, month + 1, 0).getDate();
  for (let blank = 0; blank < offset; blank += 1) birthGrid.append(document.createElement("span"));
  for (let day = 1; day <= days; day += 1) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = day;
    const isSelected = year === selectedYear && month + 1 === selectedMonth && day === selectedDay;
    const isToday = year === today.getFullYear() && month === today.getMonth() && day === today.getDate();
    button.className = `${isSelected ? "is-selected" : ""} ${isToday ? "is-today" : ""}`.trim();
    button.addEventListener("click", () => setBirthday(isoDate(new Date(year, month, day))));
    birthGrid.append(button);
  }
}

birthdayBtn.addEventListener("click", () => {
  const open = birthdayBtn.getAttribute("aria-expanded") === "true";
  birthdayBtn.setAttribute("aria-expanded", String(!open));
  birthdayPopover.hidden = open;
  if (!open) {
    birthMode = "day";
    renderBirthday();
  }
});

birthMonthBtn.addEventListener("click", () => {
  birthMode = birthMode === "day" ? "month" : "year";
  renderBirthday();
});

document.querySelector("#birth-prev").addEventListener("click", () => {
  if (birthMode === "year") birthView = new Date(birthView.getFullYear() - 12, birthView.getMonth(), 1);
  else if (birthMode === "month") birthView = new Date(birthView.getFullYear() - 1, birthView.getMonth(), 1);
  else birthView = new Date(birthView.getFullYear(), birthView.getMonth() - 1, 1);
  renderBirthday();
});

document.querySelector("#birth-next").addEventListener("click", () => {
  if (birthMode === "year") birthView = new Date(birthView.getFullYear() + 12, birthView.getMonth(), 1);
  else if (birthMode === "month") birthView = new Date(birthView.getFullYear() + 1, birthView.getMonth(), 1);
  else birthView = new Date(birthView.getFullYear(), birthView.getMonth() + 1, 1);
  renderBirthday();
});

document.addEventListener("click", (event) => {
  if (!event.target.closest(".birthday-field")) {
    birthdayPopover.hidden = true;
    birthdayBtn.setAttribute("aria-expanded", "false");
  }
});

function showAge(birthday) {
  const age = ageFromBirthday(birthday);
  if (age == null || age < 0) {
    ageLine.hidden = true;
    ageLine.textContent = "";
    return;
  }
  ageLine.hidden = false;
  ageLine.textContent = `you are ${age} ${age === 1 ? "year" : "years"} old`;
}

function readForm() {
  const data = new FormData(form);
  const birthday = data.get("birthday");
  return {
    units: profile.units,
    gender: data.get("gender"),
    birthday,
    age: ageFromBirthday(birthday),
    heightCm: data.get("heightCm"),
    weightKg: data.get("weightKg"),
    feet: data.get("feet"),
    inches: data.get("inches"),
    pounds: data.get("pounds"),
    activity: data.get("activity"),
    goal: data.get("goal"),
    formula: data.get("formula"),
    bodyFatPct: data.get("bodyFatPct"),
    preset: profile.preset,
  };
}

function writeForm(next) {
  profile = { ...profile, ...next };
  if (!profile.birthday && profile.age) profile.birthday = birthdayForAge(Number(profile.age));
  if (profile.birthday) setBirthday(profile.birthday, false);
  else {
    form.elements.birthday.value = "";
    birthdayValue.textContent = "Birthday";
    showAge("");
  }
  form.elements.gender.value = profile.gender === "female" ? "female" : "male";
  document.querySelectorAll("[data-gender]").forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.gender === form.elements.gender.value));
  });
  form.elements.heightCm.value = profile.heightCm ?? "";
  form.elements.weightKg.value = profile.weightKg ?? "";
  form.elements.feet.value = profile.feet ?? "";
  form.elements.inches.value = profile.inches ?? "";
  form.elements.pounds.value = profile.pounds ?? "";
  form.elements.formula.value = profile.formula;
  form.elements.bodyFatPct.value = profile.bodyFatPct ?? "";
  fillPicker("activity", ACTIVITIES, profile.activity);
  fillPicker("goal", GOALS, profile.goal);
  document.querySelectorAll("[data-units]").forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.units === profile.units));
  });
  document.querySelector("#metric-size").classList.toggle("is-hidden", profile.units !== "metric");
  document.querySelector("#us-size").classList.toggle("is-hidden", profile.units !== "us");
  document.querySelector("#body-fat-field").classList.toggle("is-hidden", profile.formula !== "katch");
  const activity = ACTIVITIES.find((item) => item.id === profile.activity);
  activityHint.textContent = activity?.hint ?? "";
}

function convertUnits(nextUnits) {
  const current = readForm();
  if (nextUnits === current.units) return;
  if (nextUnits === "us") {
    const height = cmToFeetInches(Number(current.heightCm));
    writeForm({
      ...current,
      units: "us",
      feet: height.feet,
      inches: height.inches,
      pounds: Math.round(kgToLb(Number(current.weightKg)) * 10) / 10,
    });
  } else {
    writeForm({
      ...current,
      units: "metric",
      heightCm: Math.round(feetInchesToCm(current.feet, current.inches) * 10) / 10,
      weightKg: Math.round(lbToKg(Number(current.pounds)) * 10) / 10,
    });
  }
}

function renderResults(result) {
  const range = healthyWeightRange(result.profile.heightCm, result.profile.units);
  results.hidden = false;
  results.replaceChildren();

  const hero = document.createElement("div");
  hero.className = "calorie-hero";
  hero.innerHTML = `
    <div>
      <p class="eyebrow">${result.presetLabel}</p>
      <strong>${result.calories.toLocaleString()}</strong>
      <p>kcal / day</p>
    </div>
    <p>Maintenance ${result.tdee.toLocaleString()} kcal<br>BMR ${result.bmr.toLocaleString()} kcal</p>
  `;

  const macros = document.createElement("ul");
  macros.className = "macro-list";
  for (const item of [
    ["Protein", result.proteinG, result.proteinPct, "protein"],
    ["Carbs", result.carbsG, result.carbsPct, "carbs"],
    ["Fat", result.fatG, result.fatPct, "fat"],
  ]) {
    const li = document.createElement("li");
    li.innerHTML = `<span>${item[0]}</span><strong>${item[1]} g</strong><span>${item[2]}%</span>`;
    macros.append(li);
  }

  const bar = document.createElement("div");
  bar.className = "bar";
  bar.setAttribute("aria-hidden", "true");
  bar.innerHTML = `
    <i class="protein" style="width:${result.proteinPct}%"></i>
    <i class="carbs" style="width:${result.carbsPct}%"></i>
    <i class="fat" style="width:${result.fatPct}%"></i>
  `;

  const presets = document.createElement("div");
  presets.className = "presets";
  presets.setAttribute("role", "group");
  presets.setAttribute("aria-label", "Macro split");
  for (const preset of PRESETS) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = preset.label;
    button.setAttribute("aria-pressed", String(preset.id === profile.preset));
    button.addEventListener("click", () => {
      profile.preset = preset.id;
      const next = calculate(readForm());
      if (!next.ok) return;
      renderResults(next);
      saveSetting("profile", readForm()).catch((error) => {
        showStatus(error?.message || "Could not save your diet choice.");
      });
    });
    presets.append(button);
  }

  const stats = document.createElement("div");
  const delta = result.dailyDelta === 0 ? "No daily calorie change" : `${result.dailyDelta > 0 ? "+" : ""}${result.dailyDelta} kcal from maintenance`;
  stats.innerHTML = `
    <p class="stat-row"><span>Goal adjustment</span><span>${delta}</span></p>
    <p class="stat-row"><span>Protein per kg</span><span>${result.proteinPerKg} g/kg</span></p>
    <p class="stat-row"><span>BMI</span><span>${result.bmi}</span></p>
    <p class="stat-row"><span>Healthy weight range</span><span>${range.min}–${range.max} ${range.unit}</span></p>
  `;

  const actions = document.createElement("div");
  actions.className = "actions result-actions";

  const recalculate = document.createElement("button");
  recalculate.type = "button";
  recalculate.className = "primary";
  recalculate.textContent = "Recalculate";
  recalculate.addEventListener("click", showForm);

  const clear = document.createElement("button");
  clear.type = "button";
  clear.className = "ghost";
  clear.textContent = "Delete";
  clear.addEventListener("click", discardResults);

  actions.append(recalculate, clear);
  results.append(hero, macros, bar, presets, stats, actions);
  form.hidden = true;
  editing = false;
  hasSavedResults = true;
  setMacrosPrompt(false);
  dayTargets = {
    preset: result.presetLabel,
    calories: result.calories,
    protein: result.proteinG,
    carbs: result.carbsG,
    fat: result.fatG,
  };
  recordGoals(dayTargets);
  renderDaily();
}

let editing = false;
let hasSavedResults = false;
const homeMacros = document.querySelector("#home-macros");
const homeSplitCard = document.querySelector("#home-split-card");
const homeWorkoutCard = document.querySelector("#home-workout-card");
const homeWorkoutDay = document.querySelector("#home-workout-day");
const homeWorkoutList = document.querySelector("#home-workout-list");
const homeNoWorkouts = document.querySelector("#home-no-workouts");

const homeRestDay = document.querySelector("#home-rest-day");
const homeAddWorkoutsBtn = document.querySelector("#home-add-workouts-btn");
homeAddWorkoutsBtn.addEventListener("click", () => {
  showTab("train");
  openAddWorkouts();
});

function setMacrosPrompt(visible) {
  homeMacros.hidden = !visible;
}

function showForm() {
  editing = true;
  form.hidden = false;
  results.hidden = true;
}

async function discardResults() {
  const confirmed = await askConfirm({
    title: "Delete macros?",
    body: "Your calculated calories and macro targets will be removed.",
    confirmLabel: "Delete",
  });
  if (!confirmed) return;
  hasSavedResults = false;
  dayTargets = null;
  forgetTodaysGoals();
  renderDaily();
  editing = false;
  writeForm(DEFAULTS);
  errors.textContent = "";
  setMacrosPrompt(true);
  showForm();
  saveSetting("profile", null).catch(() => {});
}

function showSavedResults() {
  if (!editing || !hasSavedResults) return;
  editing = false;
  const result = calculate(readForm());
  if (result.ok) renderResults(result);
}

async function persist(result) {
  const snapshot = readForm();
  await Promise.all([
    saveSetting("profile", snapshot),
    saveHistoryEntry({
      profile: snapshot,
      result: {
        calories: result.calories,
        proteinG: result.proteinG,
        carbsG: result.carbsG,
        fatG: result.fatG,
        preset: result.presetLabel,
      },
    }),
  ]);
}

let foods = [];
let mealBase = null;
let mealReturn = null; // the History day the form was opened from, or null for the Diet page

const mealForm = document.querySelector("#meal-form");
const dietHome = document.querySelector("#diet-home");
const todayMeals = document.querySelector("#today-meals");
const todayEmpty = document.querySelector("#today-empty");
const todayList = document.querySelector("#today-list");
const foodInput = document.querySelector("#food-input");
const foodMenu = document.querySelector("#food-menu");

function showDietHome() {
  dietHome.hidden = false;
  todayMeals.hidden = false;
  mealForm.hidden = true;
}

function showMealForm() {
  dietHome.hidden = true;
  todayMeals.hidden = true;
  mealForm.hidden = false;
  mealForm.reset();
  setMealUnit("g");
  todayList.dataset.openId = "";
  mealBase = null;
  document.querySelector("#meal-form-title").textContent = mealReturn
    ? `Add Meal · ${mealReturn.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })}`
    : "Add Meal";
}

function leaveMealForm() {
  const day = mealReturn;
  mealReturn = null;
  if (day) showTab("diet-history", day);
  else showDietHome();
}

function setMealUnit(unit) {
  const value = unit === "pc" ? "pc" : "g";
  mealForm.elements.unit.value = value;
  mealForm.querySelectorAll("[data-meal-unit]").forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.mealUnit === value));
  });
  document.querySelector("#meal-amount-label").textContent = value === "pc" ? "Amount (pieces)" : "Amount (g)";
}

function formatAmount(meal) {
  if (meal.unit === "g") return `${meal.quantity} g`;
  if (meal.unit === "pc") return `${meal.quantity} ${Number(meal.quantity) === 1 ? "piece" : "pieces"}`;
  return String(meal.quantity);
}

function mealDay(value) {
  const date = new Date(value);
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

const homeDaily = document.querySelector("#home-daily");
let dayTargets = null;
let dayMeals = [];
let goalLog = {}; // "YYYY-MM-DD" -> goals last saved that day, so past days keep theirs

function recordGoals(targets) {
  const key = isoDate(new Date());
  const current = goalLog[key];
  if (current && Object.keys(targets).every((name) => current[name] === targets[name])) return;
  goalLog = { ...goalLog, [key]: { ...targets } };
  saveSetting("goals", goalLog).catch(() => {});
}

function forgetTodaysGoals() {
  const key = isoDate(new Date());
  if (!(key in goalLog)) return;
  goalLog = { ...goalLog };
  delete goalLog[key];
  saveSetting("goals", goalLog).catch(() => {});
}

/** Today uses the live goals; a past day uses the goals it ended with. */
function goalsForDay(date) {
  if (mealDay(date) === mealDay(new Date())) return dayTargets;
  return goalsOnDay(goalLog, isoDate(date), dayTargets);
}

function leftBadge(target, used, suffix = "", overIsFine = false) {
  const diff = Math.round((target - used) * 10) / 10;
  const over = diff < 0;
  const badge = document.createElement("small");
  badge.className = !over ? "left-badge" : overIsFine ? "left-badge is-fine" : "left-badge is-over";
  badge.textContent = ` (${Math.abs(diff).toLocaleString()}${suffix} ${over ? "over" : "left"})`;
  return badge;
}

function renderDaily() {
  homeDaily.hidden = !dayTargets;
  if (!dayTargets) return;
  const title = dayTargets.preset ? `Today · ${dayTargets.preset}` : "Today";
  homeDaily.replaceChildren(...buildDailyCard(dayTargets, dayMeals, title));
}

/** The calories and macros card: what was eaten against the daily goals. */
function buildDailyCard(targets, meals, title) {
  const used = { calories: 0, protein: 0, carbs: 0, fat: 0 };
  for (const meal of meals) {
    for (const key of Object.keys(used)) used[key] += Number(meal[key]) || 0;
  }

  const hero = document.createElement("div");
  hero.className = "calorie-hero";
  const total = document.createElement("div");
  const eyebrow = document.createElement("p");
  eyebrow.className = "eyebrow";
  eyebrow.textContent = title;
  const calories = document.createElement("strong");
  calories.append(String(Math.round(used.calories).toLocaleString()), leftBadge(targets.calories, Math.round(used.calories)));
  const unit = document.createElement("p");
  unit.textContent = "kcal eaten";
  total.append(eyebrow, calories, unit);
  const goal = document.createElement("p");
  goal.textContent = `Goal ${targets.calories.toLocaleString()} kcal`;
  hero.append(total, goal);

  const macros = document.createElement("ul");
  macros.className = "macro-list";
  for (const [label, key] of [["Protein", "protein"], ["Carbs", "carbs"], ["Fat", "fat"]]) {
    const li = document.createElement("li");
    const name = document.createElement("span");
    name.textContent = label;
    const value = document.createElement("strong");
    value.append(`${roundMacro(used[key])} g`, leftBadge(targets[key], roundMacro(used[key]), " g", key === "protein"));
    const target = document.createElement("span");
    target.textContent = `Goal ${targets[key]} g`;
    li.append(name, value, target);
    macros.append(li);
  }

  const energy = { protein: used.protein * 4, carbs: used.carbs * 4, fat: used.fat * 9 };
  const energyTotal = energy.protein + energy.carbs + energy.fat;
  const bar = document.createElement("div");
  bar.className = "bar";
  bar.setAttribute("aria-hidden", "true");
  for (const key of ["protein", "carbs", "fat"]) {
    const part = document.createElement("i");
    part.className = key;
    part.style.width = `${energyTotal ? (energy[key] / energyTotal) * 100 : 0}%`;
    bar.append(part);
  }

  return [hero, macros, bar];
}

/** Only one meal per list is expanded; the list remembers which in data-open-id. */
function setOpenMeal(list, id) {
  list.dataset.openId = id || "";
  list.querySelectorAll("li").forEach((item) => {
    const open = Boolean(id) && item.dataset.id === id;
    item.classList.toggle("is-open", open);
    item.querySelector(".meal-toggle").setAttribute("aria-expanded", String(open));
  });
}

function renderToday(meals) {
  const today = mealDay(new Date().toISOString());
  const rows = meals.filter((meal) => mealDay(meal.createdAt) === today);
  renderMealList(todayList, todayEmpty, rows);
  dayMeals = rows;
  renderDaily();
  allMeals = meals;
  renderCalendar(shownMonth);
}

function renderMealList(list, empty, rows) {
  const open = rows.some((meal) => meal.id === list.dataset.openId) ? list.dataset.openId : "";
  list.replaceChildren();
  empty.hidden = rows.length > 0;
  list.hidden = rows.length === 0;
  for (const meal of rows) {
    const item = document.createElement("li");
    item.dataset.id = meal.id;
    const copy = document.createElement("div");
    const name = document.createElement("strong");
    name.textContent = meal.food;
    const added = new Date(meal.createdAt);
    const time = document.createElement("span");
    time.className = "meal-time";
    time.textContent = Number.isNaN(added.getTime())
      ? ""
      : added.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
    const head = document.createElement("div");
    head.className = "meal-head";
    head.append(name, time);
    const detail = document.createElement("span");
    detail.textContent = `${formatAmount(meal)} · ${meal.calories} kcal`;
    const macros = document.createElement("span");
    macros.className = "meal-extra";
    [["P", meal.protein], ["C", meal.carbs], ["F", meal.fat]].forEach(([letter, value], index) => {
      if (index) macros.append(" · ");
      const key = document.createElement("b");
      key.className = "macro-key";
      key.textContent = letter;
      macros.append(key, ` ${roundMacro(value)} g`);
    });
    copy.append(head, detail, macros);

    const toggle = document.createElement("button");
    toggle.className = "meal-toggle";
    toggle.type = "button";
    toggle.setAttribute("aria-expanded", "false");
    toggle.append(foodIcon(meal.icon), copy);
    toggle.addEventListener("click", () => {
      setOpenMeal(list, list.dataset.openId === meal.id ? "" : meal.id);
    });

    const remove = document.createElement("button");
    remove.className = "icon-btn meal-delete";
    remove.type = "button";
    remove.setAttribute("aria-label", `Delete ${meal.food}`);
    remove.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16"/><path d="M9 7V5h6v2"/><path d="M7 7l1 13h8l1-13"/><path d="M10 11v5M14 11v5"/></svg>`;
    remove.addEventListener("click", () => {
      const removed = meal;
      const idx = allMeals.findIndex((m) => m.id === removed.id);
      allMeals = allMeals.filter((m) => m.id !== removed.id);
      renderToday(allMeals);
      renderDietDay(allMeals);
      deleteMeal(removed.id).catch((error) => {
        allMeals = [...allMeals.slice(0, idx), removed, ...allMeals.slice(idx)];
        renderToday(allMeals);
        renderDietDay(allMeals);
        showStatus(error.message || "Could not delete that meal.");
      });
    });

    item.append(toggle, remove);
    list.append(item);
  }
  setOpenMeal(list, open);
}

const dayLabel = document.querySelector("#day-label");
const dayPrev = document.querySelector("#day-prev");
const dayNext = document.querySelector("#day-next");
const dietDayCard = document.querySelector("#diet-day-card");
const dayList = document.querySelector("#day-list");
const dayEmpty = document.querySelector("#day-empty");
let historyDate = new Date();

function startOfDay(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

/** Diet History: one day's macros card and meals. Goals are today's goals. */
function renderDietDay(meals) {
  const key = mealDay(historyDate);
  const isToday = key === mealDay(new Date());
  const rows = meals.filter((meal) => mealDay(meal.createdAt) === key);
  dayLabel.textContent = historyDate.toLocaleDateString(undefined, {
    weekday: "short",
    month: "long",
    day: "numeric",
    year: "numeric",
  });
  dayNext.disabled = isToday;
  const goals = goalsForDay(historyDate);
  dietDayCard.hidden = !goals;
  if (goals) {
    const title = [isToday ? "Today" : "", goals.preset].filter(Boolean).join(" · ") || "Daily total";
    dietDayCard.replaceChildren(...buildDailyCard(goals, rows, title));
  }
  renderMealList(dayList, dayEmpty, rows);
}

const dayPopover = document.querySelector("#day-popover");
const pickTitle = document.querySelector("#pick-title");
const pickPrev = document.querySelector("#pick-prev");
const pickNext = document.querySelector("#pick-next");
const pickWeekdays = document.querySelector("#pick-weekdays");
const pickGrid = document.querySelector("#pick-grid");
let pickView = new Date();
let pickMode = "day";

function closeDayPicker() {
  dayPopover.hidden = true;
  dayLabel.setAttribute("aria-expanded", "false");
}

function pickerButton(text, { selected = false, today = false, disabled = false, onPick }) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = text;
  button.disabled = disabled;
  button.className = `${selected ? "is-selected" : ""} ${today ? "is-today" : ""}`.trim();
  button.addEventListener("click", onPick);
  return button;
}

/** Calendar for choosing a History day: days, then months, then years. Future dates are off. */
function renderDayPicker() {
  const now = new Date();
  const year = pickView.getFullYear();
  pickGrid.replaceChildren();
  pickWeekdays.hidden = pickMode !== "day";
  pickGrid.className = pickMode === "day" ? "date-grid" : "date-choices";

  if (pickMode === "year") {
    const start = Math.floor(year / 12) * 12;
    pickTitle.textContent = `${start} – ${start + 11}`;
    pickNext.disabled = start + 12 > now.getFullYear();
    for (let value = start; value < start + 12; value += 1) {
      pickGrid.append(pickerButton(value, {
        selected: value === historyDate.getFullYear(),
        disabled: value > now.getFullYear(),
        onPick: () => {
          pickView = new Date(value, pickView.getMonth(), 1);
          pickMode = "month";
          renderDayPicker();
        },
      }));
    }
    return;
  }

  if (pickMode === "month") {
    pickTitle.textContent = String(year);
    pickNext.disabled = year + 1 > now.getFullYear();
    MONTHS.forEach((name, index) => {
      pickGrid.append(pickerButton(name.slice(0, 3), {
        selected: year === historyDate.getFullYear() && index === historyDate.getMonth(),
        disabled: new Date(year, index, 1) > now,
        onPick: () => {
          pickView = new Date(year, index, 1);
          pickMode = "day";
          renderDayPicker();
        },
      }));
    });
    return;
  }

  const month = pickView.getMonth();
  pickTitle.textContent = pickView.toLocaleDateString(undefined, { month: "long", year: "numeric" });
  pickNext.disabled = new Date(year, month + 1, 1) > now;
  for (let blank = new Date(year, month, 1).getDay(); blank > 0; blank -= 1) {
    pickGrid.append(document.createElement("span"));
  }
  for (let day = 1; day <= new Date(year, month + 1, 0).getDate(); day += 1) {
    const date = new Date(year, month, day);
    pickGrid.append(pickerButton(day, {
      selected: mealDay(date) === mealDay(historyDate),
      today: mealDay(date) === mealDay(now),
      disabled: date > now,
      onPick: () => showDietDay(date),
    }));
  }
}

function shiftPicker(step) {
  if (pickMode === "year") pickView = new Date(pickView.getFullYear() + step * 12, pickView.getMonth(), 1);
  else if (pickMode === "month") pickView = new Date(pickView.getFullYear() + step, pickView.getMonth(), 1);
  else pickView = new Date(pickView.getFullYear(), pickView.getMonth() + step, 1);
  renderDayPicker();
}

dayLabel.addEventListener("click", () => {
  const open = !dayPopover.hidden;
  if (open) {
    closeDayPicker();
    return;
  }
  pickView = new Date(historyDate.getFullYear(), historyDate.getMonth(), 1);
  pickMode = "day";
  renderDayPicker();
  dayPopover.hidden = false;
  dayLabel.setAttribute("aria-expanded", "true");
});

pickTitle.addEventListener("click", () => {
  pickMode = pickMode === "day" ? "month" : "year";
  renderDayPicker();
});
pickPrev.addEventListener("click", () => shiftPicker(-1));
pickNext.addEventListener("click", () => shiftPicker(1));

document.addEventListener("click", (event) => {
  if (!event.target.closest(".day-head")) closeDayPicker();
});

function showDietDay(date) {
  historyDate = startOfDay(date);
  closeDayPicker();
  renderDietDay(allMeals);
  renderHistoryWorkouts();
}

function renderHistoryWorkouts() {
  const section = document.querySelector("#history-workouts");
  const emptyEl = document.querySelector("#history-workouts-empty");
  const listEl = document.querySelector("#history-workouts-list");

  const dateKey = isoDate(historyDate);
  const entries = recordedWorkouts[dateKey] ?? [];

  if (!entries.length) {
    section.hidden = true;
    return;
  }

  section.hidden = false;
  emptyEl.hidden = true;
  listEl.hidden = false;
  listEl.replaceChildren();

  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    const li = document.createElement("li");
    li.dataset.id = String(i);

    const mins = Math.floor(e.time / 60);
    const secs = (e.time % 60).toString().padStart(2, "0");

    const name = document.createElement("strong");
    name.textContent = e.exercise;
    const detail = document.createElement("span");
    detail.style.marginLeft = "auto";
    detail.textContent = isCardio(e.exercise)
      ? `${mins}:${secs} · ${e.caloriesBurnt} cal`
      : `Set ${e.set} · ${e.reps} reps · ${mins}:${secs}`;

    const toggle = document.createElement("button");
    toggle.className = "meal-toggle";
    toggle.type = "button";
    toggle.setAttribute("aria-expanded", "false");
    toggle.append(name, detail);
    toggle.addEventListener("click", () => {
      const current = listEl.dataset.openId;
      setOpenMeal(listEl, current === String(i) ? "" : String(i));
    });

    const remove = document.createElement("button");
    remove.className = "icon-btn meal-delete";
    remove.type = "button";
    remove.setAttribute("aria-label", `Delete set ${e.set} of ${e.exercise}`);
    remove.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16"/><path d="M9 7V5h6v2"/><path d="M7 7l1 13h8l1-13"/><path d="M10 11v5M14 11v5"/></svg>`;
    remove.addEventListener("click", () => {
      recordedWorkouts[dateKey] = recordedWorkouts[dateKey].filter((_, j) => j !== i);
      if (!recordedWorkouts[dateKey].length) delete recordedWorkouts[dateKey];
      saveSetting("recordedWorkouts", recordedWorkouts).catch(() => {});
      renderHistoryWorkouts();
    });

    li.append(toggle, remove);
    listEl.append(li);
  }
}

function shiftDietDay(days) {
  showDietDay(new Date(historyDate.getFullYear(), historyDate.getMonth(), historyDate.getDate() + days));
}

dayPrev.addEventListener("click", () => shiftDietDay(-1));
dayNext.addEventListener("click", () => {
  if (!dayNext.disabled) shiftDietDay(1);
});

function roundMacro(value) {
  return Math.round(value * 10) / 10;
}

function scaleMeal() {
  if (!mealBase || !mealBase.quantity) return;
  const quantity = Number(mealForm.elements.quantity.value);
  if (!Number.isFinite(quantity) || quantity < 0) return;
  const ratio = quantity / mealBase.quantity;
  mealForm.elements.calories.value = Math.round(mealBase.calories * ratio);
  mealForm.elements.protein.value = roundMacro(mealBase.protein * ratio);
  mealForm.elements.carbs.value = roundMacro(mealBase.carbs * ratio);
  mealForm.elements.fat.value = roundMacro(mealBase.fat * ratio);
}

function fillMeal(food) {
  mealBase = food.quantity ? food : null;
  setMealUnit(food.unit);
  mealForm.elements.calories.value = food.calories;
  mealForm.elements.protein.value = food.protein;
  mealForm.elements.carbs.value = food.carbs;
  mealForm.elements.fat.value = food.fat;
  if (food.quantity != null) mealForm.elements.quantity.value = food.quantity;
}

const FOOD_ICONS = {
  egg: '<path d="M12 4c2.2 0 4.4 3 4.9 6.4.5 3.6-1.4 8.6-4.9 8.6s-5.4-5-4.9-8.6C7.6 7 9.8 4 12 4z"/>',
  fruit: '<path d="M12 20a6 6 0 0 1-6-6c0-4 6-9 6-9s6 5 6 9a6 6 0 0 1-6 6z"/><path d="M12 5c1-2 3-2.5 4-2"/>',
  vegetable: '<path d="M12 21V10"/><path d="M12 14c-4 0-6-2-7-5 3 0 5 1 7 5 2-4 4-5 7-5-1 3-3 5-7 5z"/><path d="M12 10c0-3 1.5-5 4-6"/>',
  meat: '<path d="M5 13c0-4 3-7 7.5-7 3 0 4.5 1.5 5.5 3l1 4c-2 1-3 3-3 5H9c-2.2 0-4-2-4-5z"/><path d="M9 11.5h.01M13 10.5h.01"/>',
  bowl: '<path d="M6.5 4.5c.8 1.2.8 2-.2 3.2"/><path d="M11 3.2c.8 1.2.8 2-.2 3.2"/><path d="M15.5 4.5c.8 1.2.8 2-.2 3.2"/><path d="M4 11h16"/><path d="M6 11c.4 5 2.6 8 6 8s5.6-3 6-8"/>',
  glass: '<path d="M8 4h8l-1 9a3 3 0 0 1-6 0L8 4z"/><path d="M12 16v4M9 20h6"/>',
  box: '<path d="M4 8l8-4 8 4-8 4-8-4z"/><path d="M4 8v8l8 4 8-4V8"/><path d="M12 12v8"/>',
};

function foodIcon(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.innerHTML = FOOD_ICONS[name] || FOOD_ICONS.bowl;
  return svg;
}


function renderFoodMenu() {
  const query = foodInput.value.trim().toLowerCase();
  const matches = (query
    ? foods.filter((food) => food.name.toLowerCase().includes(query))
    : foods.slice(0, 12));
  foodMenu.replaceChildren();
  for (const food of matches) {
    const item = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.setAttribute("role", "option");
    const label = document.createElement("span");
    label.textContent = food.name;
    button.append(foodIcon(food.icon), label);
    button.addEventListener("mousedown", (event) => {
      event.preventDefault();
      foodInput.value = food.name;
      fillMeal(food);
      foodMenu.hidden = true;
      foodInput.setAttribute("aria-expanded", "false");
    });
    item.append(button);
    foodMenu.append(item);
  }
  foodMenu.hidden = matches.length === 0;
  foodInput.setAttribute("aria-expanded", String(!foodMenu.hidden));
}

fetch("./foods.json")
  .then((response) => response.json())
  .then((list) => {
    foods = list
      .filter((food) => food && food.name)
      .sort((a, b) => a.name.localeCompare(b.name));
  })
  .catch(() => {
    foods = [];
  });

foodInput.addEventListener("focus", renderFoodMenu);
foodInput.addEventListener("input", () => {
  mealBase = null;
  renderFoodMenu();
});
mealForm.elements.quantity.addEventListener("input", scaleMeal);
foodInput.addEventListener("blur", () => {
  foodMenu.hidden = true;
  foodInput.setAttribute("aria-expanded", "false");
});

mealForm.querySelectorAll("[data-meal-unit]").forEach((button) => {
  button.addEventListener("click", () => {
    const unit = button.dataset.mealUnit;
    if (mealBase && (mealBase.unit || "g") !== unit) mealBase = null;
    setMealUnit(unit);
  });
});

document.querySelector("#add-meal").addEventListener("click", () => {
  mealReturn = null;
  showMealForm();
});
document.querySelector("#history-add-meal").addEventListener("click", () => {
  mealReturn = startOfDay(historyDate);
  showTab("diet");
  showMealForm();
});
document.querySelector("#cancel-meal").addEventListener("click", leaveMealForm);

mealForm.addEventListener("submit", (event) => {
  event.preventDefault();
  if (!mealForm.reportValidity()) return;
  const data = new FormData(mealForm);
  const food = String(data.get("food") || "").trim();
  const known = foods.find((item) => item.name.toLowerCase() === food.toLowerCase());
  const now = new Date();
  const pastDay = mealReturn && mealDay(mealReturn) !== mealDay(now) ? mealReturn : null;
  const entry = {
    id: crypto.randomUUID(),
    createdAt: pastDay
      ? new Date(pastDay.getFullYear(), pastDay.getMonth(), pastDay.getDate(), now.getHours(), now.getMinutes()).toISOString()
      : now.toISOString(),
    food,
    quantity: Number(data.get("quantity")),
    unit: String(data.get("unit") || "g"),
    calories: Number(data.get("calories")),
    protein: Number(data.get("protein")),
    carbs: Number(data.get("carbs")),
    fat: Number(data.get("fat")),
    icon: known?.icon || "",
  };
  // Optimistically update the UI before the network write completes.
  allMeals = [entry, ...allMeals];
  renderToday(allMeals);
  renderDietDay(allMeals);
  leaveMealForm();
  saveMeal(entry).catch((error) => {
    allMeals = allMeals.filter((m) => m.id !== entry.id);
    renderToday(allMeals);
    renderDietDay(allMeals);
    showStatus(error.message || "Could not save meal.");
  });
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const input = readForm();
  const result = calculate(input);
  if (!result.ok) {
    errors.textContent = result.errors.join(" ");
    results.hidden = true;
    return;
  }
  errors.textContent = "";
  profile = input;
  renderResults(result);
  appScroll.scrollTo({ top: 0, left: 0, behavior: "smooth" });
  showStatus("Saved.");
  persist(result).catch((error) => {
    showStatus(error.message || "Could not save locally.");
  });
});

form.addEventListener("change", () => {
  const next = readForm();
  showAge(next.birthday);
  if (next.formula !== profile.formula || next.activity !== profile.activity) {
    writeForm(next);
  }
});



document.querySelectorAll("[data-units]").forEach((button) => {
  button.addEventListener("click", () => convertUnits(button.dataset.units));
});

document.querySelectorAll("[data-gender]").forEach((button) => {
  button.addEventListener("click", () => {
    profile.gender = button.dataset.gender;
    form.elements.gender.value = profile.gender;
    document.querySelectorAll("[data-gender]").forEach((item) => {
      item.setAttribute("aria-pressed", String(item === button));
    });
  });
});

document.querySelector("#clear-btn").addEventListener("click", discardResults);

const splitOptions = document.querySelector("#split-options");

const WEEK_DAYS_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

const SPLITS = [
  {
    id: "full-body",
    label: "Full Body",
    desc: "Train every major muscle group each session. Great for beginners or anyone with 3 days a week.",
    days: 3,
    schedule: ["Full Body", "Rest", "Full Body", "Rest", "Full Body", "Rest", "Rest"],
  },
  {
    id: "push-pull-legs",
    label: "Push Pull Legs",
    desc: "Group muscles by movement — push (chest, shoulders, triceps), pull (back, biceps), and legs. High frequency for intermediate lifters.",
    days: 6,
    schedule: ["Push", "Pull", "Legs", "Push", "Pull", "Legs", "Rest"],
  },
  {
    id: "upper-lower",
    label: "Upper/Lower",
    desc: "Alternate upper and lower body sessions for a solid balance of frequency and volume.",
    days: 4,
    schedule: ["Upper", "Lower", "Rest", "Upper", "Lower", "Rest", "Rest"],
  },
  {
    id: "body-part",
    label: "Body Part",
    desc: "Dedicate each session to one muscle group for maximum focus and volume. The classic bodybuilder approach.",
    days: 5,
    schedule: ["Chest", "Back", "Shoulders", "Arms", "Legs", "Rest", "Rest"],
  },
  {
    id: "custom",
    label: "Custom",
    desc: "Build your own split around your schedule, goals, and recovery needs.",
    days: null,
    schedule: null,
  },
];

const splitList = document.querySelector("#split-list");

for (const split of SPLITS) {
  const li = document.createElement("li");
  li.className = "split-item";

  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "split-option";
  btn.dataset.split = split.id;
  btn.setAttribute("aria-expanded", "false");
  btn.innerHTML = `<strong>${split.label}</strong>`;

  const detail = document.createElement("div");
  detail.className = "split-detail";
  detail.hidden = true;

  const desc = document.createElement("p");
  desc.className = "split-desc";
  desc.textContent = split.desc;
  detail.append(desc);

  if (split.schedule) {
    const daysLabel = document.createElement("p");
    daysLabel.className = "split-days-label";
    daysLabel.textContent = `${split.days} days / week`;
    detail.append(daysLabel);

    const schedule = document.createElement("ul");
    schedule.className = "split-schedule";
    split.schedule.forEach((workout, index) => {
      const row = document.createElement("li");
      const isRest = workout === "Rest";
      row.innerHTML = `<span class="split-day-name">${WEEK_DAYS_SHORT[index]}</span><span class="${isRest ? "split-rest" : "split-workout"}">${workout}</span>`;
      schedule.append(row);
    });
    detail.append(schedule);
  }

  const startBtn = document.createElement("button");
  startBtn.type = "button";
  startBtn.className = "primary split-start";
  startBtn.textContent = "Begin";
  startBtn.addEventListener("click", () => openPlanBuilder(split));
  detail.append(startBtn);

  btn.addEventListener("click", () => {
    const isOpen = btn.getAttribute("aria-expanded") === "true";
    // Close all
    splitList.querySelectorAll(".split-option").forEach((b) => b.setAttribute("aria-expanded", "false"));
    splitList.querySelectorAll(".split-detail").forEach((d) => { d.hidden = true; });
    // Open this one if it was closed
    if (!isOpen) {
      btn.setAttribute("aria-expanded", "true");
      detail.hidden = false;
    }
  });

  li.append(btn, detail);
  splitList.append(li);
}

let workoutPlan = null;
let recordedWorkouts = {};

const trainHome = document.querySelector("#train-home");
const trainDayLabel = document.querySelector("#train-day-label");
const trainEmpty = document.querySelector("#train-empty");
const trainNoWorkouts = document.querySelector("#train-no-workouts");
const trainList = document.querySelector("#train-list");
const trainActions = document.querySelector("#train-actions");
const changePlanBtn = document.querySelector("#change-plan");
const deletePlanBtn = document.querySelector("#delete-plan");

function renderHomeWorkoutCard() {
  if (!workoutPlan) { homeWorkoutCard.hidden = true; return; }
  const dayIndex = (new Date().getDay() + 6) % 7;
  const split = SPLITS.find((s) => s.id === workoutPlan.splitId);
  const dayType = split?.schedule?.[dayIndex] ?? "";
  const workouts = (workoutPlan.workouts[String(dayIndex)] ?? workoutPlan.workouts[dayIndex]) ?? [];
  const isRest = dayType === "Rest";
  homeWorkoutDay.textContent = dayType ? `Today · ${dayType}` : "Today";

  if (isRest) {
    homeRestDay.hidden = false;
    homeWorkoutList.hidden = true;
    homeNoWorkouts.hidden = true;
    homeWorkoutCard.hidden = false;
    return;
  }

  homeRestDay.hidden = true;

  if (workouts.length === 0) {
    homeWorkoutList.hidden = true;
    homeNoWorkouts.hidden = false;
    homeWorkoutCard.hidden = false;
    return;
  }

  homeNoWorkouts.hidden = true;

  const dateKey = isoDate(new Date());
  const next = workouts.find((w) =>
    (recordedWorkouts[dateKey] ?? []).filter((e) => e.exercise === w.exercise).length < w.sets
  );

  if (!next) { homeWorkoutCard.hidden = true; return; }

  const PLAY_ICON = `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M6.5 3.5a1.5 1.5 0 0 0-1.5 1.5v14a1.5 1.5 0 0 0 2.25 1.3l11-7a1.5 1.5 0 0 0 0-2.6l-11-7A1.5 1.5 0 0 0 6.5 3.5z"/></svg>`;

  homeWorkoutList.replaceChildren();
  const li = document.createElement("li");
  li.dataset.id = "0";

  const name = document.createElement("strong");
  name.textContent = next.exercise;
  const detail = document.createElement("span");
  detail.textContent = isCardio(next.exercise) ? `${next.reps} min target` : `${next.sets} sets · ${next.reps} reps`;
  const copy = document.createElement("div");
  copy.className = "workout-row";
  copy.append(name, detail);

  const toggle = document.createElement("button");
  toggle.className = "meal-toggle";
  toggle.type = "button";
  toggle.setAttribute("aria-expanded", "false");
  toggle.append(copy);

  const playBtn = document.createElement("button");
  playBtn.className = "workout-swap-btn";
  playBtn.style.right = "0";
  playBtn.type = "button";
  playBtn.setAttribute("aria-label", `Start ${next.exercise}`);
  playBtn.innerHTML = PLAY_ICON;
  playBtn.addEventListener("click", () => {
    showTab("train");
    setOpenTrainItem("0");
    trainList.querySelector('[aria-label^="Start"]')?.click();
  });

  li.classList.add("is-open");
  li.append(toggle, playBtn);
  homeWorkoutList.append(li);
  homeWorkoutList.hidden = false;
  homeNoWorkouts.hidden = true;
  homeWorkoutCard.hidden = false;
}

function renderTrainView() {
  planBuilder.hidden = true;
  homeSplitCard.hidden = Boolean(workoutPlan);
  renderHomeWorkoutCard();
  if (!workoutPlan) {
    trainHome.hidden = true;
    trainActions.hidden = true;
    splitOptions.hidden = false;
    return;
  }
  splitOptions.hidden = true;
  trainHome.hidden = false;
  trainActions.hidden = false;

  // 0=Mon … 6=Sun (JS getDay: 0=Sun, so shift by -1)
  const dayIndex = (new Date().getDay() + 6) % 7;
  const split = SPLITS.find((s) => s.id === workoutPlan.splitId);
  const dayType = split?.schedule?.[dayIndex] ?? "";
  const dayName = WEEK_DAYS_SHORT[dayIndex];
  trainDayLabel.textContent = dayType ? `Today · ${dayType}` : "Today";

  const workouts = (workoutPlan.workouts[String(dayIndex)] ?? workoutPlan.workouts[dayIndex]) ?? [];
  const isRest = dayType === "Rest";
  const isEmpty = !isRest && workouts.length === 0;
  const hasWorkouts = !isRest && workouts.length > 0;

  trainEmpty.hidden = !isRest;
  trainNoWorkouts.hidden = !isEmpty;
  trainList.hidden = !hasWorkouts;
  document.querySelector("#train-add-btn").hidden = isRest || isEmpty;
  clearWorkoutTimer();
  trainList.replaceChildren();

  for (let i = 0; i < workouts.length; i++) {
    const w = workouts[i];
    const li = document.createElement("li");
    li.dataset.id = String(i);

    const timerEl = document.createElement("p");
    timerEl.className = "workout-timer";
    timerEl.hidden = true;

    const toggle = document.createElement("button");
    toggle.className = "meal-toggle";
    toggle.type = "button";
    toggle.setAttribute("aria-expanded", "false");
    const name = document.createElement("strong");
    name.textContent = w.exercise;
    const detail = document.createElement("span");
    detail.textContent = isCardio(w.exercise) ? `${w.reps} min target` : `${w.sets} sets · ${w.reps} reps`;
    const rowEl = document.createElement("div");
    rowEl.className = "workout-row";
    rowEl.append(name, detail);
    const copy = document.createElement("div");
    copy.append(rowEl, timerEl);
    toggle.append(copy);
    toggle.addEventListener("click", () => {
      if (workoutTimer.running && workoutTimer.index !== i) return;
      setOpenTrainItem(String(i));
    });

    const playBtn = document.createElement("button");
    playBtn.className = "workout-swap-btn";
    playBtn.type = "button";
    playBtn.setAttribute("aria-label", `Start ${w.exercise}`);
    playBtn.style.right = "88px";
    const PLAY_ICON = `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M6.5 3.5a1.5 1.5 0 0 0-1.5 1.5v14a1.5 1.5 0 0 0 2.25 1.3l11-7a1.5 1.5 0 0 0 0-2.6l-11-7A1.5 1.5 0 0 0 6.5 3.5z"/></svg>`;
    const PAUSE_ICON = `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="4" width="4" height="16" rx="1" fill="currentColor"/><rect x="14" y="4" width="4" height="16" rx="1" fill="currentColor"/></svg>`;
    playBtn.innerHTML = PLAY_ICON;
    playBtn.addEventListener("click", () => {
      if (workoutTimer.index === i && workoutTimer.running) {
        const dateKey = isoDate(new Date());
        if (!recordedWorkouts[dateKey]) recordedWorkouts[dateKey] = [];
        let entry;
        if (isCardio(w.exercise)) {
          const mins = workoutTimer.elapsed / 60;
          entry = { exercise: w.exercise, set: 1, reps: Math.round(mins * 10) / 10, time: workoutTimer.elapsed, caloriesBurnt: Math.round(mins * calsPerRep(w.exercise) * 10) / 10 };
          workoutTimer.loggedSets.push(entry);
          recordedWorkouts[dateKey].push(entry);
          saveSetting("recordedWorkouts", recordedWorkouts).catch(() => {});
          pauseWorkoutTimer();
          swapBtn.disabled = false;
          removeBtn.disabled = false;
          renderTrainView();
        } else {
          entry = { exercise: w.exercise, set: workoutTimer.currentSet, reps: workoutTimer.currentReps, time: workoutTimer.elapsed, caloriesBurnt: Math.round(workoutTimer.currentReps * calsPerRep(w.exercise) * 10) / 10 };
          workoutTimer.loggedSets.push(entry);
          recordedWorkouts[dateKey].push(entry);
          saveSetting("recordedWorkouts", recordedWorkouts).catch(() => {});
          workoutTimer.currentSet++;
          workoutTimer.elapsed = 0;
          pauseWorkoutTimer();
          if (workoutTimer.currentSet > w.sets) {
            renderTrainView();
          } else {
            playBtn.innerHTML = PLAY_ICON;
            timerEl.hidden = true;
            swapBtn.disabled = false;
            removeBtn.disabled = false;
          }
        }
      } else {
        if (workoutTimer.swapBtn) workoutTimer.swapBtn.disabled = false;
        if (workoutTimer.removeBtn) workoutTimer.removeBtn.disabled = false;
        startWorkoutTimer(i, timerEl, w.sets, w.reps, w.exercise);
        workoutTimer.swapBtn = swapBtn;
        workoutTimer.removeBtn = removeBtn;
        swapBtn.disabled = true;
        removeBtn.disabled = true;
        playBtn.innerHTML = PAUSE_ICON;
        timerEl.hidden = false;
      }
    });

    const swapBtn = document.createElement("button");
    swapBtn.className = "workout-swap-btn";
    swapBtn.type = "button";
    swapBtn.setAttribute("aria-label", `Swap ${w.exercise}`);
    swapBtn.style.right = "44px";
    swapBtn.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M7 16V4m0 0L3 8m4-4l4 4"/><path d="M17 8v12m0 0l4-4m-4 4l-4-4"/></svg>`;
    const swapIdx = i;
    swapBtn.addEventListener("click", () => {
      const todayIdx = (new Date().getDay() + 6) % 7;
      openSwapModal(todayIdx, swapIdx);
    });

    const removeBtn = document.createElement("button");
    removeBtn.className = "icon-btn meal-delete";
    removeBtn.type = "button";
    removeBtn.setAttribute("aria-label", `Delete ${w.exercise}`);
    removeBtn.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16"/><path d="M9 7V5h6v2"/><path d="M7 7l1 13h8l1-13"/><path d="M10 11v5M14 11v5"/></svg>`;
    removeBtn.addEventListener("click", async () => {
      const confirmed = await askConfirm({
        title: "Remove workout?",
        body: `"${w.exercise}" will be removed from today.`,
        confirmLabel: "Remove",
      });
      if (!confirmed) return;
      const idx = (new Date().getDay() + 6) % 7;
      const updated = workoutPlan.workouts[String(idx)].filter((_, j) => j !== i);
      workoutPlan.workouts[String(idx)] = updated;
      saveSetting("workoutPlan", workoutPlan).catch(() => {});
      renderTrainView();
    });

    const dateKey = isoDate(new Date());
    const loggedCount = (recordedWorkouts[dateKey] ?? []).filter((e) => e.exercise === w.exercise).length;
    const isDone = loggedCount >= w.sets;
    if (isDone) {
      const doneEl = document.createElement("span");
      doneEl.className = "workout-done-badge";
      doneEl.textContent = "Done";
      rowEl.append(doneEl);
    } else {
      rowEl.append(playBtn, swapBtn, removeBtn);
    }
    li.append(toggle);
    trainList.append(li);
  }

  const dateKeyNext = isoDate(new Date());
  const nextIndex = workouts.findIndex((w) =>
    (recordedWorkouts[dateKeyNext] ?? []).filter((e) => e.exercise === w.exercise).length < w.sets
  );
  setOpenTrainItem(nextIndex >= 0 ? String(nextIndex) : "");
}

// ── Swap modal ─────────────────────────────────────────────────────────────

const swapModal = document.querySelector("#swap-modal");
const swapSearch = document.querySelector("#swap-search");
const swapListEl = document.querySelector("#swap-list");
const swapConfirmBtn = document.querySelector("#swap-confirm");
const swapTitle = document.querySelector("#swap-title");
let swapTarget = null;
let swapPending = null;

function openSwapModal(dayIndex, workoutIndex = null) {
  swapTarget = { dayIndex, workoutIndex };
  swapTitle.textContent = workoutIndex === null ? "Add workout" : "Swap workout";
  swapSearch.value = "";
  swapPending = null;
  swapConfirmBtn.hidden = true;
  renderSwapList("");
  swapModal.hidden = false;
  swapSearch.focus();
}

function closeSwapModal() {
  swapModal.hidden = true;
  swapTarget = null;
  swapPending = null;
}

function selectSwapExercise(exercise) {
  const existing = swapTarget.workoutIndex !== null
    ? workoutPlan.workouts[String(swapTarget.dayIndex)]?.[swapTarget.workoutIndex]
    : null;
  swapPending = isCardio(exercise)
    ? { exercise, sets: 1, reps: existing?.reps ?? 20 }
    : { exercise, sets: existing?.sets ?? 3, reps: existing?.reps ?? 10 };
  renderSwapList(swapSearch.value);
  swapConfirmBtn.hidden = false;
}

function renderSwapList(query) {
  const split = SPLITS.find((s) => s.id === workoutPlan?.splitId);
  const dayType = split?.schedule?.[swapTarget?.dayIndex] ?? "";
  const current = workoutPlan?.workouts[String(swapTarget?.dayIndex)]?.map((w) => w.exercise) ?? [];
  let exercises = exercisesForType(dayType).filter((e) => !current.includes(e));
  const trimmed = query.trim();
  if (trimmed) exercises = exercises.filter((e) => e.toLowerCase().includes(trimmed.toLowerCase()));

  swapListEl.replaceChildren();

  if (trimmed && !exercises.some((e) => e.toLowerCase() === trimmed.toLowerCase())) {
    swapListEl.append(makeSwapItem(`Add "${trimmed}"`, trimmed, "exercise-item-custom"));
  }

  for (const name of exercises) {
    swapListEl.append(makeSwapItem(name, name, ""));
  }
}

function makeSwapItem(label, exercise, extraClass) {
  const li = document.createElement("li");
  const isSelected = swapPending?.exercise === exercise;

  if (isSelected) {
    const card = document.createElement("div");
    card.className = "selected-exercise";
    const head = document.createElement("div");
    head.className = "selected-exercise-head";
    const name = document.createElement("span");
    name.className = "selected-exercise-name";
    name.textContent = exercise;
    head.append(name);
    const controls = document.createElement("div");
    controls.className = "selected-exercise-controls";
    if (isCardio(exercise)) {
      controls.append(makeStepper("Mins", swapPending.reps, 5, 180, (v) => { swapPending.reps = v; }));
    } else {
      controls.append(
        makeStepper("Sets", swapPending.sets, 1, 10, (v) => { swapPending.sets = v; }),
        makeStepper("Reps", swapPending.reps, 1, 50, (v) => { swapPending.reps = v; }),
      );
    }
    card.append(head, controls);
    li.append(card);
  } else {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `exercise-item${extraClass ? " " + extraClass : ""}`;
    btn.textContent = label;
    btn.addEventListener("click", () => selectSwapExercise(exercise));
    li.append(btn);
  }
  return li;
}

function doSwap() {
  const { dayIndex, workoutIndex } = swapTarget;
  const key = String(dayIndex);
  if (workoutIndex === null) {
    if (!workoutPlan.workouts[key]) workoutPlan.workouts[key] = [];
    workoutPlan.workouts[key].push({ exercise: swapPending.exercise, sets: swapPending.sets, reps: swapPending.reps });
  } else {
    workoutPlan.workouts[key][workoutIndex] = { ...workoutPlan.workouts[key][workoutIndex], ...swapPending };
  }
  saveSetting("workoutPlan", workoutPlan).catch(() => {});
  closeSwapModal();
  renderTrainView();
}

swapSearch.addEventListener("input", () => renderSwapList(swapSearch.value));
swapConfirmBtn.addEventListener("click", doSwap);
swapModal.addEventListener("click", (e) => { if (e.target === swapModal) closeSwapModal(); });

function setOpenTrainItem(id) {
  trainList.dataset.openId = id || "";
  trainList.querySelectorAll("li").forEach((item) => {
    const open = Boolean(id) && item.dataset.id === id;
    item.classList.toggle("is-open", open);
    item.querySelector(".meal-toggle").setAttribute("aria-expanded", String(open));
  });
}

function openAddWorkouts() {
  const dayIndex = (new Date().getDay() + 6) % 7;
  openSwapModal(dayIndex, null);
}

document.querySelector("#train-add-btn").addEventListener("click", openAddWorkouts);

document.querySelector("#add-workouts-btn").addEventListener("click", openAddWorkouts);

changePlanBtn.addEventListener("click", () => {
  if (!workoutPlan) return;
  const split = SPLITS.find((s) => s.id === workoutPlan.splitId);
  if (!split) return;
  trainHome.hidden = true;
  trainActions.hidden = true;
  openPlanBuilder(split, workoutPlan.workouts);
});

deletePlanBtn.addEventListener("click", async () => {
  const confirmed = await askConfirm({
    title: "Delete workout plan?",
    body: "Your saved split and exercises will be removed.",
    confirmLabel: "Delete",
  });
  if (!confirmed) return;
  workoutPlan = null;
  saveSetting("workoutPlan", null).catch(() => {});
  renderTrainView();
});

function showSplitOptions() {
  renderTrainView();
}

// ── Plan builder ───────────────────────────────────────────────────────────

let exerciseDb = {};

fetch("./exercises.json")
  .then((r) => r.json())
  .then((data) => { exerciseDb = data; })
  .catch(() => { exerciseDb = {}; });

function exercisesForType(type) {
  if (type && type !== "Rest") {
    const key = type.toLowerCase();
    if (exerciseDb[key]) {
      return [...new Set(exerciseDb[key].map((e) => e.name ?? e))].sort();
    }
  }
  const all = Object.values(exerciseDb).flat();
  return [...new Set(all.map((e) => e.name ?? e))].sort();
}

function calsPerRep(exercise) {
  for (const list of Object.values(exerciseDb)) {
    const found = list.find?.((e) => e.name === exercise);
    if (found) return found.calsPerRep ?? 0;
  }
  return 0;
}

function isCardio(name) {
  for (const list of Object.values(exerciseDb)) {
    const found = list.find?.((e) => e.name === name);
    if (found) return found.icon === "cardio";
  }
  return false;
}

const planBuilder = document.querySelector("#plan-builder");
const planDayTabsEl = document.querySelector("#plan-day-tabs");
const planDayBodyEl = document.querySelector(".plan-day-body");
const planSearchEl = document.querySelector("#plan-search");
const planSelectedEl = document.querySelector("#plan-selected");
const planExerciseListEl = document.querySelector("#plan-exercise-list");

let activeSplit = null;
let planDayIndex = 0;
let planWorkouts = [];

function openPlanBuilder(split, existingWorkouts) {
  activeSplit = split;
  if (existingWorkouts) {
    planWorkouts = Array.from({ length: 7 }, (_, i) => existingWorkouts[String(i)] ?? existingWorkouts[i] ?? []);
  } else {
    planWorkouts = Array.from({ length: 7 }, () => []);
  }
  planDayIndex = split.schedule ? Math.max(0, split.schedule.findIndex((d) => d !== "Rest")) : 0;
  document.querySelector("#plan-title").textContent = split.label;
  splitOptions.hidden = true;
  planBuilder.hidden = false;
  renderPlanDayTabs();
  renderPlanDayContent();
}

function closePlanBuilder() {
  planBuilder.hidden = true;
  renderTrainView();
}

document.querySelector("#plan-back").addEventListener("click", closePlanBuilder);

document.querySelector("#plan-go").addEventListener("click", () => {
  // Firestore doesn't support arrays-of-arrays, so store workouts as an object
  // keyed by day index string ("0"–"6").
  const workoutsMap = {};
  planWorkouts.forEach((exercises, i) => { workoutsMap[String(i)] = exercises; });
  workoutPlan = {
    splitId: activeSplit.id,
    splitLabel: activeSplit.label,
    workouts: workoutsMap,
  };
  saveSetting("workoutPlan", workoutPlan).catch(() => {});
  showStatus("Workout plan saved.");
  closePlanBuilder();
  renderTrainView();
});

function renderPlanDayTabs() {
  planDayTabsEl.replaceChildren();
  WEEK_DAYS_SHORT.forEach((day, i) => {
    const type = activeSplit.schedule ? activeSplit.schedule[i] : "Custom";
    const isRest = type === "Rest";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "plan-day-tab";
    btn.disabled = isRest;
    if (i === planDayIndex) btn.setAttribute("aria-current", "true");
    btn.innerHTML = `<span class="plan-day-short">${day}</span><span class="plan-day-type">${type}</span>`;
    if (!isRest) {
      btn.addEventListener("click", () => {
        planDayIndex = i;
        renderPlanDayTabs();
        renderPlanDayContent();
      });
    }
    planDayTabsEl.append(btn);
  });
}

function renderPlanDayContent() {
  planSearchEl.value = "";
  renderSelectedWorkouts();
  renderExerciseList("");
}

planSearchEl.addEventListener("input", () => renderExerciseList(planSearchEl.value));

planSearchEl.addEventListener("keydown", (e) => {
  if (e.key !== "Enter") return;
  const trimmed = planSearchEl.value.trim();
  if (!trimmed) return;
  e.preventDefault();
  const selected = new Set(planWorkouts[planDayIndex].map((w) => w.exercise));
  if (selected.has(trimmed)) return;
  planWorkouts[planDayIndex].push(isCardio(trimmed) ? { exercise: trimmed, sets: 1, reps: 20 } : { exercise: trimmed, sets: 3, reps: 10 });
  planSearchEl.value = "";
  renderSelectedWorkouts();
  renderExerciseList("");
});

function renderExerciseList(query) {
  const type = activeSplit.schedule ? activeSplit.schedule[planDayIndex] : "Custom";
  const selected = new Set(planWorkouts[planDayIndex].map((w) => w.exercise));
  let exercises = exercisesForType(type).filter((e) => !selected.has(e));
  const trimmed = query.trim();
  if (trimmed) exercises = exercises.filter((e) => e.toLowerCase().includes(trimmed.toLowerCase()));

  planExerciseListEl.replaceChildren();

  // Offer to add custom name when it doesn't match any suggestion exactly
  if (trimmed && !selected.has(trimmed) && !exercises.some((e) => e.toLowerCase() === trimmed.toLowerCase())) {
    const li = document.createElement("li");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "exercise-item exercise-item-custom";
    btn.textContent = `Add "${trimmed}"`;
    btn.addEventListener("click", () => {
      planWorkouts[planDayIndex].push(isCardio(trimmed) ? { exercise: trimmed, sets: 1, reps: 20 } : { exercise: trimmed, sets: 3, reps: 10 });
      planSearchEl.value = "";
      renderSelectedWorkouts();
      renderExerciseList("");
    });
    li.append(btn);
    planExerciseListEl.append(li);
  }

  for (const name of exercises) {
    const li = document.createElement("li");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "exercise-item";
    btn.textContent = name;
    btn.addEventListener("click", () => {
      planWorkouts[planDayIndex].push(isCardio(name) ? { exercise: name, sets: 1, reps: 20 } : { exercise: name, sets: 3, reps: 10 });
      renderSelectedWorkouts();
      renderExerciseList(planSearchEl.value);
    });
    li.append(btn);
    planExerciseListEl.append(li);
  }
}

function makeStepper(label, initial, min, max, onChange) {
  let value = initial;
  const wrap = document.createElement("div");
  wrap.className = "stepper";

  const lbl = document.createElement("span");
  lbl.className = "stepper-label";
  lbl.textContent = label;

  const dec = document.createElement("button");
  dec.type = "button";
  dec.className = "stepper-btn";
  dec.textContent = "−";

  const valEl = document.createElement("span");
  valEl.className = "stepper-value";
  valEl.textContent = String(value);

  const inc = document.createElement("button");
  inc.type = "button";
  inc.className = "stepper-btn";
  inc.textContent = "+";

  dec.addEventListener("click", () => { if (value > min) { value--; valEl.textContent = String(value); onChange(value); } });
  inc.addEventListener("click", () => { if (value < max) { value++; valEl.textContent = String(value); onChange(value); } });

  wrap.append(lbl, dec, valEl, inc);
  return wrap;
}

let workoutTimer = { index: null, elapsed: 0, running: false, intervalId: null, el: null, currentSet: 1, totalSets: 1, currentReps: 10, loggedSets: [], swapBtn: null, removeBtn: null, exercise: null };

function formatTimer(seconds) {
  const m = Math.floor(seconds / 60).toString().padStart(2, "0");
  const s = (seconds % 60).toString().padStart(2, "0");
  return `${m}:${s}`;
}

function startWorkoutTimer(index, el, totalSets, defaultReps, exercise = "") {
  if (workoutTimer.intervalId) clearInterval(workoutTimer.intervalId);
  if (workoutTimer.index !== index) {
    workoutTimer.elapsed = 0;
    workoutTimer.currentSet = 1;
    workoutTimer.currentReps = defaultReps;
    workoutTimer.totalSets = totalSets;
    workoutTimer.exercise = exercise;
  }
  workoutTimer.index = index;
  workoutTimer.el = el;
  workoutTimer.running = true;
  buildTimerUI(el);
  workoutTimer.intervalId = setInterval(() => {
    workoutTimer.elapsed++;
    const clock = workoutTimer.el?.querySelector(".timer-clock");
    if (clock) clock.textContent = formatTimer(workoutTimer.elapsed);
  }, 1000);
}

function buildTimerUI(el) {
  el.replaceChildren();

  const clock = document.createElement("span");
  clock.className = "timer-clock";
  clock.style.cssText = "font-size:1.3rem;font-weight:700;color:var(--forest);font-variant-numeric:tabular-nums;letter-spacing:0.08em;";
  clock.textContent = formatTimer(workoutTimer.elapsed);

  if (isCardio(workoutTimer.exercise ?? "")) {
    clock.style.marginLeft = "auto";
    el.append(clock);
    return;
  }

  const setLabel = document.createElement("span");
  setLabel.className = "timer-set-label";
  setLabel.textContent = `Set ${workoutTimer.currentSet}/${workoutTimer.totalSets}`;

  const repsWrap = document.createElement("div");
  repsWrap.className = "timer-reps";

  const decBtn = document.createElement("button");
  decBtn.type = "button";
  decBtn.className = "stepper-btn";
  decBtn.textContent = "−";

  const repsVal = document.createElement("span");
  repsVal.className = "stepper-value";
  repsVal.textContent = String(workoutTimer.currentReps);

  const repsLabel = document.createElement("span");
  repsLabel.className = "timer-reps-label";
  repsLabel.textContent = "reps";

  const incBtn = document.createElement("button");
  incBtn.type = "button";
  incBtn.className = "stepper-btn";
  incBtn.textContent = "+";

  decBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (workoutTimer.currentReps > 1) { workoutTimer.currentReps--; repsVal.textContent = String(workoutTimer.currentReps); }
  });
  incBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    workoutTimer.currentReps++;
    repsVal.textContent = String(workoutTimer.currentReps);
  });

  repsWrap.append(decBtn, repsVal, repsLabel, incBtn);
  el.append(setLabel, repsWrap, clock);
}

function pauseWorkoutTimer() {
  if (workoutTimer.intervalId) clearInterval(workoutTimer.intervalId);
  workoutTimer.running = false;
  workoutTimer.intervalId = null;
}

function clearWorkoutTimer() {
  pauseWorkoutTimer();
  workoutTimer = { index: null, elapsed: 0, running: false, intervalId: null, el: null, currentSet: 1, totalSets: 1, currentReps: 10, loggedSets: [], swapBtn: null, removeBtn: null, exercise: null };
}

let workoutDrag = null;

function startWorkoutDrag(event, index, handleEl) {
  if (event.button > 0) return;
  event.preventDefault();
  const sourceEl = handleEl.closest(".selected-exercise");
  const rect = sourceEl.getBoundingClientRect();

  // Placeholder holds the gap in the list while the card floats
  const placeholder = document.createElement("div");
  placeholder.className = "drag-placeholder";
  placeholder.style.height = `${rect.height}px`;
  planSelectedEl.insertBefore(placeholder, sourceEl);
  sourceEl.remove();

  // Float the card fixed over its original position, follow the finger
  sourceEl.style.cssText = `
    position: fixed;
    left: ${rect.left}px;
    top: ${rect.top}px;
    width: ${rect.width}px;
    z-index: 100;
    margin: 0;
    pointer-events: none;
    box-shadow: 0 8px 28px rgba(0,0,0,0.28);
    opacity: 0.96;
  `;
  document.body.append(sourceEl);

  handleEl.setPointerCapture(event.pointerId);
  workoutDrag = {
    pointerId: event.pointerId,
    index,
    sourceEl,
    handleEl,
    placeholder,
    offsetY: event.clientY - rect.top,
  };

  handleEl.addEventListener("pointermove", onWorkoutMove);
  handleEl.addEventListener("pointerup", onWorkoutUp);
  handleEl.addEventListener("pointercancel", onWorkoutCancel);
}

function onWorkoutMove(event) {
  if (!workoutDrag || event.pointerId !== workoutDrag.pointerId) return;
  const { sourceEl, placeholder, offsetY } = workoutDrag;

  // Track the finger
  sourceEl.style.top = `${event.clientY - offsetY}px`;

  // Find which card is under the finger (sourceEl is pointer-events:none so it's skipped)
  const el = document.elementFromPoint(event.clientX, event.clientY);
  const target = el?.closest(".selected-exercise");
  if (!target) return;

  const rect = target.getBoundingClientRect();
  const before = event.clientY < rect.top + rect.height / 2;

  // Skip if placeholder is already in the right spot
  if (before && placeholder.nextSibling === target) return;
  if (!before && target.nextSibling === placeholder) return;

  const cards = [...planSelectedEl.querySelectorAll(".selected-exercise")];

  // Cancel any in-flight transforms so getBoundingClientRect gives the natural
  // layout position, not a mid-animation visual position.
  cards.forEach((c) => { c.style.transition = "none"; c.style.transform = ""; });
  void planSelectedEl.offsetHeight; // commit cleared styles synchronously (force layout)

  // FIRST: snapshot natural positions after clearing transforms
  const firstTops = cards.map((c) => c.getBoundingClientRect().top);

  // Move placeholder — browser reflows lazily, picked up by next getBoundingClientRect
  if (before) {
    target.before(placeholder);
  } else {
    target.after(placeholder);
  }

  // INVERT: snap each card back to its pre-move position
  cards.forEach((c, i) => {
    const delta = firstTops[i] - c.getBoundingClientRect().top;
    if (Math.abs(delta) < 1) return;
    c.style.transform = `translateY(${delta}px)`;
  });
  void planSelectedEl.offsetHeight; // commit inverted transforms before animation starts

  // PLAY: animate each card from the inverted position to its natural position
  requestAnimationFrame(() => {
    cards.forEach((c) => {
      c.style.transition = "transform 0.15s ease";
      c.style.transform = "";
    });
  });
}

function onWorkoutUp(event) {
  if (!workoutDrag || event.pointerId !== workoutDrag.pointerId) return;
  const { index, placeholder } = workoutDrag;

  // Count actual cards before the placeholder to find the insertion index
  let insertAt = 0;
  for (const child of planSelectedEl.children) {
    if (child === placeholder) break;
    if (child.classList.contains("selected-exercise")) insertAt++;
  }

  endWorkoutDrag();

  if (insertAt !== index) {
    const workouts = planWorkouts[planDayIndex];
    const [item] = workouts.splice(index, 1);
    workouts.splice(index < insertAt ? insertAt - 1 : insertAt, 0, item);
  }
  renderSelectedWorkouts();
}

function onWorkoutCancel(event) {
  if (!workoutDrag || event.pointerId !== workoutDrag.pointerId) return;
  endWorkoutDrag();
  renderSelectedWorkouts();
}

function endWorkoutDrag() {
  if (!workoutDrag) return;
  const { sourceEl, placeholder, handleEl } = workoutDrag;
  placeholder.remove();
  if (document.body.contains(sourceEl)) sourceEl.remove();
  // Clear any residual FLIP transforms on remaining cards
  planSelectedEl.querySelectorAll(".selected-exercise").forEach((c) => {
    c.style.transition = "";
    c.style.transform = "";
  });
  handleEl.removeEventListener("pointermove", onWorkoutMove);
  handleEl.removeEventListener("pointerup", onWorkoutUp);
  handleEl.removeEventListener("pointercancel", onWorkoutCancel);
  workoutDrag = null;
}

function renderSelectedWorkouts() {
  planSelectedEl.replaceChildren();
  const workouts = planWorkouts[planDayIndex];
  for (let i = 0; i < workouts.length; i++) {
    const w = workouts[i];
    const card = document.createElement("div");
    card.className = "selected-exercise";

    const head = document.createElement("div");
    head.className = "selected-exercise-head";

    const handle = document.createElement("button");
    handle.type = "button";
    handle.className = "drag-handle";
    handle.setAttribute("aria-label", "Drag to reorder");
    handle.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 6h.01M8 12h.01M8 18h.01M16 6h.01M16 12h.01M16 18h.01"/></svg>`;
    const idx = i;
    handle.addEventListener("pointerdown", (e) => startWorkoutDrag(e, idx, handle));

    const name = document.createElement("span");
    name.className = "selected-exercise-name";
    name.textContent = w.exercise;

    const removeBtn = document.createElement("button");
    removeBtn.type = "button";
    removeBtn.className = "icon-btn selected-exercise-remove";
    removeBtn.setAttribute("aria-label", `Remove ${w.exercise}`);
    removeBtn.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg>`;
    removeBtn.addEventListener("click", () => {
      planWorkouts[planDayIndex].splice(idx, 1);
      renderSelectedWorkouts();
      renderExerciseList(planSearchEl.value);
    });

    head.append(handle, name, removeBtn);

    const controls = document.createElement("div");
    controls.className = "selected-exercise-controls";
    if (isCardio(w.exercise)) {
      planWorkouts[planDayIndex][idx].sets = 1;
      controls.append(makeStepper("Mins", w.reps, 5, 180, (v) => { planWorkouts[planDayIndex][idx].reps = v; }));
    } else {
      controls.append(
        makeStepper("Sets", w.sets, 1, 10, (v) => { planWorkouts[planDayIndex][idx].sets = v; }),
        makeStepper("Reps", w.reps, 1, 50, (v) => { planWorkouts[planDayIndex][idx].reps = v; }),
      );
    }

    card.append(head, controls);
    planSelectedEl.append(card);
  }
}

const TITLES = {
  home: "Home",
  train: "Train",
  diet: "Diet",
  macros: "Macros",
  charts: "Charts",
  calendar: "Calendar",
  "diet-history": "History",
  settings: "Settings",
};
const menuBtn = document.querySelector("#menu-btn");
const sideMenu = document.querySelector("#side-menu");
const menuBackdrop = document.querySelector("#menu-backdrop");

// The bottom bar shows the top pages of the list set in Settings; every page stays in the side menu.
const tabBar = document.querySelector(".tab-bar");
const navPreview = document.querySelector("#nav-preview");
const navPool    = document.querySelector("#nav-pool");
let navOrder = [...DEFAULT_ORDER];
let currentTab = "home";

// The highlight under the active tab. It slides between tabs, and follows a finger
// that is pressed on the bar and dragged across it.
const tabPill = document.createElement("span");
tabPill.className = "tab-pill";
tabPill.setAttribute("aria-hidden", "true");

function placePill(x, width) {
  tabPill.style.width = `${width}px`;
  tabPill.style.transform = `translateX(${x}px)`;
}

/** Put the highlight under the active tab. It hides when the open page isn't one of the bar's tabs. */
function movePill(animate = true) {
  const active = tabBar.querySelector('[aria-current="page"]');
  tabPill.style.opacity = active ? "1" : "0";
  if (!active) return;
  if (!animate) tabPill.style.transition = "none";
  placePill(active.offsetLeft, active.offsetWidth);
  if (!animate) {
    void tabPill.offsetWidth; // apply the jump before transitions come back
    tabPill.style.transition = "";
  }
}

function renderTabBar() {
  const buttons = tabsFromOrder(navOrder).map((id) => {
    const page = PAGES.find((item) => item.id === id);
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.tab = id;
    if (id === currentTab) button.setAttribute("aria-current", "page");
    button.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${page.icon}</svg><span>${page.label}</span>`;
    return button;
  });
  tabBar.replaceChildren(tabPill, ...buttons);
  movePill(false);
}

if (typeof ResizeObserver === "function") {
  new ResizeObserver(() => movePill(false)).observe(tabBar);
}

let tabDrag = null;
let suppressTabClick = false;

tabBar.addEventListener("pointerdown", (event) => {
  if (event.button > 0 || !event.target.closest("button")) return;
  tabDrag = { pointerId: event.pointerId, startX: event.clientX, active: false, target: null };
});

tabBar.addEventListener("pointermove", (event) => {
  if (!tabDrag || event.pointerId !== tabDrag.pointerId) return;
  if (!tabDrag.active) {
    // A tap stays a tap; only a real sideways move starts a drag.
    if (Math.abs(event.clientX - tabDrag.startX) < 8) return;
    tabDrag.active = true;
    tabBar.setPointerCapture(event.pointerId);
    tabBar.classList.add("is-dragging");
  }
  const buttons = [...tabBar.querySelectorAll("button")];
  const width = buttons[0].offsetWidth;
  const left = event.clientX - tabBar.getBoundingClientRect().left - tabBar.clientLeft - width / 2;
  const x = Math.min(Math.max(left, buttons[0].offsetLeft), buttons[buttons.length - 1].offsetLeft);
  placePill(x, width);
  tabPill.style.opacity = "1";
  // The tab the highlight is nearest to is the one that opens when the finger lifts.
  const nearest = buttons.reduce((best, button) => (
    Math.abs(button.offsetLeft - x) < Math.abs(best.offsetLeft - x) ? button : best
  ));
  tabDrag.target = nearest.dataset.tab;
  buttons.forEach((button) => button.classList.toggle("is-preview", button === nearest));
});

function endTabDrag(event, commit) {
  if (!tabDrag || event.pointerId !== tabDrag.pointerId) return;
  const { active, target } = tabDrag;
  tabDrag = null;
  if (!active) return; // a plain tap: the click handler opens the page
  tabBar.classList.remove("is-dragging");
  tabBar.querySelectorAll(".is-preview").forEach((button) => button.classList.remove("is-preview"));
  suppressTabClick = true;
  window.setTimeout(() => { suppressTabClick = false; }, 0);
  if (commit && target) showTab(target);
  else movePill();
}

tabBar.addEventListener("pointerup", (event) => endTabDrag(event, true));
tabBar.addEventListener("pointercancel", (event) => endTabDrag(event, false));
// The click that follows a drag must not open the page a second time.
tabBar.addEventListener("click", (event) => {
  if (suppressTabClick) event.stopPropagation();
}, true);

// ── Navbar customizer ─────────────────────────────────────────────────────────
// The settings panel shows a mini replica of the bottom tab bar (navPreview)
// and a pool of pages not currently in the bar (navPool). Items can be dragged
// from the pool into a nav slot, or between nav slots, to rearrange the bar.

function renderNavPreview() {
  navPreview.replaceChildren(
    ...navOrder.slice(0, NAV_SIZE).map((id, index) => {
      const page = PAGES.find((p) => p.id === id);
      const slot = document.createElement("div");
      slot.className = "nav-slot";
      slot.dataset.orderIndex = index;
      slot.dataset.id = id;
      if (id === FIXED_FIRST) {
        slot.classList.add("is-fixed");
        slot.innerHTML = `
          <span class="nav-slot-lock" aria-hidden="true">
            <svg viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>
          </span>
          <svg viewBox="0 0 24 24" aria-hidden="true">${page.icon}</svg>
          <span>${page.label}</span>`;
      } else {
        slot.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${page.icon}</svg><span>${page.label}</span>`;
        slot.addEventListener("pointerdown", (e) => startNavDrag(e, index));
      }
      return slot;
    }),
  );
}

function renderNavPool() {
  const available = navOrder.slice(NAV_SIZE);
  navPool.hidden = available.length === 0;
  navPool.replaceChildren(
    ...available.map((id, i) => {
      const page = PAGES.find((p) => p.id === id);
      const item = document.createElement("div");
      item.className = "nav-pool-item";
      item.dataset.orderIndex = NAV_SIZE + i;
      item.dataset.id = id;
      item.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${page.icon}</svg><span>${page.label}</span>`;
      item.addEventListener("pointerdown", (e) => startNavDrag(e, NAV_SIZE + i));
      return item;
    }),
  );
}

function renderNavCustomizer() {
  renderNavPreview();
  renderNavPool();
}

function saveNavOrder(order) {
  navOrder = order;
  renderTabBar();
  renderNavCustomizer();
  saveNavTabsDebounced(navOrder);
}

// ── Navbar drag — pointer-capture so touch and mouse both work ─────────────────
// Both nav slots (non-Home) and pool items are drag sources.
// Only nav slots (non-Home) are drop targets.
// On drop, the source and target positions in navOrder are swapped.

let navDrag = null;

function startNavDrag(event, orderIndex) {
  if (event.button > 0) return;
  event.preventDefault();
  const sourceEl = event.currentTarget;
  const page = PAGES.find((p) => p.id === navOrder[orderIndex]);
  const rect = sourceEl.getBoundingClientRect();

  const ghost = document.createElement("div");
  ghost.className = "nav-drag-ghost";
  ghost.style.width = `${rect.width}px`;
  ghost.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${page.icon}</svg><span>${page.label}</span>`;
  document.body.append(ghost);
  placeGhost(ghost, event.clientX, event.clientY);

  sourceEl.classList.add("is-dragging");
  sourceEl.setPointerCapture(event.pointerId);
  navDrag = { pointerId: event.pointerId, orderIndex, ghost, sourceEl, target: null };

  sourceEl.addEventListener("pointermove", onNavMove);
  sourceEl.addEventListener("pointerup", onNavUp);
  sourceEl.addEventListener("pointercancel", onNavCancel);
}

function placeGhost(ghost, x, y) {
  ghost.style.transform = `translate(calc(${x}px - 50%), calc(${y}px - 50%))`;
}

function onNavMove(event) {
  if (!navDrag || event.pointerId !== navDrag.pointerId) return;
  placeGhost(navDrag.ghost, event.clientX, event.clientY);

  // Hide ghost so elementFromPoint sees the element underneath.
  navDrag.ghost.style.visibility = "hidden";
  const el = document.elementFromPoint(event.clientX, event.clientY);
  navDrag.ghost.style.visibility = "";

  const slot = el?.closest(".nav-slot:not(.is-fixed)");
  document.querySelectorAll(".nav-slot").forEach((s) => s.classList.remove("is-target"));
  if (slot) {
    slot.classList.add("is-target");
    navDrag.target = parseInt(slot.dataset.orderIndex, 10);
  } else {
    navDrag.target = null;
  }
}

function onNavUp(event) {
  if (!navDrag || event.pointerId !== navDrag.pointerId) return;
  const { orderIndex, target } = navDrag;
  endNavDrag();
  if (target !== null && target !== orderIndex) {
    const next = [...navOrder];
    [next[orderIndex], next[target]] = [next[target], next[orderIndex]];
    saveNavOrder(next);
  } else {
    renderNavCustomizer();
  }
}

function onNavCancel(event) {
  if (!navDrag || event.pointerId !== navDrag.pointerId) return;
  endNavDrag();
  renderNavCustomizer();
}

function endNavDrag() {
  if (!navDrag) return;
  navDrag.ghost.remove();
  navDrag.sourceEl.classList.remove("is-dragging");
  document.querySelectorAll(".nav-slot").forEach((s) => s.classList.remove("is-target"));
  navDrag.sourceEl.removeEventListener("pointermove", onNavMove);
  navDrag.sourceEl.removeEventListener("pointerup", onNavUp);
  navDrag.sourceEl.removeEventListener("pointercancel", onNavCancel);
  navDrag = null;
}

renderTabBar();
renderNavCustomizer();

/** A row of options with a highlight that slides to the choice and follows a dragging finger. */
function initSegmented(root, onChange) {
  const pill = root.querySelector(".seg-pill");
  const buttons = [...root.querySelectorAll("button")];
  let drag = null;
  let suppressClick = false;

  function place(x, width) {
    pill.style.width = `${width}px`;
    pill.style.transform = `translateX(${x}px)`;
  }

  function sync(animate = true) {
    const active = buttons.find((button) => button.getAttribute("aria-checked") === "true");
    pill.style.opacity = active ? "1" : "0";
    if (!active) return;
    if (!animate) pill.style.transition = "none";
    place(active.offsetLeft, active.offsetWidth);
    if (!animate) {
      void pill.offsetWidth; // apply the jump before transitions come back
      pill.style.transition = "";
    }
  }

  function select(value, animate = true) {
    buttons.forEach((button) => button.setAttribute("aria-checked", String(button.dataset.value === value)));
    sync(animate);
  }

  function choose(value) {
    select(value);
    onChange(value);
  }

  buttons.forEach((button) => button.addEventListener("click", () => {
    if (!suppressClick) choose(button.dataset.value);
  }));

  root.addEventListener("pointerdown", (event) => {
    if (event.button > 0 || !event.target.closest("button")) return;
    drag = { pointerId: event.pointerId, startX: event.clientX, active: false, target: null };
  });

  root.addEventListener("pointermove", (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    if (!drag.active) {
      if (Math.abs(event.clientX - drag.startX) < 8) return; // a tap stays a tap
      drag.active = true;
      root.setPointerCapture(event.pointerId);
      root.classList.add("is-dragging");
    }
    const width = buttons[0].offsetWidth;
    const left = event.clientX - root.getBoundingClientRect().left - root.clientLeft - width / 2;
    const x = Math.min(Math.max(left, buttons[0].offsetLeft), buttons[buttons.length - 1].offsetLeft);
    place(x, width);
    pill.style.opacity = "1";
    const nearest = buttons.reduce((best, button) => (
      Math.abs(button.offsetLeft - x) < Math.abs(best.offsetLeft - x) ? button : best
    ));
    drag.target = nearest.dataset.value;
    buttons.forEach((button) => button.classList.toggle("is-preview", button === nearest));
  });

  function endDrag(event, commit) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const { active, target } = drag;
    drag = null;
    if (!active) return;
    root.classList.remove("is-dragging");
    buttons.forEach((button) => button.classList.remove("is-preview"));
    suppressClick = true;
    window.setTimeout(() => { suppressClick = false; }, 0);
    if (commit && target) choose(target);
    else sync();
  }

  root.addEventListener("pointerup", (event) => endDrag(event, true));
  root.addEventListener("pointercancel", (event) => endDrag(event, false));

  root.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const index = buttons.findIndex((button) => button.getAttribute("aria-checked") === "true");
    const next = buttons[index + (event.key === "ArrowRight" ? 1 : -1)];
    if (!next) return;
    choose(next.dataset.value);
    next.focus();
  });

  // The control has no size while its page is hidden, so place the highlight when it appears.
  if (typeof ResizeObserver === "function") new ResizeObserver(() => sync(false)).observe(root);

  return { select };
}

// Text size: Large, Medium or Small sets data-text-size on the page, which scales every rem size.
// Medium is the app's normal size.
const TEXT_SIZES = ["large", "medium", "small"];

function debounce(fn, ms) {
  let timer;
  return (...args) => { clearTimeout(timer); timer = setTimeout(() => fn(...args), ms); };
}

const saveTextSizeDebounced = debounce((v) => saveSetting("textSize", v).catch(() => {}), 2000);
const saveThemeDebounced    = debounce((v) => saveSetting("theme", v).catch(() => {}), 2000);
const saveNavTabsDebounced  = debounce((v) => saveSetting("navTabs", v).catch(() => {}), 2000);

function setTextSize(size) {
  const value = TEXT_SIZES.includes(size) ? size : "medium";
  if (value === "medium") delete document.documentElement.dataset.textSize;
  else document.documentElement.dataset.textSize = value;
  try {
    localStorage.setItem("macromuscle-text-size", value);
  } catch {
    // The hint only stops a flash of the wrong size at startup; the setting is saved in the app.
  }
  return value;
}

const textSizeControl = initSegmented(document.querySelector("#text-size"), (value) => {
  setTextSize(value);
  saveTextSizeDebounced(value);
});

function applyTextSize(size, animate = false) {
  textSizeControl.select(setTextSize(size), animate);
}

document.querySelector("#reset-settings").addEventListener("click", async () => {
  const confirmed = await askConfirm({
    title: "Reset settings?",
    body: "Theme, text size, and tab order will be restored to their defaults.",
    confirmLabel: "Reset",
  });
  if (!confirmed) return;
  applyTheme(false);
  saveSetting("theme", "light").catch(() => {});
  applyTextSize("medium", true);
  saveSetting("textSize", "medium").catch(() => {});
  saveNavOrder([...DEFAULT_ORDER]);
  showStatus("Settings reset.");
});

// Charts share a month/week range. Daily macros stacks protein, carbs, and fat (grams)
// for each day. Protein intake draws required protein (yellow) against actual intake (blue).
const SVG_NS = "http://www.w3.org/2000/svg";
const MACROS = [
  { key: "protein", label: "Protein", color: "#66b1ff" },
  { key: "carbs", label: "Carbs", color: "#a476f3" },
  { key: "fat", label: "Fat", color: "#71cea8" },
];
const bmiChartRoot = document.querySelector("#bmi-chart");
const bmiChartRange = document.querySelector("#bmi-chart-range");
const macrosChartRoot = document.querySelector("#macros-chart");
const macrosChartRange = document.querySelector("#macros-chart-range");
const chartRoot = document.querySelector("#protein-chart");
const chartRange = document.querySelector("#chart-range");
let chartView = "month";
let chartWidth = 0;

function chartDays(weekly) {
  const now = new Date();
  const days = weekly ? weekDays(now) : monthDays(now);
  const rangeText = weekly
    ? days.map((day) => day.toLocaleDateString(undefined, { month: "short", day: "numeric" }))
      .filter((_, index) => index === 0 || index === days.length - 1).join(" – ")
    : now.toLocaleDateString(undefined, { month: "long", year: "numeric" });
  return { now, days, rangeText, today: startOfDay(now) };
}

function renderDailyMacrosChart() {
  const now = new Date();
  const today = startOfDay(now);
  const days = lastNDays(7, now);
  const rangeText = days[0].toLocaleDateString(undefined, { month: "short", day: "numeric" }) +
    " – " + days[days.length - 1].toLocaleDateString(undefined, { month: "short", day: "numeric" });
  const mealsByDay = groupMealsByDay();
  const series = days.map((day) => {
    if (day > today) return null;
    const meals = mealsByDay.get(mealDay(day)) ?? [];
    return MACROS.map((macro) => roundMacro(
      meals.reduce((total, meal) => total + (Number(meal[macro.key]) || 0), 0),
    ));
  });
  macrosChartRange.textContent = `${rangeText} · by day, in grams`;

  const width = Math.max(macrosChartRoot.clientWidth, 280);
  const height = 260;
  const box = { left: 40, top: 14, width: width - 54, height: height - 46 };
  const peak = Math.max(0, ...series.map((segments) => (
    segments ? segments.reduce((total, value) => total + value, 0) : 0
  )));
  const max = niceMax(peak);
  const svg = svgElement("svg", {
    viewBox: `0 0 ${width} ${height}`,
    width,
    height,
    class: "chart-svg",
    role: "img",
    "aria-label": `Stacked bar chart of protein, carbs, and fat by day, ${rangeText}.`,
  });

  for (const tick of yTicks(max)) {
    const y = box.top + box.height - (tick / max) * box.height;
    svg.append(svgElement("line", { x1: box.left, x2: box.left + box.width, y1: y, y2: y, class: "chart-grid" }));
    const label = svgElement("text", { x: box.left - 8, y: y + 4, "text-anchor": "end", class: "chart-label" });
    label.textContent = String(tick);
    svg.append(label);
  }

  const bars = stackedBars(series, box, max, 10);
  days.forEach((day, index) => {
    const label = svgElement("text", {
      x: bars[index].x + bars[index].width / 2,
      y: height - 12,
      "text-anchor": "middle",
      class: "chart-label",
    });
    label.textContent = `${day.toLocaleDateString(undefined, { weekday: "short" })} ${day.getDate()}`;
    svg.append(label);
  });

  bars.forEach((bar, index) => {
    if (bar.total === null) return;
    const dayLabel = days[index].toLocaleDateString(undefined, { month: "short", day: "numeric" });
    bar.segments.forEach((segment, segmentIndex) => {
      if (segment.height <= 0) return;
      const rect = svgElement("rect", {
        x: bar.x,
        y: segment.y,
        width: bar.width,
        height: segment.height,
        fill: MACROS[segmentIndex].color,
      });
      const title = svgElement("title");
      title.textContent = `${dayLabel}: ${MACROS[segmentIndex].label} ${segment.value} g`;
      rect.append(title);
      svg.append(rect);
    });
  });
  macrosChartRoot.replaceChildren(svg);
}

function svgElement(name, attributes = {}) {
  const element = document.createElementNS(SVG_NS, name);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  return element;
}

function renderProteinChart() {
  const weekly = chartView === "week";
  const now = new Date();
  const today = startOfDay(now);
  const days = lastNDays(weekly ? 7 : 30, now);
  const rangeText = days[0].toLocaleDateString(undefined, { month: "short", day: "numeric" }) +
    " – " + days[days.length - 1].toLocaleDateString(undefined, { month: "short", day: "numeric" });
  // Required: the protein goal in effect that day, or nothing before macros are calculated.
  const required = days.map((day) => goalsForDay(day)?.protein ?? null);
  // Actual: the protein in that day's logged meals. Days still to come have no point.
  const mealsByDay = groupMealsByDay();
  const actual = days.map((day) => {
    if (day > today) return null;
    const meals = mealsByDay.get(mealDay(day)) ?? [];
    return roundMacro(meals.reduce((total, meal) => total + (Number(meal.protein) || 0), 0));
  });
  document.querySelector("#chart-note").hidden = required.some((value) => value !== null);
  chartRange.textContent = `${rangeText} · by day, in grams`;

  // Draw at the real width so one unit is one pixel and the text stays a readable size.
  chartWidth = chartRoot.clientWidth;
  const width = Math.max(chartWidth, 280);
  const height = 260;
  const box = { left: 40, top: 14, width: width - 54, height: height - 46 };
  const max = niceMax(Math.max(0, ...required.filter((value) => value !== null), ...actual.filter((value) => value !== null)));
  const svg = svgElement("svg", {
    viewBox: `0 0 ${width} ${height}`,
    width,
    height,
    class: "chart-svg",
    role: "img",
    "aria-label": `Line chart of required and actual protein by day, ${rangeText}.`,
  });

  for (const tick of yTicks(max)) {
    const y = box.top + box.height - (tick / max) * box.height;
    svg.append(svgElement("line", { x1: box.left, x2: box.left + box.width, y1: y, y2: y, class: "chart-grid" }));
    const label = svgElement("text", { x: box.left - 8, y: y + 4, "text-anchor": "end", class: "chart-label" });
    label.textContent = String(tick);
    svg.append(label);
  }

  const requiredPoints = linePoints(required, box, max);
  const actualPoints = linePoints(actual, box, max);

  days.forEach((day, index) => {
    // Weekly: label every day. Monthly (30d): label every 5th index.
    if (!weekly && index % 5 !== 0 && index !== days.length - 1) return;
    const label = svgElement("text", {
      x: actualPoints[index].x,
      y: height - 12,
      "text-anchor": "middle",
      class: "chart-label",
    });
    label.textContent = weekly
      ? `${day.toLocaleDateString(undefined, { weekday: "short" })} ${day.getDate()}`
      : day.toLocaleDateString(undefined, { month: "short", day: "numeric" });
    svg.append(label);
  });

  svg.append(svgElement("path", { d: pathFor(requiredPoints), class: "chart-line chart-required" }));
  svg.append(svgElement("path", { d: pathFor(actualPoints), class: "chart-line chart-actual" }));
  chartRoot.replaceChildren(svg);
}

function renderBmiChart() {
  const weekly = chartView === "week";
  const now = new Date();
  const today = startOfDay(now);
  const days = lastNDays(weekly ? 7 : 30, now);
  const rangeText = days[0].toLocaleDateString(undefined, { month: "short", day: "numeric" }) +
    " – " + days[days.length - 1].toLocaleDateString(undefined, { month: "short", day: "numeric" });

  // Build a lookup of ISO date → BMI from history entries (sorted desc by date).
  const bmiByDate = new Map();
  for (const entry of allHistory) {
    const key = mealDay(entry.createdAt);
    if (!bmiByDate.has(key) && entry.profile?.heightCm && entry.profile?.weightKg) {
      const heightM = entry.profile.heightCm / 100;
      bmiByDate.set(key, Math.round((entry.profile.weightKg / (heightM * heightM)) * 10) / 10);
    }
  }

  // For each day carry forward the most recent entry on or before that day.
  const sortedKeys = [...bmiByDate.keys()].sort();
  const actual = days.map((day) => {
    if (day > today) return null;
    const key = mealDay(day);
    const nearest = sortedKeys.filter((k) => k <= key).at(-1);
    return nearest != null ? bmiByDate.get(nearest) : null;
  });

  const hasData = actual.some((v) => v !== null);
  document.querySelector("#bmi-chart-note").hidden = hasData;
  bmiChartRange.textContent = `${rangeText} · monthly trend`;

  const IDEAL_BMI = 22;
  const ideal = days.map(() => IDEAL_BMI);

  const width = Math.max(bmiChartRoot.clientWidth, 280);
  const height = 260;
  const box = { left: 40, top: 14, width: width - 54, height: height - 46 };
  const max = niceMax(Math.max(IDEAL_BMI, ...actual.filter((v) => v !== null)), 5);
  const svg = svgElement("svg", {
    viewBox: `0 0 ${width} ${height}`,
    width,
    height,
    class: "chart-svg",
    role: "img",
    "aria-label": `Line chart of BMI trend for ${rangeText}.`,
  });

  for (const tick of yTicks(max)) {
    const y = box.top + box.height - (tick / max) * box.height;
    svg.append(svgElement("line", { x1: box.left, x2: box.left + box.width, y1: y, y2: y, class: "chart-grid" }));
    const label = svgElement("text", { x: box.left - 8, y: y + 4, "text-anchor": "end", class: "chart-label" });
    label.textContent = String(tick);
    svg.append(label);
  }

  const idealPoints = linePoints(ideal, box, max);
  const actualPoints = linePoints(actual, box, max);

  days.forEach((day, index) => {
    if (!weekly && index % 5 !== 0 && index !== days.length - 1) return;
    if (weekly && index !== 0 && index !== days.length - 1 && index % 2 !== 0) return;
    const label = svgElement("text", {
      x: actualPoints[index].x,
      y: height - 12,
      "text-anchor": "middle",
      class: "chart-label",
    });
    label.textContent = weekly
      ? `${day.toLocaleDateString(undefined, { weekday: "short" })} ${day.getDate()}`
      : day.toLocaleDateString(undefined, { month: "short", day: "numeric" });
    svg.append(label);
  });

  svg.append(svgElement("path", { d: pathFor(idealPoints), class: "chart-line chart-bmi-ideal" }));
  svg.append(svgElement("path", { d: pathFor(actualPoints), class: "chart-line chart-bmi-actual" }));
  bmiChartRoot.replaceChildren(svg);
}

function renderCharts() {
  renderBmiChart();
  renderDailyMacrosChart();
  renderProteinChart();
}

initSegmented(document.querySelector("#chart-view"), (value) => {
  chartView = value;
  renderCharts();
});

// Redraw when the width changes, and when the page first becomes visible.
if (typeof ResizeObserver === "function") {
  new ResizeObserver(renderBmiChart).observe(bmiChartRoot);
  new ResizeObserver(renderDailyMacrosChart).observe(macrosChartRoot);
  new ResizeObserver(() => {
    if (chartRoot.clientWidth > 0 && chartRoot.clientWidth !== chartWidth) renderProteinChart();
  }).observe(chartRoot);
}

function showTab(name, day) {
  currentTab = name;
  if (name !== "macros") showSavedResults();
  if (name === "diet") showDietHome();
  if (name === "train") showSplitOptions(false);
  document.querySelectorAll(".view").forEach((view) => {
    view.hidden = view.dataset.view !== name;
  });
  appScroll.scrollTo(0, 0);

  if (name === "charts") renderCharts();
  if (name === "calendar") openCalendar();
  if (name === "diet-history") showDietDay(day ?? new Date());
  document.querySelectorAll("[data-tab]").forEach((button) => {
    if (button.dataset.tab === name) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  });
  movePill();
  document.title = `${TITLES[name] ?? "MacroMuscle"} · MacroMuscle`;
  closeMenu();
}

function openMenu() {
  sideMenu.classList.add("is-open");
  sideMenu.setAttribute("aria-hidden", "false");
  menuBtn.setAttribute("aria-expanded", "true");
  menuBackdrop.hidden = false;
  document.body.classList.add("menu-open");
}

function closeMenu() {
  sideMenu.classList.remove("is-open");
  sideMenu.setAttribute("aria-hidden", "true");
  menuBtn.setAttribute("aria-expanded", "false");
  menuBackdrop.hidden = true;
  document.body.classList.remove("menu-open");
}

menuBtn.addEventListener("click", () => {
  if (sideMenu.classList.contains("is-open")) closeMenu();
  else openMenu();
});
document.querySelector("#menu-close").addEventListener("click", closeMenu);
menuBackdrop.addEventListener("click", closeMenu);
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") closeMenu();
});

window.addEventListener("pagehide", showSavedResults);

// The header sits outside the scrolling area, so it can't bounce with the page. To keep it
// scrolling away like before, it is moved up by the scroll distance. A pull past the top gives
// a negative scroll position, which is ignored, so the header stays put while the page bounces.
function followScroll() {
  const gap = parseFloat(getComputedStyle(appHeader).marginBottom) || 0;
  const span = appHeader.offsetTop + appHeader.offsetHeight + gap;
  const moved = Math.min(Math.max(appScroll.scrollTop, 0), span);
  appHeader.style.transform = moved ? `translateY(${-moved}px)` : "";
  // The year card (calendar tab) starts right below the header, like any other panel, and
  // is pulled up as the page scrolls until it reaches the very top, where it then stays put.
  if (yearHead) {
    const rest = parseFloat(getComputedStyle(appScroll).paddingTop) || 0;
    const minTop = appHeader.offsetTop || 0;
    yearHead.style.top = `${Math.max(minTop, rest - appScroll.scrollTop)}px`;
  }
}

// The page content starts below the header, so tell the scrolling area how tall it is.
function measureHeader() {
  const gap = parseFloat(getComputedStyle(appHeader).marginBottom) || 0;
  document.documentElement.style.setProperty("--header-h", `${appHeader.offsetHeight + gap}px`);
  followScroll();
}

// The month list starts below the year card, so tell it how tall the card is.
function measureYearHead() {
  if (!yearHead || !yearHead.offsetHeight) return;
  document.documentElement.style.setProperty("--year-head-h", `${yearHead.offsetHeight}px`);
}

appScroll.addEventListener("scroll", followScroll, { passive: true });
measureHeader();
if (typeof ResizeObserver === "function") {
  new ResizeObserver(measureHeader).observe(appHeader);
  if (yearHead) new ResizeObserver(measureYearHead).observe(yearHead);
}
// Let the keyboard scroll the page (arrow keys, space) without a click first.
appScroll.focus({ preventScroll: true });

// One listener for every [data-tab] button, so a rebuilt bottom bar keeps working.
document.addEventListener("click", (event) => {
  const button = event.target.closest("[data-tab]");
  if (button) showTab(button.dataset.tab);
});


const confirmModal = document.querySelector("#confirm-modal");
const confirmCancel = document.querySelector("#confirm-cancel");
const confirmDelete = document.querySelector("#confirm-delete");
let answerConfirm = null;

/** Show a confirmation dialog. Resolves true on confirm, false on Cancel/Escape/tap-outside. */
function askConfirm({ title, body, confirmLabel }) {
  document.querySelector("#confirm-title").textContent = title;
  document.querySelector("#confirm-text").textContent = body;
  confirmDelete.textContent = confirmLabel;
  confirmModal.hidden = false;
  confirmCancel.focus();
  return new Promise((resolve) => {
    answerConfirm = resolve;
  });
}

function askToDelete() {
  return askConfirm({
    title: "Delete all app data?",
    body: "This removes your profile, goals, meals, history, and settings from this browser. It cannot be undone.",
    confirmLabel: "Delete",
  });
}

function closeConfirm(answer) {
  if (!answerConfirm) return;
  confirmModal.hidden = true;
  answerConfirm(answer);
  answerConfirm = null;
}

confirmCancel.addEventListener("click", () => closeConfirm(false));
confirmDelete.addEventListener("click", () => closeConfirm(true));
confirmModal.addEventListener("click", (event) => {
  if (event.target === confirmModal) closeConfirm(false);
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") closeConfirm(false);
});

document.querySelector("#delete-data").addEventListener("click", async () => {
  if (!(await askToDelete())) return;
  try {
    await deleteAllData();
    showStatus("App data deleted.");
    window.setTimeout(() => window.location.reload(), 900);
  } catch (error) {
    showStatus(error?.message || "Could not delete app data.");
  }
});

// Safari on iPhone ignores the viewport's no-zoom setting, but it can be stopped here.
for (const name of ["gesturestart", "gesturechange", "gestureend"]) {
  document.addEventListener(name, (event) => event.preventDefault());
}

const installCard = document.querySelector("#install-card");
const installHelp = document.querySelector("#install-help");

const isInstalled = window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
// Safari on iPhone and iPad has no install prompt; the user adds the app from the Share menu.
const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent)
  || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

function updateInstallCard() {
  installCard.hidden = isInstalled || !(deferredInstall || isIos);
}

updateInstallCard();

window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  deferredInstall = event;
  updateInstallCard();
});

window.addEventListener("appinstalled", () => {
  deferredInstall = null;
  installCard.hidden = true;
});

installBtn.addEventListener("click", async () => {
  if (deferredInstall) {
    deferredInstall.prompt();
    await deferredInstall.userChoice;
    deferredInstall = null;
    updateInstallCard();
  } else if (isIos) {
    // Chrome on iPhone keeps its Share icon in the address bar, unlike Safari's toolbar.
    if (/crios/i.test(navigator.userAgent)) {
      document.querySelector("#install-step-share").innerHTML =
        "Tap the <strong>Share</strong> icon at the right end of the address bar.";
    }
    installHelp.hidden = false;
  }
});

function closeInstallHelp() {
  installHelp.hidden = true;
}

document.querySelector("#install-help-close").addEventListener("click", closeInstallHelp);
installHelp.addEventListener("click", (event) => {
  if (event.target === installHelp) closeInstallHelp();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") closeInstallHelp();
});

if (!window.Capacitor?.isNativePlatform?.() && "serviceWorker" in navigator) {
  // An installed app stays open in memory, so a new version would never show. When a
  // new service worker takes over an app that already had one, reload once to use it.
  const hadController = Boolean(navigator.serviceWorker.controller);
  let reloaded = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!hadController || reloaded) return;
    reloaded = true;
    window.location.reload();
  });

  navigator.serviceWorker.register("./sw.js").then((registration) => {
    // Look for a new version each time the app comes back to the foreground.
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") registration.update().catch(() => {});
    });
  }).catch(() => {
    showStatus("Offline support could not be enabled.");
  });
}

const calendarMonth = document.querySelector("#calendar-month");
const calendarGrid = document.querySelector("#calendar-grid");
let shownMonth = new Date();
let allMeals = [];
let allHistory = [];

function groupMealsByDay() {
  const byDay = new Map();
  for (const meal of allMeals) {
    const key = mealDay(meal.createdAt);
    byDay.set(key, [...(byDay.get(key) ?? []), meal]);
  }
  return byDay;
}

/** One calendar day. Past days with recorded goals are green (reached) or red (not reached). */
function dayDot(year, month, day, mealsByDay) {
  const today = new Date();
  const dot = document.createElement("span");
  const current = new Date(year, month, day);
  const isToday = mealDay(current) === mealDay(today);
  const goals = current < startOfDay(today) ? goalsOnDay(goalLog, isoDate(current), null) : null;
  const reached = goals ? goalReached(goals, mealsByDay.get(mealDay(current))) : null;
  const hasWorkout = Boolean(recordedWorkouts[isoDate(current)]?.length);
  const dayIndex = (current.getDay() + 6) % 7;
  const split = workoutPlan ? SPLITS.find((s) => s.id === workoutPlan.splitId) : null;
  const dayType = split?.schedule?.[dayIndex] ?? "";
  const firstWorkoutDate = Object.keys(recordedWorkouts).sort()[0] ?? null;
  const workoutTrackingActive = firstWorkoutDate !== null && isoDate(current) >= firstWorkoutDate;
  const workoutExpected = workoutTrackingActive && Boolean(workoutPlan && dayType && dayType !== "Rest");
  const isPast = current < startOfDay(today);
  let combined = null;
  if (isPast) {
    const mealConfigured = goals !== null;
    const mealMet = !mealConfigured || reached === true;
    const workoutOk = !workoutExpected || hasWorkout;
    const nothingConfigured = !mealConfigured && !workoutExpected;
    combined = nothingConfigured ? null : (mealMet && workoutOk ? true : false);
  }
  dot.className = ["day-dot", isToday ? "is-today" : "", combined === true ? "is-met" : "", combined === false ? "is-missed" : ""]
    .filter(Boolean)
    .join(" ");
  dot.setAttribute("role", "gridcell");
  dot.setAttribute("aria-label", `${current.toLocaleDateString(undefined, {
    month: "long",
    day: "numeric",
  })}${reached === true ? ", goal reached" : reached === false ? ", goal not reached" : ""}`);
  if (isToday) dot.setAttribute("aria-current", "date");
  return dot;
}

function renderCalendar(date) {
  const year = date.getFullYear();
  const month = date.getMonth();
  const days = new Date(year, month + 1, 0).getDate();
  const mealsByDay = groupMealsByDay();
  calendarMonth.textContent = date.toLocaleDateString(undefined, { month: "long", year: "numeric" });
  calendarGrid.replaceChildren();
  for (let blank = new Date(year, month, 1).getDay(); blank > 0; blank -= 1) {
    const spacer = document.createElement("span");
    spacer.setAttribute("aria-hidden", "true");
    calendarGrid.append(spacer);
  }
  for (let day = 1; day <= days; day += 1) {
    calendarGrid.append(dayDot(year, month, day, mealsByDay));
  }
}

document.querySelector("#calendar-prev").addEventListener("click", () => {
  shownMonth = new Date(shownMonth.getFullYear(), shownMonth.getMonth() - 1, 1);
  renderCalendar(shownMonth);
});

document.querySelector("#calendar-next").addEventListener("click", () => {
  shownMonth = new Date(shownMonth.getFullYear(), shownMonth.getMonth() + 1, 1);
  renderCalendar(shownMonth);
});

document.querySelector("#calendar-month").addEventListener("click", () => {
  shownYear = shownMonth.getFullYear();
  showTab("calendar");
});

renderCalendar(shownMonth);

const yearLabel = document.querySelector("#year-label");
const yearPrev = document.querySelector("#year-prev");
const yearNext = document.querySelector("#year-next");
const yearMonths = document.querySelector("#year-months");
let shownYear = new Date().getFullYear();

function monthGrid(year, month, mealsByDay) {
  const grid = document.createElement("div");
  grid.className = "calendar-grid";
  grid.setAttribute("role", "grid");
  const first = new Date(year, month, 1).getDay();
  const days = new Date(year, month + 1, 0).getDate();
  for (let blank = 0; blank < first; blank += 1) {
    const spacer = document.createElement("span");
    spacer.setAttribute("aria-hidden", "true");
    grid.append(spacer);
  }
  for (let day = 1; day <= days; day += 1) {
    grid.append(dayDot(year, month, day, mealsByDay));
  }
  return grid;
}

function monthCard(year, month, mealsByDay) {
  const block = document.createElement("section");
  block.className = "year-month";
  block.dataset.month = `${year}-${month}`;
  const title = document.createElement("h3");
  title.textContent = new Date(year, month, 1).toLocaleDateString(undefined, { month: "long" });
  const weekdays = document.createElement("div");
  weekdays.className = "calendar-weekdays";
  weekdays.setAttribute("aria-hidden", "true");
  for (const label of ["S", "M", "T", "W", "T", "F", "S"]) {
    const day = document.createElement("span");
    day.textContent = label;
    weekdays.append(day);
  }
  block.append(title, weekdays, monthGrid(year, month, mealsByDay));
  return block;
}

function renderYear(year) {
  const now = new Date();
  const limit = now.getMonth() === 11
    ? new Date(now.getFullYear(), 11, 1)
    : new Date(now.getFullYear(), now.getMonth() + 1, 1);
  shownYear = year;
  yearLabel.textContent = String(year);
  yearNext.disabled = year >= now.getFullYear();
  yearMonths.replaceChildren();
  const mealsByDay = groupMealsByDay();
  for (let month = 0; month < 12; month += 1) {
    if (new Date(year, month, 1) > limit) break;
    yearMonths.append(monthCard(year, month, mealsByDay));
  }
  measureYearHead();
  appScroll.scrollTo(0, 0);
  followScroll();
  if (year === now.getFullYear()) {
    requestAnimationFrame(() => {
      yearMonths.querySelector(`[data-month="${year}-${now.getMonth()}"]`)?.scrollIntoView({ block: "center" });
      followScroll();
    });
  }
}

function openCalendar() {
  renderYear(shownYear);
}

yearPrev.addEventListener("click", () => renderYear(shownYear - 1));
yearNext.addEventListener("click", () => {
  if (shownYear < new Date().getFullYear()) renderYear(shownYear + 1);
});

const darkMode = document.querySelector("#dark-mode");

function applyTheme(enabled) {
  document.documentElement.dataset.theme = enabled ? "dark" : "light";
  try {
    localStorage.setItem("macromuscle-theme", enabled ? "dark" : "light");
  } catch {
    // The hint only helps the splash match the theme; the app works without it.
  }
  darkMode.setAttribute("aria-checked", String(enabled));
  document.querySelector('meta[name="theme-color"]').content = enabled ? "#000000" : "#f2f2f7";
}

darkMode.addEventListener("click", () => {
  const enabled = darkMode.getAttribute("aria-checked") !== "true";
  applyTheme(enabled);
  saveThemeDebounced(enabled ? "dark" : "light");
});

fillPicker("activity", ACTIVITIES, DEFAULTS.activity);
fillPicker("goal", GOALS, DEFAULTS.goal);
writeForm(DEFAULTS);

/**
 * Load all app data and render the UI.
 * @param {object|null} snapshot - optional pre-fetched snapshot
 *   ({ settings, history, meals }) to avoid adapter round-trips.
 *   When null, reads from the active storage adapter.
 */
async function loadAppData(snapshot = null) {
  try {
    // Fetch everything in one round-trip when no snapshot is supplied, rather
    // than making 7 sequential individual reads that each trigger a repaint.
    if (!snapshot) snapshot = await readSnapshot();

    const get = (key) => Promise.resolve(snapshot.settings[key]?.value ?? null);
    const getHistory = () => Promise.resolve(snapshot.history);
    const getMeals = () => Promise.resolve(snapshot.meals);

    applyTheme(await get("theme") === "dark");
    applyTextSize(await get("textSize"));
    navOrder = normalizeOrder(await get("navTabs"));
    renderTabBar();
    renderNavCustomizer();

    const savedGoals = (await get("goals")) || {};
    allHistory = await getHistory();
    // Days before goals were recorded take theirs from that day's last saved calculation.
    goalLog = { ...goalsFromHistory(allHistory, isoDate(new Date())), ...savedGoals };
    if (Object.keys(goalLog).length !== Object.keys(savedGoals).length) {
      saveSetting("goals", goalLog).catch(() => {});
    }
    const saved = await get("profile");
    if (saved) {
      writeForm(saved);
      const result = calculate(saved);
      if (result.ok) renderResults(result);
      else setMacrosPrompt(true);
    } else {
      setMacrosPrompt(true);
    }
    recordedWorkouts = (await get("recordedWorkouts")) ?? {};
    const savedPlan = await get("workoutPlan");
    // Normalise: older saves used array-of-arrays; current format uses a string-keyed object.
    if (savedPlan) {
      const w = savedPlan.workouts;
      workoutPlan = {
        ...savedPlan,
        workouts: Array.isArray(w)
          ? Object.fromEntries(w.map((v, i) => [String(i), v]))
          : (w ?? {}),
      };
    } else {
      workoutPlan = null;
    }
    renderTrainView();
    renderToday(await getMeals());
  } catch (error) {
    renderToday([]);
    showStatus(error?.message || "Local storage is unavailable in this browser.");
  }
}

// ── QR code — encode the current origin so any device on the same network can scan ──
QRCode.toCanvas(document.getElementById("qr-canvas"), window.location.origin, {
  width: 164,
  margin: 1,
  color: { dark: "#1a1a1a", light: "#ffffff" },
}).catch(() => {});
document.getElementById("qr-label").textContent = "Share App";

// DOM refs used by both the cache-first pass and the Firebase refresh.
const menuLogin = document.querySelector("#menu-login");
const menuLogout = document.querySelector("#menu-logout");
const menuUser = document.querySelector("#menu-user");
const menuUserPhoto = document.querySelector("#menu-user-photo");
const menuUserName = document.querySelector("#menu-user-name");
const menuUserEmail = document.querySelector("#menu-user-email");
const proBadge = document.querySelector("#pro-badge");

/** Apply a profile object (from cache or Firebase) to the sidebar + header. */
const deleteDataSection = document.querySelector("#delete-data-section");

function applyUserCard(profile) {
  menuLogout.hidden = false;
  menuUser.hidden = false;
  menuLogin.hidden = true;
  deleteDataSection.hidden = true;
  const photoSrc = profile.photoDataURL || profile.photoURL;
  if (photoSrc) {
    menuUserPhoto.src = photoSrc;
    menuUserPhoto.alt = profile.displayName || "Profile photo";
    menuUserPhoto.hidden = false;
  } else {
    menuUserPhoto.hidden = true;
  }
  menuUserName.textContent = profile.displayName || "";
  menuUserEmail.textContent = profile.email || "";
  proBadge.hidden = profile.subscriptionType !== "pro";
}

// ── Phase 1: render from cache immediately (synchronous, zero network) ────────
const cached = readProfileCache();
if (cached) {
  applyUserCard(cached);
} else {
  // No cache yet — keep Login visible until Firebase resolves.
  menuLogin.hidden = false;
}

// ── Phase 2a: render instantly from Firestore's local IndexedDB cache ─────────
// readSnapshotFromCache() reads the Firestore SDK's own IndexedDB without
// waiting for Firebase Auth — same data, zero network, zero Auth delay.
// Falls back silently if the cache is empty (first-ever load on this device).
if (cached?.uid) {
  try {
    const snapshot = await readSnapshotFromCache(cached.uid);
    await loadAppData(snapshot);
  } catch {
    // Cache miss — first load or cache was cleared. UI stays at defaults
    // until the Firestore network read completes in Phase 2b.
  }
} else {
  // Not logged in — local db.js is empty (cleared on sign-out). Render defaults.
  await loadAppData();
}

// Register the login handler immediately so tapping Sign In works even if
// initStorage() hasn't resolved yet.
menuLogin.addEventListener("click", async () => {
  try {
    await signInWithGoogle();
    // storage.js's onAuthStateChanged fires and reloads the page automatically.
  } catch (err) {
    showStatus(err.message || "Sign-in failed.");
  }
});

// ── Phase 2b: wait for Firebase Auth, then background-refresh from Firestore ──
// initStorage() switches the adapter to cloud if the user is signed in.
// We then re-run loadAppData() to pick up any changes from other devices.
await initStorage();

const currentUser = getCurrentUser();
if (currentUser) {
  // Background-refresh from Firestore network (updates UI if remote data changed).
  loadAppData().catch(() => {});
  // Refresh profile card from Firestore.
  refreshProfileCache(currentUser).then((fresh) => {
    applyUserCard(fresh);
  }).catch(() => {});
} else {
  // Not signed in — clear any stale cache and show Login.
  clearProfileCache();
  menuLogout.hidden = true;
  menuUser.hidden = true;
  menuLogin.hidden = false;
  proBadge.hidden = true;
  deleteDataSection.hidden = false;
}

menuLogout.addEventListener("click", async () => {
  const confirmed = await askConfirm({
    title: "Sign out?",
    body: "You'll be switched to local storage. Sign back in anytime to sync your data.",
    confirmLabel: "Sign out",
  });
  if (!confirmed) return;
  try {
    // Clear profile cache first so the reload doesn't see a stale UID and
    // attempt to read from Firestore's local IndexedDB cache.
    clearProfileCache();
    // Clear local IndexedDB before signing out so no stale data remains.
    await deleteAllData();
    await signOut();
    // storage.js's onAuthStateChanged fires and reloads the page automatically.
  } catch (err) {
    showStatus(err.message || "Sign-out failed.");
  }
});

// Keep the splash up for at least 700 ms, then fade it out once the app has loaded.
window.setTimeout(() => {
  document.querySelector("#splash")?.classList.add("is-done");
}, Math.max(0, 700 - performance.now()));
