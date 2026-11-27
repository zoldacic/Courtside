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
  /** shifts[i] = ids on court during shift i, in game order (periods × shiftsPerPeriod entries). */
  shifts: string[][];
}

export interface PlanShape {
  periods: number;
  periodMinutes: number;
  onCourt: number;
  shiftsPerPeriod: number;
}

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
}): RotationPlan {
  const { playerIds, shape } = args;
  const total = shiftCount(shape);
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

  for (let i = from; i < total; i++) {
    const pick = [...playerIds]
      .sort((a, b) =>
        count.get(a)! - count.get(b)! || // fewest shifts so far
        streak.get(a)! - streak.get(b)! || // longest on the bench first, longest on court last
        prio.get(a)! - prio.get(b)!)
      .slice(0, onCourt);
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
  return { shiftsPerPeriod: shape.shiftsPerPeriod, shifts };
}

/** Planned court minutes per player. */
export function plannedMinutes(plan: RotationPlan, periodMinutes: number): Map<string, number> {
  const per = periodMinutes / Math.max(1, plan.shiftsPerPeriod);
  const out = new Map<string, number>();
  for (const shift of plan.shifts) for (const id of shift) out.set(id, (out.get(id) ?? 0) + per);
  return out;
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
  const ids = new Set(playerIds);
  const used = new Set(plan.shifts.flat());
  return [...used].every(id => ids.has(id)) && playerIds.every(id => used.has(id));
}
