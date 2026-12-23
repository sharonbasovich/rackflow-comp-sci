// RackFlow: deterministic offline M/M/c/c educational simulation.
// Times are in hours. Inputs describe hypothetical arrivals and dwell durations.
function finiteRange(name, value, min, max, integer = false) {
  if (typeof value !== "number" || !Number.isFinite(value) ||
      value < min || value > max || (integer && !Number.isInteger(value))) {
    throw new RangeError(name + " must be " + (integer ? "an integer " : "") +
      "between " + min + " and " + max + ".");
  }
}
export function erlangB(capacity, offeredLoad) {
  finiteRange("capacity", capacity, 0, 100, true);
  finiteRange("offeredLoad", offeredLoad, 0, 1e9);
  let b = 1;
  for (let k = 1; k <= capacity; k++) {
    const x = offeredLoad * b;
    b = x / (k + x);
  }
  return b;
}
function inputs(p) {
  if (!p || typeof p !== "object") throw new TypeError("A plan object is required.");
  const {capacity, arrivalsPerHour, meanStayMinutes, seed,
    warmupHours = 24, sampleHours = 120, replicates = 16} = p;
  finiteRange("capacity", capacity, 1, 80, true);
  finiteRange("arrivalsPerHour", arrivalsPerHour, 1, 40);
  finiteRange("meanStayMinutes", meanStayMinutes, 15, 180);
  finiteRange("seed", seed, 0, 4294967295, true);
  finiteRange("warmupHours", warmupHours, 0, 168);
  finiteRange("sampleHours", sampleHours, 1, 720);
  finiteRange("replicates", replicates, 2, 64, true);
  if (arrivalsPerHour * (warmupHours + sampleHours) * replicates > 1500000)
    throw new RangeError("Reduce arrivals, hours or replicates: expected simulation volume exceeds 1,500,000 arrivals.");
  return {capacity, arrivalsPerHour, meanStayMinutes, seed, warmupHours, sampleHours, replicates};
}
// Mulberry32, with an open-interval variate to avoid log(0) and zero waits.
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), s | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (((t ^ (t >>> 14)) >>> 0) + 0.5) / 4294967296;
  };
}
function mixedSeed(seed, i) {
  let x = (seed + Math.imul(i + 1, 0x9e3779b9)) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
  return (x ^ (x >>> 16)) >>> 0;
}
const exponential = (random, mean) => -Math.log1p(-random()) * mean;
class DepartureHeap {
  constructor() { this.a = []; }
  get length() { return this.a.length; }
  first() { return this.a.length ? this.a[0] : Infinity; }
  push(x) {
    const a = this.a;
    let i = a.length;
    a.push(x);
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (a[parent] <= x) break;
      a[i] = a[parent];
      i = parent;
    }
    a[i] = x;
  }
  pop() {
    const a = this.a;
    const first = a[0];
    const last = a.pop();
    if (a.length) {
      let i = 0;
      for (;;) {
        const left = i * 2 + 1;
        if (left >= a.length) break;
        const right = left + 1;
        const child = right < a.length && a[right] < a[left] ? right : left;
        if (a[child] >= last) break;
        a[i] = a[child];
        i = child;
      }
      a[i] = last;
    }
    return first;
  }
}
function replicate(p, i, budget) {
  const random = rng(mixedSeed(p.seed, i));
  const heap = new DepartureHeap();
  const start = p.warmupHours, end = start + p.sampleHours;
  let now = 0, area = 0, arrivals = 0, rejected = 0;
  let nextArrival = p.arrivalsPerHour > 0 ? exponential(random, 1 / p.arrivalsPerHour) : Infinity;
  // Occupancy during each interval is the pre-event heap count. Warmup
  // evolves the same state; only the intersection with the sample adds area.
  while (now < end) {
    const nextDeparture = heap.first();
    const next = Math.min(nextArrival, nextDeparture, end);
    area += heap.length * Math.max(0, next - Math.max(now, start));
    now = next;
    if (now >= end) break;
    if (nextDeparture <= nextArrival) {
      heap.pop(); // A simultaneous departure frees a rack before an arrival.
      continue;
    }
    if (++budget.arrivals > 3000000) throw new RangeError("Simulation event limit reached.");
    const observed = now >= start;
    if (observed) arrivals++;
    if (heap.length >= p.capacity) {
      if (observed) rejected++;
    } else {
      heap.push(now + exponential(random, p.meanStayMinutes / 60));
    }
    nextArrival = now + exponential(random, 1 / p.arrivalsPerHour);
  }
  return {arrivals, rejected, occupancy: area / p.sampleHours,
    blocking: arrivals ? rejected / arrivals : null};
}
export function simulatePlan(plan) {
  const p = inputs(plan);
  const budget = {arrivals: 0};
  const rows = Array.from({length: p.replicates}, (_, i) => replicate(p, i, budget));
  const totalArrivals = rows.reduce((s,r) => s + r.arrivals, 0);
  const totalRejected = rows.reduce((s,r) => s + r.rejected, 0);
  // A zero denominator has no observed blocking fraction. Preserve that distinction.
  const simulatedBlocking = totalArrivals ? totalRejected / totalArrivals : null;
  const simulatedOccupancy = rows.reduce((s,r) => s + r.occupancy, 0) / rows.length;
  const replicateRates = rows.map(r => r.blocking);
  const nonempty = rows.filter(r => r.arrivals > 0).map(r => r.blocking);
  let ci95Low = totalArrivals ? 0 : null, ci95High = totalArrivals ? 1 : null;
  if (nonempty.length > 1) {
    const mean = nonempty.reduce((s,r) => s + r, 0) / nonempty.length;
    const variance = nonempty.reduce((s,r) => s + (r - mean) ** 2, 0) / (nonempty.length - 1);
    // Approximate replicate-normal interval around the pooled estimate.
    // A zero sample variance is not evidence of zero uncertainty: retain
    // a conservative rule-of-three bound at either extreme, and use at
    // least a pooled Bernoulli standard error in non-degenerate cases.
    const se = Math.max(Math.sqrt(variance / nonempty.length),
      Math.sqrt(simulatedBlocking * (1 - simulatedBlocking) / totalArrivals));
    ci95Low = Math.max(0, simulatedBlocking - 1.96 * se);
    ci95High = Math.min(1, simulatedBlocking + 1.96 * se);
    if (totalRejected === 0) ci95High = Math.min(1, 3 / totalArrivals);
    else if (totalRejected === totalArrivals) ci95Low = Math.max(0, 1 - 3 / totalArrivals);
  }
  return {simulatedBlocking, simulatedOccupancy, ci95Low, ci95High,
    totalArrivals, totalRejected, replicateRates};
}
export function evaluatePlan(plan) {
  const p = inputs(plan);
  const load = p.arrivalsPerHour * p.meanStayMinutes / 60;
  const theoreticalBlocking = erlangB(p.capacity, load);
  const theoreticalOccupancy = load * (1 - theoreticalBlocking);
  return {theoreticalBlocking, theoreticalOccupancy, ...simulatePlan(p)};
}
