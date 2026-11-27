import { badShifts, defaultShiftsPerPeriod, generatePlan, planFits, planRest, planSpread, plannedMinutes, randomStart, shiftCount, swapInShift, toggleCell } from './rotation';

const ids = (n: number) => Array.from({ length: n }, (_, i) => `p${i + 1}`);
const shape = (o: Partial<{ periods: number; periodMinutes: number; onCourt: number; shiftsPerPeriod: number }> = {}) =>
  ({ periods: 4, periodMinutes: 8, onCourt: 5, shiftsPerPeriod: 2, ...o });

function shiftsPer(plan: { shifts: string[][] }): Map<string, number> {
  const m = new Map<string, number>();
  for (const s of plan.shifts) for (const id of s) m.set(id, (m.get(id) ?? 0) + 1);
  return m;
}

describe('generatePlan', () => {
  it('fills every shift with exactly the players on court', () => {
    const plan = generatePlan({ playerIds: ids(8), shape: shape() });
    expect(plan.shifts.length).toBe(8);
    expect(badShifts(plan, 5)).toEqual([]);
  });

  it('splits minutes evenly — at most one shift apart', () => {
    for (const n of [6, 7, 8, 9, 10, 11, 12]) {
      const counts = [...shiftsPer(generatePlan({ playerIds: ids(n), shape: shape() })).values()];
      expect(counts.length).toBe(n);
      expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(1);
    }
  });

  it('gives exactly equal minutes when the numbers allow (10 players, 8 shifts of 5)', () => {
    const m = plannedMinutes(generatePlan({ playerIds: ids(10), shape: shape() }), 8);
    expect(new Set(m.values())).toEqual(new Set([16]));
  });

  it('starts with the first players in priority order and gives them the extra shift', () => {
    const plan = generatePlan({ playerIds: ids(7), shape: shape() });
    expect(plan.shifts[0]).toEqual(['p1', 'p2', 'p3', 'p4', 'p5']);
    // 40 slots / 7 players = 5 or 6 shifts each; 5 players get 6 → the top five of the priority list.
    const counts = shiftsPer(plan);
    expect(ids(7).filter(id => counts.get(id) === 6)).toEqual(['p1', 'p2', 'p3', 'p4', 'p5']);
  });

  it('never leaves anyone on the bench two shifts running when others have played more', () => {
    const plan = generatePlan({ playerIds: ids(8), shape: shape() });
    for (let i = 1; i < plan.shifts.length; i++) {
      const sat = ids(8).filter(id => !plan.shifts[i - 1].includes(id) && !plan.shifts[i].includes(id));
      expect(sat).toEqual([]);
    }
  });

  it('handles fewer players than court spots', () => {
    const plan = generatePlan({ playerIds: ids(4), shape: shape() });
    expect(plan.shifts.every(s => s.length === 4)).toBe(true);
  });

  it('re-plans the rest of the game from minutes actually played', () => {
    const original = generatePlan({ playerIds: ids(8), shape: shape() });
    // p1 got hurt after 2 shifts; p6 has played a lot more than planned.
    const played = { p1: 2, p2: 2, p3: 1, p4: 1, p5: 1, p6: 4, p7: 1, p8: 1 };
    const re = generatePlan({ playerIds: ids(8).filter(id => id !== 'p1'), shape: shape(), fromShift: 3, keep: original, playedShifts: played });
    expect(re.shifts.slice(0, 3)).toEqual(original.shifts.slice(0, 3));
    expect(re.shifts.slice(3).some(s => s.includes('p1'))).toBe(false);
    expect(badShifts(re, 5)).toEqual([]);
    const total = new Map(Object.entries(played));
    for (const s of re.shifts.slice(3)) for (const id of s) total.set(id, total.get(id)! + 1);
    total.delete('p1');
    const vals = [...total.values()];
    expect(Math.max(...vals) - Math.min(...vals)).toBeLessThanOrEqual(1);
  });
});

describe('plan helpers', () => {
  it('counts shifts and suggests a shift length from the sub reminder', () => {
    expect(shiftCount({ periods: 4, shiftsPerPeriod: 2 })).toBe(8);
    expect(defaultShiftsPerPeriod(8, 4)).toBe(2);
    expect(defaultShiftsPerPeriod(10, 3)).toBe(3);
    expect(defaultShiftsPerPeriod(8, 0)).toBe(2);
    expect(defaultShiftsPerPeriod(20, 2)).toBe(4);
  });

  it('toggles a cell, keeping roster order, and flags wrong head-counts', () => {
    const order = ids(6);
    let plan = generatePlan({ playerIds: order, shape: shape({ periods: 1, shiftsPerPeriod: 1 }) });
    plan = toggleCell(plan, 0, 'p6', order);
    expect(plan.shifts[0]).toEqual(['p1', 'p2', 'p3', 'p4', 'p5', 'p6']);
    expect(badShifts(plan, 5)).toEqual([0]);
    plan = toggleCell(plan, 0, 'p1', order);
    expect(plan.shifts[0]).toEqual(['p2', 'p3', 'p4', 'p5', 'p6']);
    expect(badShifts(plan, 5)).toEqual([]);
  });

  it('knows when a plan no longer fits the players or game shape', () => {
    const plan = generatePlan({ playerIds: ids(8), shape: shape() });
    expect(planFits(plan, ids(8), shape())).toBe(true);
    expect(planFits(plan, ids(7), shape())).toBe(false); // p8 can't come
    expect(planFits(plan, ids(9), shape())).toBe(false); // p9 showed up but has no minutes
    expect(planFits(plan, ids(8), shape({ shiftsPerPeriod: 3 }))).toBe(false);
    expect(planFits(undefined, ids(8), shape())).toBe(false);
  });
});

describe('swapInShift', () => {
  const order = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
  const plan = { shiftsPerPeriod: 2, shifts: [['a', 'b', 'c', 'd', 'e'], ['a', 'b', 'c', 'd', 'f']] };
  it('takes one player off and puts another on in one step, keeping the head-count', () => {
    const p = swapInShift(plan, 1, 'b', 'g', order);
    expect(p.shifts[1]).toEqual(['a', 'c', 'd', 'f', 'g']);
    expect(p.shifts[0]).toBe(plan.shifts[0]);
  });
  it('ignores swaps that are not one-on/one-off', () => {
    expect(swapInShift(plan, 1, 'g', 'b', order)).toBe(plan); // g isn't on court
    expect(swapInShift(plan, 1, 'a', 'b', order)).toBe(plan); // b already on
    expect(swapInShift(plan, 9, 'a', 'g', order)).toBe(plan);
  });
});

describe('fixed number of changes per shift', () => {
  const shapeK = (k: number, spp = 2) => ({ periods: 4, periodMinutes: 8, onCourt: 5, shiftsPerPeriod: spp, subsPerShift: k });
  const changes = (plan: { shifts: string[][] }) =>
    plan.shifts.slice(1).map((s, i) => s.filter(id => !plan.shifts[i].includes(id)).length);

  it('changes exactly 2 in / 2 out at every change by default setting', () => {
    for (const n of [7, 8, 9, 10, 11, 12]) {
      const plan = generatePlan({ playerIds: ids(n), shape: shapeK(2) });
      expect(new Set(changes(plan))).toEqual(new Set([2]));
      expect(badShifts(plan, 5)).toEqual([]);
      expect(plan.subsPerShift).toBe(2);
    }
  });

  /** Was any player taken off while someone who had been on longer stayed on? */
  const offNotLongest = (plan: { shifts: string[][] }) => {
    let bad = 0;
    for (let i = 1; i < plan.shifts.length; i++) {
      const prev = plan.shifts[i - 1];
      const stint = (id: string) => { let n = 0; for (let j = i - 1; j >= 0 && plan.shifts[j].includes(id); j--) n++; return n; };
      const off = prev.filter(id => !plan.shifts[i].includes(id));
      const stay = prev.filter(id => plan.shifts[i].includes(id));
      if (off.length && stay.length && Math.min(...off.map(stint)) < Math.max(...stay.map(stint))) bad++;
    }
    return bad;
  };

  /** Was anyone brought on while someone who had waited longer stayed on the bench? */
  const inNotLongest = (plan: { shifts: string[][] }, all: string[]) => {
    let bad = 0;
    for (let i = 1; i < plan.shifts.length; i++) {
      const prev = plan.shifts[i - 1];
      const wait = (id: string) => { let n = 0; for (let j = i - 1; j >= 0 && !plan.shifts[j].includes(id); j--) n++; return n; };
      const came = plan.shifts[i].filter(id => !prev.includes(id));
      const left = all.filter(id => !prev.includes(id) && !plan.shifts[i].includes(id));
      if (came.length && left.length && Math.min(...came.map(wait)) < Math.max(...left.map(wait))) bad++;
    }
    return bad;
  };

  it('always takes off the longest on court and brings on the longest on the bench', () => {
    for (const k of [1, 2, 3]) for (const spp of [2, 3]) for (const n of [6, 7, 8, 9, 10, 11, 12]) {
      const plan = generatePlan({ playerIds: ids(n), shape: shapeK(k, spp) });
      expect(offNotLongest(plan)).toBe(0);
      expect(inNotLongest(plan, ids(n))).toBe(0);
    }
  });

  it('reaches the most even minutes possible under those rules (checked by exhaustive search)', () => {
    // Best possible spread (in shifts) per squad size, found by exhaustive search.
    const best: Record<string, Record<number, number>> = {
      '2x2': { 6: 1, 7: 1, 8: 0, 9: 1, 10: 2, 11: 3, 12: 2 },
      '2x3': { 6: 1, 7: 1, 8: 0, 9: 1, 10: 0, 11: 1, 12: 1 },
      '3x2': { 6: 0, 7: 1, 8: 1, 9: 2, 10: 0, 11: 1, 12: 0 },
      '3x3': { 6: 0, 7: 1, 8: 1, 9: 1, 10: 0, 11: 1, 12: 0 },
    };
    for (const [key, table] of Object.entries(best)) {
      const [spp, k] = key.split('x').map(Number);
      for (const [n, spread] of Object.entries(table)) {
        expect([key, +n, planSpread(generatePlan({ playerIds: ids(+n), shape: shapeK(k, spp) }), ids(+n))]).toEqual([key, +n, spread]);
      }
    }
  });

  it('gives exactly equal minutes when possible (8 players with 2 changes, 10 with 3)', () => {
    expect(planSpread(generatePlan({ playerIds: ids(8), shape: shapeK(2) }), ids(8))).toBe(0);
    expect(planSpread(generatePlan({ playerIds: ids(10), shape: shapeK(3) }), ids(10))).toBe(0);
  });

  it('changes fewer when the bench is smaller than the setting', () => {
    const plan = generatePlan({ playerIds: ids(6), shape: shapeK(2) });
    expect(new Set(changes(plan))).toEqual(new Set([1]));
  });

  it('flags plans that cannot be even (1 change, 12 players)', () => {
    expect(planSpread(generatePlan({ playerIds: ids(12), shape: shapeK(1) }), ids(12))).toBeGreaterThan(1);
  });

  it('a plan made with another number of changes no longer fits that setting', () => {
    const plan = generatePlan({ playerIds: ids(8), shape: shapeK(2) });
    expect(planFits(plan, ids(8), shapeK(2))).toBe(true);
    expect(planFits(plan, ids(8), shapeK(3))).toBe(false);
  });
});

describe('random start and locking', () => {
  const shape2 = { periods: 4, periodMinutes: 8, onCourt: 5, shiftsPerPeriod: 2, subsPerShift: 2 };
  const seq = (vals: number[]) => { let i = 0; return () => vals[i++ % vals.length]; };

  it('draws a random starting five, kept in roster order', () => {
    const a = randomStart(ids(8), 5, seq([0.9, 0.1, 0.5, 0.3, 0.7, 0.2, 0.6]));
    const b = randomStart(ids(8), 5, seq([0.1, 0.9, 0.2, 0.8, 0.3, 0.7, 0.4]));
    expect(a.length).toBe(5);
    expect(a).toEqual(ids(8).filter(id => a.includes(id)));
    expect(a).not.toEqual(b);
  });

  it('plans the rest from a given start, with even minutes', () => {
    const start = ['p4', 'p5', 'p6', 'p7', 'p8'];
    const plan = planRest({ playerIds: ids(8), shape: shape2, locked: 0, start });
    expect(plan.shifts[0]).toEqual(start);
    expect(plan.locked).toBeUndefined();
    expect(planSpread(plan, ids(8))).toBe(0);
  });

  it('keeps locked shifts exactly and re-plans only after them, still even', () => {
    let plan = planRest({ playerIds: ids(8), shape: shape2, locked: 0, start: ids(5) });
    // Coach edits shift 2 (index 1), locks shifts 1–2, plans the rest.
    plan = swapInShift(plan, 1, plan.shifts[1][0], plan.shifts[0].find(id => !plan.shifts[1].includes(id)) ?? 'p1', ids(8));
    const locked = plan.shifts.slice(0, 2);
    const next = planRest({ plan, playerIds: ids(8), shape: shape2, locked: 2 });
    expect(next.locked).toBe(2);
    expect(next.shifts.slice(0, 2)).toEqual(locked);
    expect(next.shifts.length).toBe(8);
    expect(badShifts(next, 5)).toEqual([]);
    expect(planSpread(next, ids(8))).toBeLessThanOrEqual(1);
  });

  it('locking every shift leaves the plan as it is', () => {
    const plan = planRest({ playerIds: ids(8), shape: shape2, locked: 0, start: ids(5) });
    const all = planRest({ plan, playerIds: ids(8), shape: shape2, locked: 8 });
    expect(all.shifts).toEqual(plan.shifts);
  });
});
