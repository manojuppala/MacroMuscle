# MacroMuscle

A local-first progressive web app for estimating daily calories and macronutrients. It works in a desktop browser and installs on mobile. Profiles, settings, meals, and calculation history are stored in the browser's IndexedDB on the device. Each address (localhost, a network IP, a deployed domain) has its own separate copy.

## Run

```bash
npm start
```

Open the printed local URL, or the network URL from a phone on the same Wi-Fi. Use the browser install prompt, or on iOS choose Share, then Add to Home Screen. Data is per browser and per address, so a phone and a laptop do not share it.

## What it calculates

- Mifflin-St Jeor BMR, or Katch-McArdle when body fat is known
- TDEE from an activity factor (1.0–1.9)
- Goal adjustment using 3,500 kcal per pound per week
- Protein, carbohydrate, and fat grams from a chosen split

These are estimates, not medical advice.

## Tests

```bash
npm test
```
