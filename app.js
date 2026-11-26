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
  listHistory,
  listMeals,
  readSnapshot,
  saveHistoryEntry,
  saveMeal,
  saveSetting,
} from "./src/db.js";
import {
  backupFileName,
  backupOverdue,
  buildBackup,
  daysSinceBackup,
  parseBackup,
} from "./src/backup.js";
import { downloadBackup, driveConfigured, uploadBackup } from "./src/drive.js";
import { goalReached, goalsFromHistory, goalsOnDay } from "./src/store.js";
import { linePoints, monthDays, niceMax, pathFor, weekDays, yTicks } from "./src/charts.js";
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

function setMacrosPrompt(visible) {
  homeMacros.hidden = !visible;
}

function showForm() {
  editing = true;
  form.hidden = false;
  results.hidden = true;
}

function discardResults() {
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
  await saveSetting("profile", snapshot);
  await saveHistoryEntry({
    profile: snapshot,
    result: {
      calories: result.calories,
      proteinG: result.proteinG,
      carbsG: result.carbsG,
      fatG: result.fatG,
      preset: result.presetLabel,
    },
  });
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

async function refreshMeals() {
  const meals = await listMeals();
  renderToday(meals);
  renderDietDay(meals);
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
    remove.addEventListener("click", async () => {
      try {
        await deleteMeal(meal.id);
        await refreshMeals();
      } catch (error) {
        showStatus(error.message || "Could not delete that meal.");
      }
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

async function showDietDay(date) {
  historyDate = startOfDay(date);
  closeDayPicker();
  try {
    renderDietDay(await listMeals());
  } catch (error) {
    renderDietDay([]);
    showStatus(error?.message || "Could not load meals.");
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

mealForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!mealForm.reportValidity()) return;
  const data = new FormData(mealForm);
  const food = String(data.get("food") || "").trim();
  const known = foods.find((item) => item.name.toLowerCase() === food.toLowerCase());
  const now = new Date();
  const pastDay = mealReturn && mealDay(mealReturn) !== mealDay(now) ? mealReturn : null;
  try {
    await saveMeal({
      createdAt: pastDay
        ? new Date(pastDay.getFullYear(), pastDay.getMonth(), pastDay.getDate(), now.getHours(), now.getMinutes()).toISOString()
        : undefined,
      food,
      quantity: Number(data.get("quantity")),
      unit: String(data.get("unit") || "g"),
      calories: Number(data.get("calories")),
      protein: Number(data.get("protein")),
      carbs: Number(data.get("carbs")),
      fat: Number(data.get("fat")),
      icon: known?.icon || "",
    });
    await refreshMeals();
    leaveMealForm();
  } catch (error) {
    showStatus(error.message || "Could not save locally.");
  }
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
  try {
    await persist(result);
    showStatus("Saved.");
  } catch (error) {
    showStatus(error.message || "Could not save locally.");
  }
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

const splitHome = document.querySelector("#split-home");
const splitOptions = document.querySelector("#split-options");

function showSplitOptions(open) {
  splitHome.hidden = open;
  splitOptions.hidden = !open;
}

document.querySelector("#split-open").addEventListener("click", () => showSplitOptions(true));
document.querySelector("#split-cancel").addEventListener("click", () => showSplitOptions(false));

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
const navList = document.querySelector("#nav-list");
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

/** The draggable list of every page. The top NAV_SIZE rows are highlighted: they are in the bar. */
function renderNavList() {
  navList.replaceChildren(...navOrder.map((id) => {
    const page = PAGES.find((item) => item.id === id);
    const item = document.createElement("li");
    item.className = "nav-item";
    item.dataset.id = id;
    const name = document.createElement("span");
    name.textContent = page.label;
    if (id === FIXED_FIRST) {
      // Home can't be moved, and nothing can be dropped above it.
      item.classList.add("is-fixed");
      const lock = document.createElement("span");
      lock.className = "nav-lock";
      lock.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg><span class="sr-only">Fixed in the first position</span>';
      item.append(lock, name);
      return item;
    }
    const handle = document.createElement("button");
    handle.type = "button";
    handle.className = "nav-handle";
    handle.setAttribute("aria-label", `Move ${page.label}. Use the up and down arrow keys, or drag.`);
    handle.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 8h14M5 12h14M5 16h14"/></svg>';
    item.append(handle, name);
    return item;
  }));
  markShownItems();
}

function markShownItems() {
  [...navList.children].forEach((item, index) => {
    item.classList.toggle("is-shown", index < NAV_SIZE);
  });
}

function saveNavOrder(order) {
  navOrder = order;
  renderTabBar();
  renderNavList();
  saveSetting("navTabs", navOrder).catch(() => {});
}

// Dragging: the grabbed row follows the pointer and the rows it passes slide out of its way.
// The DOM order only changes on drop, so every row keeps a fixed slot while the drag lasts.
let drag = null;

navList.addEventListener("pointerdown", (event) => {
  const handle = event.target.closest(".nav-handle");
  if (!handle || event.button > 0) return;
  event.preventDefault();
  navList.setPointerCapture(event.pointerId);
  const items = [...navList.children];
  const item = handle.closest(".nav-item");
  const startIndex = items.indexOf(item);
  // One slot is a row's height plus the gap between rows.
  const step = items.length > 1
    ? items[1].getBoundingClientRect().top - items[0].getBoundingClientRect().top
    : item.getBoundingClientRect().height;
  item.classList.add("is-dragging");
  drag = { item, items, startIndex, target: startIndex, step, startY: event.clientY, pointerId: event.pointerId };
});

navList.addEventListener("pointermove", (event) => {
  if (!drag || event.pointerId !== drag.pointerId) return;
  const { item, items, startIndex, step } = drag;
  const last = items.length - 1;
  // Slot 0 belongs to Home, so a dragged row can go no higher than slot 1.
  const offset = Math.min(Math.max(event.clientY - drag.startY, -(startIndex - 1) * step), (last - startIndex) * step);
  item.style.transform = `translateY(${offset}px) scale(1.02)`;
  drag.target = Math.min(Math.max(Math.round(startIndex + offset / step), 1), last);

  items.forEach((other, index) => {
    if (other === item) return;
    let slot = index;
    if (startIndex < drag.target && index > startIndex && index <= drag.target) slot = index - 1;
    if (startIndex > drag.target && index >= drag.target && index < startIndex) slot = index + 1;
    other.style.transform = slot === index ? "" : `translateY(${(slot - index) * step}px)`;
    other.classList.toggle("is-shown", slot < NAV_SIZE);
  });
  item.classList.toggle("is-shown", drag.target < NAV_SIZE);
});

function endDrag(event, save) {
  if (!drag || event.pointerId !== drag.pointerId) return;
  const { startIndex, target } = drag;
  drag = null;
  if (save && target !== startIndex) saveNavOrder(moveItem(navOrder, startIndex, target));
  else renderNavList();
}

navList.addEventListener("pointerup", (event) => endDrag(event, true));
navList.addEventListener("pointercancel", (event) => endDrag(event, false));

navList.addEventListener("keydown", (event) => {
  const handle = event.target.closest(".nav-handle");
  if (!handle || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
  event.preventDefault();
  const id = handle.closest(".nav-item").dataset.id;
  const from = navOrder.indexOf(id);
  const to = from + (event.key === "ArrowUp" ? -1 : 1);
  if (to < 1 || to >= navOrder.length) return;
  saveNavOrder(moveItem(navOrder, from, to));
  navList.querySelector(`[data-id="${id}"] .nav-handle`).focus();
});

renderTabBar();
renderNavList();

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
  saveSetting("textSize", value).catch(() => {});
});

function applyTextSize(size, animate = false) {
  textSizeControl.select(setTextSize(size), animate);
}

document.querySelector("#reset-settings").addEventListener("click", () => {
  applyTheme(false);
  saveSetting("theme", "light").catch(() => {});
  applyTextSize("medium", true);
  saveSetting("textSize", "medium").catch(() => {});
  saveNavOrder([...DEFAULT_ORDER]);
  showStatus("Settings reset.");
});

// Protein chart: required protein (yellow) against actual intake (blue), by day for this
// month or this week.
const SVG_NS = "http://www.w3.org/2000/svg";
const chartRoot = document.querySelector("#protein-chart");
const chartRange = document.querySelector("#chart-range");
let chartView = "month";
let chartWidth = 0;

function svgElement(name, attributes = {}) {
  const element = document.createElementNS(SVG_NS, name);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  return element;
}

function renderProteinChart() {
  const now = new Date();
  const weekly = chartView === "week";
  const days = weekly ? weekDays(now) : monthDays(now);
  // Required: the protein goal in effect that day, or nothing before macros are calculated.
  const required = days.map((day) => goalsForDay(day)?.protein ?? null);
  // Actual: the protein in that day's logged meals. Days still to come have no point.
  const mealsByDay = groupMealsByDay();
  const today = startOfDay(now);
  const actual = days.map((day) => {
    if (day > today) return null;
    const meals = mealsByDay.get(mealDay(day)) ?? [];
    return roundMacro(meals.reduce((total, meal) => total + (Number(meal.protein) || 0), 0));
  });
  document.querySelector("#chart-note").hidden = required.some((value) => value !== null);

  const rangeText = weekly
    ? days.map((day) => day.toLocaleDateString(undefined, { month: "short", day: "numeric" }))
      .filter((_, index) => index === 0 || index === days.length - 1).join(" – ")
    : now.toLocaleDateString(undefined, { month: "long", year: "numeric" });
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
    // A week labels every day; a month labels the 1st and every fifth day.
    if (!weekly && day.getDate() !== 1 && day.getDate() % 5 !== 0) return;
    const label = svgElement("text", {
      x: actualPoints[index].x,
      y: height - 12,
      "text-anchor": "middle",
      class: "chart-label",
    });
    label.textContent = weekly
      ? `${day.toLocaleDateString(undefined, { weekday: "short" })} ${day.getDate()}`
      : String(day.getDate());
    svg.append(label);
  });

  svg.append(svgElement("path", { d: pathFor(requiredPoints), class: "chart-line chart-required" }));
  svg.append(svgElement("path", { d: pathFor(actualPoints), class: "chart-line chart-actual" }));
  for (const point of actualPoints) {
    if (point.y === null) continue;
    svg.append(svgElement("circle", { cx: point.x, cy: point.y, r: weekly ? 4.5 : 3, class: "chart-dot" }));
  }
  chartRoot.replaceChildren(svg);
}

initSegmented(document.querySelector("#chart-view"), (value) => {
  chartView = value;
  renderProteinChart();
});

// Redraw when the width changes, and when the page first becomes visible.
if (typeof ResizeObserver === "function") {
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
  if (name === "home") updateBackupReminder();
  if (name === "charts") renderProteinChart();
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
  const span = appHeader.offsetTop + appHeader.offsetHeight;
  const moved = Math.min(Math.max(appScroll.scrollTop, 0), span);
  appHeader.style.transform = moved ? `translateY(${-moved}px)` : "";
}

// The page content starts below the header, so tell the scrolling area how tall it is.
function measureHeader() {
  const gap = parseFloat(getComputedStyle(appHeader).marginBottom) || 0;
  document.documentElement.style.setProperty("--header-h", `${appHeader.offsetHeight + gap}px`);
  followScroll();
}

appScroll.addEventListener("scroll", followScroll, { passive: true });
measureHeader();
if (typeof ResizeObserver === "function") new ResizeObserver(measureHeader).observe(appHeader);
// Let the keyboard scroll the page (arrow keys, space) without a click first.
appScroll.focus({ preventScroll: true });

// One listener for every [data-tab] button, so a rebuilt bottom bar keeps working.
document.addEventListener("click", (event) => {
  const button = event.target.closest("[data-tab]");
  if (button) showTab(button.dataset.tab);
});

const backupButtons = ["#backup-run", "#import-run"].map((selector) => document.querySelector(selector));
const importFile = document.querySelector("#import-file");

/** Run one backup action with every backup button disabled, and show any error. */
async function runBackup(task) {
  backupButtons.forEach((button) => { button.disabled = true; });
  try {
    await task();
  } catch (error) {
    if (error?.name !== "AbortError") showStatus(error?.message || "Something went wrong.");
  } finally {
    backupButtons.forEach((button) => { button.disabled = false; });
  }
}

async function backupText() {
  return JSON.stringify(buildBackup(await readSnapshot()), null, 2);
}

// The reminder switch and the time of the last backup both live in the app's settings.
let reminderOn = false;
let lastBackup = null;
const reminderCard = document.querySelector("#backup-reminder-card");
const reminderSwitch = document.querySelector("#backup-reminder");

function updateBackupReminder() {
  const show = reminderOn && backupOverdue(lastBackup);
  reminderCard.hidden = !show;
  if (!show) return;
  const days = daysSinceBackup(lastBackup);
  document.querySelector("#backup-reminder-text").textContent = days === null
    ? "You haven't backed up your data yet."
    : `Your last backup was ${days} days ago.`;
}

function setReminder(enabled) {
  reminderOn = enabled;
  reminderSwitch.setAttribute("aria-checked", String(enabled));
  updateBackupReminder();
}

function markBackedUp() {
  lastBackup = new Date().toISOString();
  saveSetting("lastBackup", lastBackup).catch(() => {});
  updateBackupReminder();
}

reminderSwitch.addEventListener("click", () => {
  setReminder(reminderSwitch.getAttribute("aria-checked") !== "true");
  saveSetting("backupReminder", reminderOn).catch(() => {});
});

document.querySelector("#backup-reminder-btn").addEventListener("click", () => {
  showTab("settings");
  document.querySelector("#backup-panel").scrollIntoView({ block: "start" });
});

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") updateBackupReminder();
});

function requireDrive() {
  if (!driveConfigured()) {
    throw new Error("Google Drive isn't set up yet. Add a Google client ID in src/drive.js.");
  }
}

async function restoreFrom(text) {
  const backup = parseBackup(text);
  await importSnapshot(backup);
  showStatus(`Imported ${backup.meals.length} meals and ${backup.history.length} calculations.`);
  window.setTimeout(() => window.location.reload(), 1400);
}

function chosen(name) {
  return document.querySelector(`input[name="${name}"]:checked`).value;
}

async function backupToDevice() {
  const file = new File([await backupText()], backupFileName(), { type: "application/json" });
  // On a phone the share sheet offers "Save to Files"; elsewhere a normal download works.
  if (window.matchMedia("(pointer: coarse)").matches && navigator.canShare?.({ files: [file] })) {
    await navigator.share({ files: [file], title: "MacroMuscle backup" });
  } else {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(file);
    link.download = file.name;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(link.href), 4000);
  }
  markBackedUp();
  showStatus("Backup saved.");
}

async function backupToDrive() {
  requireDrive();
  await uploadBackup(await backupText());
  markBackedUp();
  showStatus("Backed up to Google Drive.");
}

document.querySelector("#backup-run").addEventListener("click", () => runBackup(
  chosen("backup-target") === "drive" ? backupToDrive : backupToDevice,
));

document.querySelector("#import-run").addEventListener("click", () => {
  if (chosen("import-target") === "device") {
    importFile.click();
    return;
  }
  runBackup(async () => {
    requireDrive();
    await restoreFrom(await downloadBackup());
  });
});

importFile.addEventListener("change", () => {
  const file = importFile.files[0];
  importFile.value = "";
  if (file) runBackup(async () => restoreFrom(await file.text()));
});

const confirmModal = document.querySelector("#confirm-modal");
const confirmCancel = document.querySelector("#confirm-cancel");
const confirmDelete = document.querySelector("#confirm-delete");
let answerConfirm = null;

/** Show the delete confirmation. Resolves true on Delete, false on Cancel, Escape, or a tap outside. */
function askToDelete() {
  confirmModal.hidden = false;
  confirmCancel.focus();
  return new Promise((resolve) => {
    answerConfirm = resolve;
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

if ("serviceWorker" in navigator) {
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
  dot.className = ["day-dot", isToday ? "is-today" : "", reached === true ? "is-met" : "", reached === false ? "is-missed" : ""]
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
  appScroll.scrollTo(0, 0);
  if (year === now.getFullYear()) {
    requestAnimationFrame(() => {
      yearMonths.querySelector(`[data-month="${year}-${now.getMonth()}"]`)?.scrollIntoView({ block: "center" });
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
  saveSetting("theme", enabled ? "dark" : "light").catch(() => {});
});

fillPicker("activity", ACTIVITIES, DEFAULTS.activity);
fillPicker("goal", GOALS, DEFAULTS.goal);
writeForm(DEFAULTS);

try {
  applyTheme(await getSetting("theme") === "dark");
  applyTextSize(await getSetting("textSize"));
  navOrder = normalizeOrder(await getSetting("navTabs"));
  renderTabBar();
  renderNavList();
  lastBackup = await getSetting("lastBackup");
  setReminder(await getSetting("backupReminder") === true);
  const savedGoals = (await getSetting("goals")) || {};
  // Days before goals were recorded take theirs from that day's last saved calculation.
  goalLog = { ...goalsFromHistory(await listHistory(), isoDate(new Date())), ...savedGoals };
  if (Object.keys(goalLog).length !== Object.keys(savedGoals).length) {
    saveSetting("goals", goalLog).catch(() => {});
  }
  const saved = await getSetting("profile");
  if (saved) {
    writeForm(saved);
    const result = calculate(saved);
    if (result.ok) renderResults(result);
    else setMacrosPrompt(true);
  } else {
    setMacrosPrompt(true);
  }
  renderToday(await listMeals());
} catch (error) {
  renderToday([]);
  showStatus(error?.message || "Local storage is unavailable in this browser.");
}

// Keep the splash up for at least 700 ms, then fade it out once the app has loaded.
window.setTimeout(() => {
  document.querySelector("#splash")?.classList.add("is-done");
}, Math.max(0, 700 - performance.now()));
