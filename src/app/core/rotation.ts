/**
 * Rotation plans ("bytesschema"): who is on court in each shift of the game.
 *
 * Each period is split into `shiftsPerPeriod` equal shifts, so planned changes always line up
 * with period breaks. The generator spreads court time as evenly as the numbers allow; the
 * coach can then tap cells to adjust. During a game the plan drives the sub suggestions, and
 * the rest of the game can be re-planned from the minutes actually played (injury, late
 * arrival, a plan that wasn't followed…).
 */
export interface RotationPlan {
  shiftsPerPeriod: number;
  /** Players changed at each shift change (e.g. 2 in / 2 out). Missing/0 = free (as many as fairness wants). */
  subsPerShift?: number;
  /** The first `locked` shifts are fixed by the coach; re-planning only changes the shifts after them. */
  locked?: number;
  /** shifts[i] = ids on court during shift i, in game order (periods × shiftsPerPeriod entries). */
  shifts: string[][];
}

export interface PlanShape {
  periods: number;
  periodMinutes: number;
  onCourt: number;
  shiftsPerPeriod: number;
  /** Players changed at each shift change. Missing/0 = free. */
  subsPerShift?: number;
}

/** Default number of players changed at each shift change. */
export const DEFAULT_SUBS_PER_SHIFT = 2;

export function shiftCount(shape: Pick<PlanShape, 'periods' | 'shiftsPerPeriod'>): number {
  return Math.max(1, shape.periods) * Math.max(1, shape.shiftsPerPeriod);
}

export function shiftMinutes(shape: Pick<PlanShape, 'periodMinutes' | 'shiftsPerPeriod'>): number {
  return shape.periodMinutes / Math.max(1, shape.shiftsPerPeriod);
}

/** A sensible default: shifts about as long as the sub reminder (4 min → 2 shifts of an 8-min period). */
export function defaultShiftsPerPeriod(periodMinutes: number, subEveryMinutes: number): number {
  if (subEveryMinutes <= 0) return 2;
  return Math.min(4, Math.max(1, Math.round(periodMinutes / subEveryMinutes)));
}

/**
 * Build a plan. `playerIds` is in priority order: earlier players start and, when the minutes
 * can't be split exactly, get the extra shift (pass the "fair starters" order so players who
 * started or played least this season come first).
 *
 * Re-planning: `fromShift` keeps `keep.shifts` before that index and fills the rest, counting
 * `playedShifts` (minutes already played, in shifts) so totals even out by the end.
 */
export function generatePlan(args: {
  playerIds: string[];
  shape: PlanShape;
  fromShift?: number;
  keep?: RotationPlan;
  playedShifts?: Record<string, number>;
  /**
   * Current stint per player at `fromShift`, in shifts (> 0 on court, < 0 on the bench). During a
   * game this comes from the real clocks, so someone who came on mid-shift counts as on court for
   * less time than those who started it. Missing = worked out from the kept shifts.
   */
  streaks?: Record<string, number>;
  /** Number of shifts, when the game has more than the shape gives (extra changes added late in a game). */
  total?: number;
}): RotationPlan {
  const { playerIds, shape } = args;
  const total = Math.max(1, args.total ?? shiftCount(shape));
  const from = Math.min(Math.max(0, args.fromShift ?? 0), total);
  const shifts: string[][] = [];
  for (let i = 0; i < from; i++) shifts.push([...(args.keep?.shifts[i] ?? [])]);

  const onCourt = Math.min(shape.onCourt, playerIds.length);
  const prio = new Map(playerIds.map((id, i) => [id, i]));
  const count = new Map(playerIds.map(id => [id, args.playedShifts?.[id] ?? 0]));
  // Streaks: positive = consecutive shifts on court, negative = consecutive shifts on the bench.
  const streak = new Map(playerIds.map(id => [id, 0]));
  if (from > 0) {
    for (const id of playerIds) {
      let s = 0;
      for (let i = from - 1; i >= 0; i--) {
        const on = shifts[i].includes(id);
        if (s === 0) s = on ? 1 : -1;
        else if (s > 0 && on) s++;
        else if (s < 0 && !on) s--;
        else break;
      }
      streak.set(id, s);
    }
  }
  if (args.streaks) for (const [id, v] of Object.entries(args.streaks)) if (streak.has(id) && v !== 0) streak.set(id, v);

  const subs = Math.max(0, Math.round(shape.subsPerShift ?? 0));
  // Who should play next: fewest shifts so far, then longest on the bench, then priority.
  const needsTime = (a: string, b: string) =>
    count.get(a)! - count.get(b)! || streak.get(a)! - streak.get(b)! || prio.get(a)! - prio.get(b)!;

  // With a fixed number of changes, the rest of the plan is found in one search (see beamFixedPlan).
  let beamPlan: string[][] | null = null;
  let beamFrom = from;
  for (let i = from; i < total; i++) {
    const prev = i > 0 ? shifts[i - 1] : [];
    if (!beamPlan) beamFrom = i;
    let pick: string[];
    if (subs > 0 && prev.length > 0) {
      if (!beamPlan) beamPlan = beamFixedPlan(prev, playerIds, onCourt, subs, total - i, count, streak, prio);
      pick = beamPlan?.[i - beamFrom] ?? bestFixedChange(prev, playerIds, onCourt, subs, total - i, count, streak, prio);
    } else {
      pick = [...playerIds].sort(needsTime).slice(0, onCourt);
    }
    // Keep the court in priority order so the grid and the live view read consistently.
    pick.sort((a, b) => prio.get(a)! - prio.get(b)!);
    shifts.push(pick);
    for (const id of playerIds) {
      const on = pick.includes(id);
      const s = streak.get(id)!;
      streak.set(id, on ? (s > 0 ? s + 1 : 1) : (s < 0 ? s - 1 : -1));
      if (on) count.set(id, count.get(id)! + 1);
    }
  }
  return subs > 0
    ? { shiftsPerPeriod: shape.shiftsPerPeriod, subsPerShift: subs, shifts }
    : { shiftsPerPeriod: shape.shiftsPerPeriod, shifts };
}

/** Planned court minutes per player. */
export function plannedMinutes(plan: RotationPlan, periodMinutes: number): Map<string, number> {
  const per = periodMinutes / Math.max(1, plan.shiftsPerPeriod);
  const out = new Map<string, number>();
  for (const shift of plan.shifts) for (const id of shift) out.set(id, (out.get(id) ?? 0) + per);
  return out;
}

/** A random starting lineup (Fisher–Yates shuffle). `rng` is injectable for tests. */
export function randomStart(playerIds: string[], onCourt: number, rng: () => number = Math.random): string[] {
  const a = [...playerIds];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  const pick = new Set(a.slice(0, Math.min(onCourt, a.length)));
  // Keep roster order on court so the plan reads consistently.
  return playerIds.filter(id => pick.has(id));
}

/**
 * Keep the first `locked` shifts as they are and plan the rest evenly, counting the time players
 * get in the kept shifts. With nothing locked, `start` (if given) becomes the first shift.
 * `playerIds` is in priority order (who gets an extra shift when minutes can't be split exactly).
 */
export function planRest(args: {
  plan?: RotationPlan;
  playerIds: string[];
  shape: PlanShape;
  locked: number;
  start?: string[];
}): RotationPlan {
  const total = shiftCount(args.shape);
  const lockedN = Math.min(Math.max(0, Math.round(args.locked)), total);
  let keep = (args.plan?.shifts ?? []).slice(0, lockedN).map(s => [...s]);
  if (keep.length === 0 && args.start?.length) keep = [[...args.start]];
  const ids = new Set(args.playerIds);
  const played: Record<string, number> = Object.fromEntries(args.playerIds.map(id => [id, 0]));
  for (const s of keep) for (const id of s) if (ids.has(id)) played[id]++;
  const next = generatePlan({
    playerIds: args.playerIds,
    shape: args.shape,
    fromShift: keep.length,
    keep: { shiftsPerPeriod: args.shape.shiftsPerPeriod, shifts: keep },
    playedShifts: played,
  });
  return lockedN > 0 ? { ...next, locked: lockedN } : next;
}

/** Difference in planned shifts between the player with most and least time. */
export function planSpread(plan: RotationPlan, playerIds: string[]): number {
  if (!playerIds.length) return 0;
  const c = new Map(playerIds.map(id => [id, 0]));
  for (const s of plan.shifts) for (const id of s) if (c.has(id)) c.set(id, c.get(id)! + 1);
  const vals = [...c.values()];
  return Math.max(...vals) - Math.min(...vals);
}

/** Shifts whose head-count doesn't match the number of players on court. */
export function badShifts(plan: RotationPlan, onCourt: number): number[] {
  return plan.shifts.flatMap((s, i) => (s.length === onCourt ? [] : [i]));
}

/** Tap a cell: put the player on court in that shift, or take them off. */
export function toggleCell(plan: RotationPlan, shift: number, id: string, order: string[]): RotationPlan {
  const shifts = plan.shifts.map((s, i) => {
    if (i !== shift) return s;
    const next = s.includes(id) ? s.filter(x => x !== id) : [...s, id];
    return order.filter(x => next.includes(x));
  });
  return { ...plan, shifts };
}

/** Swap two players in one shift: `outId` goes to the bench, `inId` comes on. No-op unless that's a real swap. */
export function swapInShift(plan: RotationPlan, shift: number, outId: string, inId: string, order: string[]): RotationPlan {
  const s = plan.shifts[shift];
  if (!s || !s.includes(outId) || s.includes(inId)) return plan;
  const next = s.map(id => (id === outId ? inId : id));
  const shifts = plan.shifts.map((x, i) => (i === shift ? order.filter(id => next.includes(id)) : x));
  return { ...plan, shifts };
}

/** Does the plan cover exactly these players (everyone gets time, nobody missing) and this game shape? */
export function planFits(plan: RotationPlan | undefined, playerIds: string[], shape: PlanShape): boolean {
  if (!plan || plan.shiftsPerPeriod !== shape.shiftsPerPeriod || plan.shifts.length !== shiftCount(shape)) return false;
  if (shape.subsPerShift !== undefined && (plan.subsPerShift ?? 0) !== shape.subsPerShift) return false;
  const ids = new Set(playerIds);
  const used = new Set(plan.shifts.flat());
  return [...used].every(id => ids.has(id)) && playerIds.every(id => used.has(id));
}

// ---------- fixed number of changes per shift ----------

type Counts = Map<string, number>;

function combos<T>(items: T[], k: number): T[][] {
  if (k <= 0) return [[]];
  if (items.length < k) return [];
  const out: T[][] = [];
  const rec = (start: number, acc: T[]) => {
    if (acc.length === k) { out.push([...acc]); return; }
    for (let i = start; i <= items.length - (k - acc.length); i++) { acc.push(items[i]); rec(i + 1, acc); acc.pop(); }
  };
  rec(0, []);
  return out;
}

/**
 * Who should go off: longest on court in a row first, then most time overall, then lowest priority.
 * (streak > 0 = consecutive shifts on court.)
 */
function offOrder(streak: Counts, count: Counts, prio: Map<string, number>) {
  return (a: string, b: string) => streak.get(b)! - streak.get(a)! || count.get(b)! - count.get(a)! || prio.get(b)! - prio.get(a)!;
}

/** The simple rule: the k longest on court go off, the k who need time most come on. */
function greedyChange(prev: string[], playerIds: string[], onCourt: number, subs: number,
  count: Counts, streak: Counts, prio: Map<string, number>): string[] {
  const needsTime = (a: string, b: string) =>
    count.get(a)! - count.get(b)! || streak.get(a)! - streak.get(b)! || prio.get(a)! - prio.get(b)!;
  const stay = prev.filter(id => prio.has(id));
  // Longest on the bench comes on first (streak < 0 = shifts in a row on the bench), then who needs time.
  const bench = playerIds.filter(id => !stay.includes(id))
    .sort((a, b) => streak.get(a)! - streak.get(b)! || needsTime(a, b));
  const k = Math.min(subs, stay.length, bench.length);
  const out = [...stay].sort(offOrder(streak, count, prio)).slice(0, k);
  const keepers = stay.filter(id => !out.includes(id));
  const pick = [...keepers, ...bench.slice(0, Math.max(0, onCourt - keepers.length))];
  for (const id of out) if (pick.length < onCourt && !pick.includes(id)) pick.push(id);
  return pick.slice(0, onCourt);
}

function step(pick: string[], playerIds: string[], count: Counts, streak: Counts): void {
  for (const id of playerIds) {
    const on = pick.includes(id);
    const s = streak.get(id)!;
    streak.set(id, on ? (s > 0 ? s + 1 : 1) : (s < 0 ? s - 1 : -1));
    if (on) count.set(id, count.get(id)! + 1);
  }
}

/** How even a finished plan is: spread first, then how far players are from the average. */
function unevenness(count: Counts, playerIds: string[]): number {
  const vals = playerIds.map(id => count.get(id)!);
  const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
  return (Math.max(...vals) - Math.min(...vals)) * 1000 + vals.reduce((a, v) => a + (v - avg) ** 2, 0);
}

/**
 * Exactly `subs` players change (fewer only when the bench is too small). Every possible
 * out/in pair is tried and the rest of the game played out with the simple rule; the change
 * that ends most evenly wins (ties keep the simple rule's choice).
 */
function bestFixedChange(prev: string[], playerIds: string[], onCourt: number, subs: number, remaining: number,
  count: Counts, streak: Counts, prio: Map<string, number>): string[] {
  const greedy = greedyChange(prev, playerIds, onCourt, subs, count, streak, prio);
  const stay = prev.filter(id => prio.has(id));
  const bench = playerIds.filter(id => !stay.includes(id));
  const k = Math.min(subs, stay.length, bench.length);
  const need = Math.max(0, onCourt - (stay.length - k));
  if (need > bench.length || stay.length > onCourt) return greedy;

  const score = (pick: string[]) => {
    const c = new Map(count);
    const st = new Map(streak);
    step(pick, playerIds, c, st);
    let cur = pick;
    for (let r = 1; r < remaining; r++) {
      cur = greedyChange(cur, playerIds, onCourt, subs, c, st, prio);
      step(cur, playerIds, c, st);
    }
    // Small tie-breaker against long waits on the bench.
    return unevenness(c, playerIds) + Math.max(0, ...playerIds.map(id => -st.get(id)!)) * 0.001;
  };

  // Same rules as the search: longest on court go off, longest on the bench come on.
  let best = greedy;
  let bestScore = score(greedy);
  for (const pick of allowedChanges(prev, playerIds, onCourt, subs, streak, prio)) {
    const sc = score(pick);
    if (sc < bestScore - 1e-9) { best = pick; bestScore = sc; }
  }
  return best;
}

/** All changes allowed by the rules: exactly k change (fewer if the bench is short), longest on court go. */
function allowedChanges(prev: string[], playerIds: string[], onCourt: number, subs: number,
  streak: Counts, prio: Map<string, number>): string[][] {
  const stay = prev.filter(id => prio.has(id));
  const bench = playerIds.filter(id => !stay.includes(id));
  const k = Math.min(subs, stay.length, bench.length);
  const need = Math.max(0, onCourt - (stay.length - k));
  if (need > bench.length || stay.length > onCourt) return [];
  const byStint = [...stay].sort((a, b) => streak.get(b)! - streak.get(a)!);
  const cut = k > 0 ? streak.get(byStint[k - 1])! : Infinity;
  const mustGo = stay.filter(id => streak.get(id)! > cut);
  const tied = stay.filter(id => streak.get(id)! === cut);
  // Likewise only the players who have been on the bench the longest may come on.
  const byWait = [...bench].sort((a, b) => streak.get(a)! - streak.get(b)!);
  const waitCut = need > 0 ? streak.get(byWait[need - 1])! : -Infinity;
  const mustCome = bench.filter(id => streak.get(id)! < waitCut);
  const tiedIn = bench.filter(id => streak.get(id)! === waitCut);
  const inOptions = combos(tiedIn, need - mustCome.length).map(t => [...mustCome, ...t]);
  const out: string[][] = [];
  for (const t of combos(tied, k - mustGo.length)) {
    const off = [...mustGo, ...t];
    const keepers = stay.filter(id => !off.includes(id));
    for (const inn of inOptions) out.push([...keepers, ...inn]);
  }
  return out;
}

/**
 * Beam search for the rest of a fixed-change plan: keep the most promising partial plans (judged by
 * playing each out with the simple rule) and extend them change by change. Finds even minutes
 * where choosing one change at a time can't, while always taking off the longest on court.
 */
function beamFixedPlan(prev: string[], playerIds: string[], onCourt: number, subs: number, remaining: number,
  count: Counts, streak: Counts, prio: Map<string, number>): string[][] | null {
  // Keep the search phone-fast: a narrower beam for long plans / big squads.
  const width = remaining * playerIds.length > 200 ? 24 : 64;
  type State = { shifts: string[][]; c: Counts; st: Counts; last: string[]; score: number };
  const rollout = (c0: Counts, st0: Counts, last: string[], left: number) => {
    const c = new Map(c0);
    const st = new Map(st0);
    let cur = last;
    for (let r = 0; r < left; r++) {
      cur = greedyChange(cur, playerIds, onCourt, subs, c, st, prio);
      step(cur, playerIds, c, st);
    }
    return unevenness(c, playerIds) + Math.max(0, ...playerIds.map(id => -st.get(id)!)) * 0.001;
  };
  let beam: State[] = [{ shifts: [], c: new Map(count), st: new Map(streak), last: prev, score: 0 }];
  for (let r = 0; r < remaining; r++) {
    const next: State[] = [];
    const seen = new Set<string>();
    for (const s of beam) {
      for (const pick of allowedChanges(s.last, playerIds, onCourt, subs, s.st, prio)) {
        const c = new Map(s.c);
        const st = new Map(s.st);
        step(pick, playerIds, c, st);
        // Same counts + same streaks + same court = same future; keep one.
        const key = playerIds.map(id => `${c.get(id)}:${st.get(id)}`).join(',');
        if (seen.has(key)) continue;
        seen.add(key);
        next.push({ shifts: [...s.shifts, pick], c, st, last: pick, score: rollout(c, st, pick, remaining - r - 1) });
      }
    }
    if (!next.length) return null;
    next.sort((a, b) => a.score - b.score);
    beam = next.slice(0, width);
  }
  return beam[0].shifts;
}
