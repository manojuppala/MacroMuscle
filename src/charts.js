/** Geometry for the line charts. The chart is drawn from plain lists of numbers. */

/** Every day of the month that `date` is in. */
export function monthDays(date) {
  const year = date.getFullYear();
  const month = date.getMonth();
  const count = new Date(year, month + 1, 0).getDate();
  return Array.from({ length: count }, (_, index) => new Date(year, month, index + 1));
}

/** The seven days of the week that `date` is in, Sunday first like the calendar. */
export function weekDays(date) {
  const start = new Date(date.getFullYear(), date.getMonth(), date.getDate() - date.getDay());
  return Array.from({ length: 7 }, (_, index) => (
    new Date(start.getFullYear(), start.getMonth(), start.getDate() + index)
  ));
}

/** The last `n` days ending today (inclusive). */
export function lastNDays(n, date) {
  return Array.from({ length: n }, (_, index) => (
    new Date(date.getFullYear(), date.getMonth(), date.getDate() - (n - 1 - index))
  ));
}

/** A y-axis top that fits the data with some headroom, in steps of `step`. */
export function niceMax(value, step = 25) {
  const top = Math.ceil(((Number(value) || 0) * 1.1) / step) * step;
  return Math.max(top, step * 2);
}

/** Evenly spaced y-axis values from 0 up to `max`. */
export function yTicks(max, count = 4) {
  return Array.from({ length: count + 1 }, (_, index) => Math.round((max * index) / count));
}

/**
 * Pixel positions for a list of values. `box` is the plotting area (left, top, width, height);
 * points spread evenly from left to right, and values are kept between 0 and `max`.
 * A missing value (null) keeps its place but has no height, so the line breaks there.
 */
export function linePoints(values, box, max) {
  const count = values.length;
  return values.map((value, index) => {
    const x = count === 1 ? box.left + box.width / 2 : box.left + (index / (count - 1)) * box.width;
    if (value === null || value === undefined) return { x, y: null, value: null };
    return { x, y: box.top + box.height - (Math.min(Math.max(value, 0), max) / max) * box.height, value };
  });
}

/**
 * Stacked bar geometry. Each day is a list of non-negative segment values, stacked from
 * the bottom in the given order. Days still to come (null) get a slot but no bars.
 * Bars share the leftover width after a gap of `gap` pixels between neighbors.
 */
export function stackedBars(series, box, max, gap = 4) {
  const count = series.length;
  const slot = count ? box.width / count : 0;
  const barWidth = Math.max(slot - gap, 1);
  return series.map((segments, index) => {
    const x = box.left + index * slot + (slot - barWidth) / 2;
    if (segments == null) return { x, width: barWidth, total: null, segments: [] };
    let stacked = 0;
    const drawn = segments.map((value) => {
      const amount = Math.max(Number(value) || 0, 0);
      const y = box.top + box.height - ((stacked + amount) / max) * box.height;
      const height = (amount / max) * box.height;
      stacked += amount;
      return { value: amount, y, height };
    });
    return { x, width: barWidth, total: stacked, segments: drawn };
  });
}

/** An SVG path that joins the points with straight lines, starting a new piece after each gap. */
export function pathFor(points) {
  let drawing = false;
  const steps = [];
  for (const point of points) {
    if (point.y === null) {
      drawing = false;
      continue;
    }
    steps.push(`${drawing ? "L" : "M"}${point.x.toFixed(1)} ${point.y.toFixed(1)}`);
    drawing = true;
  }
  return steps.join(" ");
}
