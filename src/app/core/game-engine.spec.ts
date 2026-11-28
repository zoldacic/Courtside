import {
  MINUTE, addShift, canAddShift, canRemoveLastShift, removeLastShift, addPlayer, createPlanMidGame, hasPeriodMinutes, minutesByPeriod, followManualChange, isPlannedSwap, lockAndReplan, sendOut, swapGamePlan, switchNow, unlockGameShift, replanRest as replanRestFn, currentShift, toggleGamePlanCell, nextPlannedChange, planIsStale, plannedCourt, replanRest, averagePlayedMs, bench, createGame, finishGame, formatClock, isSubDue,
  markAvailable, markUnavailable, pauseClock, periodRemainingMs, seasonStats, sendIn, startClock,
  substitute, suggestStarters, suggestSubs, tick, totalElapsedMs, undoLastSub,
} from './game-engine';
import { Game, Player } from './models';

const players: Player[] = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((id, i) => ({
  id, name: id.toUpperCase(), number: String(i + 1), plays: true, coach: false,
}));

function newGame(overrides: Partial<Parameters<typeof createGame>[0]> = {}): Game {
  return createGame({
    id: 'g1',
    now: 0,
    settings: { periods: 2, periodMinutes: 10, onCourt: 5, subEveryMinutes: 4 },
    players,
    starters: ['a', 'b', 'c', 'd', 'e'],
    ...overrides,
  });
}

describe('game clock', () => {
  it('does not count time before tip-off or while paused', () => {
    let g = newGame();
    g = tick(g, 60_000);
    expect(totalElapsedMs(g)).toBe(0);
    g = startClock(g, 100_000);
    g = pauseClock(g, 160_000);
    g = tick(g, 999_000);
    expect(totalElapsedMs(g)).toBe(60_000);
    expect(g.status).toBe('paused');
  });

  it('credits court time to players on court and bench time to the bench', () => {
    let g = startClock(newGame(), 0);
    g = tick(g, 3 * MINUTE);
    expect(g.clocks['a'].playedMs).toBe(3 * MINUTE);
    expect(g.clocks['a'].benchMs).toBe(0);
    expect(g.clocks['f'].playedMs).toBe(0);
    expect(g.clocks['f'].benchMs).toBe(3 * MINUTE);
  });

  it('stops exactly at the end of a period and starts the next one after the break', () => {
    let g = startClock(newGame(), 0);
    g = tick(g, 12 * MINUTE); // app closed past the buzzer
    expect(g.status).toBe('break');
    expect(g.clocks['a'].playedMs).toBe(10 * MINUTE);
    expect(periodRemainingMs(g)).toBe(0);
    g = startClock(g, 20 * MINUTE);
    expect(g.period).toBe(1);
    expect(periodRemainingMs(g)).toBe(10 * MINUTE);
    g = tick(g, 25 * MINUTE);
    expect(totalElapsedMs(g)).toBe(15 * MINUTE);
  });

  it('finishes after the last period', () => {
    let g = startClock(newGame(), 0);
    g = tick(g, 10 * MINUTE);
    g = startClock(g, 10 * MINUTE);
    g = tick(g, 30 * MINUTE);
    expect(g.status).toBe('finished');
    expect(g.clocks['a'].playedMs).toBe(20 * MINUTE);
  });

  it('can be ended early', () => {
    let g = startClock(newGame(), 0);
    g = finishGame(g, 2 * MINUTE);
    expect(g.status).toBe('finished');
    expect(g.clocks['a'].playedMs).toBe(2 * MINUTE);
  });
});

describe('substitutions', () => {
  it('swaps a court and bench player into the same slot and resets stints', () => {
    let g = startClock(newGame(), 0);
    g = tick(g, 2 * MINUTE);
    g = substitute(g, 'c', 'f');
    expect(g.onCourt).toEqual(['a', 'b', 'f', 'd', 'e']);
    expect(g.clocks['c'].stintMs).toBe(0);
    expect(g.subs).toEqual([{ atMs: 2 * MINUTE, period: 0, outId: 'c', inId: 'f' }]);
    g = tick(g, 3 * MINUTE);
    expect(g.clocks['f'].playedMs).toBe(MINUTE);
    expect(g.clocks['c'].playedMs).toBe(2 * MINUTE);
  });

  it('treats a swap before tip-off as a lineup change, not a sub', () => {
    const g = substitute(newGame(), 'a', 'f');
    expect(g.starters).toEqual(['f', 'b', 'c', 'd', 'e']);
    expect(g.subs).toEqual([]);
  });

  it('ignores invalid swaps', () => {
    const g = newGame();
    expect(substitute(g, 'f', 'g')).toBe(g); // f is not on court
    expect(substitute(g, 'a', 'b')).toBe(g); // b is not on the bench
  });

  it('undoes the last sub', () => {
    let g = substitute(startClock(newGame(), 0), 'a', 'f');
    g = undoLastSub(g);
    expect(g.onCourt).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(g.subs).toEqual([]);
    expect(g.lastSubAtMs).toBe(0);
  });

  it('fills an empty court slot before tip-off and records them as a starter', () => {
    let g = newGame({ starters: ['a', 'b'] });
    g = sendIn(g, 'f');
    expect(g.onCourt).toEqual(['a', 'b', 'f']);
    expect(g.starters).toEqual(['a', 'b', 'f']);
  });

  it('reminds when the interval has passed and resets after a sub', () => {
    let g = startClock(newGame(), 0);
    g = tick(g, 3 * MINUTE);
    expect(isSubDue(g)).toBe(false);
    g = tick(g, 4 * MINUTE);
    expect(isSubDue(g)).toBe(true);
    g = substitute(g, 'a', 'f');
    expect(isSubDue(g)).toBe(false);
  });

  it('never reminds when the bench is empty or reminders are off', () => {
    let g = startClock(newGame({ players: players.slice(0, 5) }), 0);
    expect(isSubDue(tick(g, 9 * MINUTE))).toBe(false);
    g = startClock(newGame({ settings: { periods: 2, periodMinutes: 10, onCourt: 5, subEveryMinutes: 0 } }), 0);
    expect(isSubDue(tick(g, 9 * MINUTE))).toBe(false);
  });

  it('suggests taking off the most-played players for the least-played', () => {
    let g = startClock(newGame(), 0);
    g = tick(g, MINUTE);
    g = substitute(g, 'a', 'f'); // a: 1 min, f joins at 0
    g = tick(g, 4 * MINUTE);
    // played: b..e=5, f=4 (court); a=1, g=0 (bench) → g on for one of b..e, then a for another
    const s = suggestSubs(g);
    expect(s[0].inId).toBe('g');
    expect(['b', 'c', 'd', 'e']).toContain(s[0].outId);
    expect(s[1]).toEqual(expect.objectContaining({ inId: 'a' }));
    expect(s.length).toBe(2);
  });

  it('suggests nothing when minutes are even', () => {
    const g = startClock(newGame({ players: players.slice(0, 5) }), 0);
    expect(suggestSubs(tick(g, 5 * MINUTE))).toEqual([]);
  });
});

describe('availability', () => {
  it('stops counting bench time for unavailable players and leaves them out of suggestions', () => {
    let g = startClock(newGame(), 0);
    g = markUnavailable(g, 'g');
    g = tick(g, 5 * MINUTE);
    expect(g.clocks['g'].benchMs).toBe(0);
    expect(bench(g)).toEqual(['f']);
    expect(suggestSubs(g).map(s => s.inId)).toEqual(['f']);
  });

  it('refuses to mark a court player unavailable', () => {
    const g = newGame();
    expect(markUnavailable(g, 'a')).toBe(g);
  });

  it('brings players back and adds late arrivals', () => {
    let g = markUnavailable(newGame(), 'g');
    g = markAvailable(g, 'g');
    expect(bench(g)).toEqual(['f', 'g']);
    g = addPlayer(g, { id: 'h', name: 'H', number: '8', plays: true, coach: false });
    expect(bench(g)).toEqual(['f', 'g', 'h']);
    expect(g.clocks['h'].playedMs).toBe(0);
  });

  it('averages playing time over available players', () => {
    let g = startClock(newGame({ players: players.slice(0, 6) }), 0);
    g = tick(g, 6 * MINUTE);
    expect(averagePlayedMs(g)).toBe((5 * 6 * MINUTE) / 6);
  });
});

describe('season', () => {
  function played(starters: string[], minutes: Record<string, number>): Game {
    const g = newGame({ starters });
    const clocks = { ...g.clocks };
    for (const [id, m] of Object.entries(minutes)) clocks[id] = { playedMs: m * MINUTE, benchMs: 0, stintMs: 0 };
    return { ...g, clocks, status: 'finished' };
  }

  it('totals minutes, games and starts', () => {
    const s = seasonStats([played(['a', 'b', 'c', 'd', 'e'], { a: 10, f: 4 }), played(['a', 'b', 'c', 'd', 'f'], { a: 6 })]);
    expect(s.get('a')).toEqual({ playerId: 'a', games: 2, playedMs: 16 * MINUTE, starts: 2 });
    expect(s.get('f')).toEqual({ playerId: 'f', games: 2, playedMs: 4 * MINUTE, starts: 1 });
    expect(s.get('g')!.starts).toBe(0);
  });

  it('suggests starters who have started least, then played least', () => {
    const history = [played(['a', 'b', 'c', 'd', 'e'], { a: 10, b: 9, c: 8, d: 7, e: 6, f: 2, g: 5 })];
    expect(suggestStarters(players.map(p => p.id), history, 5)).toEqual(['f', 'g', 'e', 'd', 'c']);
  });

  it('uses roster order with no history', () => {
    expect(suggestStarters(['c', 'a', 'b'], [], 2)).toEqual(['c', 'a']);
  });
});

describe('formatClock', () => {
  it('formats minutes and seconds', () => {
    expect(formatClock(0)).toBe('0:00');
    expect(formatClock(65_999)).toBe('1:05');
    expect(formatClock(10 * MINUTE)).toBe('10:00');
    expect(formatClock(-5)).toBe('0:00');
  });
});

describe('following a rotation plan', () => {
  const plan = {
    shiftMs: 5 * MINUTE,
    shiftsPerPeriod: 2,
    shifts: [['a', 'b', 'c', 'd', 'e'], ['a', 'b', 'f', 'g', 'e'], ['c', 'd', 'f', 'g', 'e'], ['a', 'b', 'c', 'd', 'f']],
  };
  const planned = () => createGame({
    id: 'g', now: 0, settings: { periods: 2, periodMinutes: 10, onCourt: 5, subEveryMinutes: 4 },
    players, starters: ['g', 'f'], plan,
  });

  it('starts with the first shift of the plan', () => {
    expect(planned().onCourt).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  it('suggests exactly the planned swaps when a new shift starts, and buzzes once', () => {
    let g = startClock(planned(), 0);
    g = tick(g, 4 * MINUTE);
    expect(isSubDue(g)).toBe(false);
    expect(nextPlannedChange(g)).toEqual({ atMs: 5 * MINUTE, inIds: ['f', 'g'], outIds: ['c', 'd'] });
    g = tick(g, 5 * MINUTE);
    expect(currentShift(g)!.index).toBe(1);
    expect(suggestSubs(g)).toEqual([{ outId: 'c', inId: 'f' }, { outId: 'd', inId: 'g' }]);
    expect(isSubDue(g)).toBe(true);
    g = substitute(g, 'c', 'f');
    expect(isSubDue(g)).toBe(false); // coach acted this shift — no more nagging
    expect(suggestSubs(g)).toEqual([{ outId: 'd', inId: 'g' }]);
  });

  it('fills a planned spot of an injured player with whoever has played least', () => {
    let g = startClock(planned(), 0);
    g = tick(g, 5 * MINUTE);
    g = markUnavailable(g, 'g');
    expect(plannedCourt(g, 1)).toEqual(['a', 'b', 'f', 'e', 'c']);
    expect(planIsStale(g)).toBe(true);
  });

  it('re-plans the rest of the game evenly from minutes played', () => {
    let g = startClock(planned(), 0);
    g = tick(g, 5 * MINUTE); // a–e have 5 min, f g 0
    g = markUnavailable(g, 'g');
    g = replanRest(g);
    expect(g.plan!.shifts[0]).toEqual(plan.shifts[0]);
    const later = g.plan!.shifts.slice(1);
    expect(later.every(s => s.length === 5 && !s.includes('g'))).toBe(true);
    expect(later[0]).toContain('f');
    expect(planIsStale(g)).toBe(false);
  });

  it('lets the coach change the current and later shifts, never played ones', () => {
    let g = startClock(planned(), 0);
    g = tick(g, 6 * MINUTE); // in shift 1
    const before = g.plan!.shifts[0];
    expect(toggleGamePlanCell(g, 0, 'f')).toBe(g);
    g = toggleGamePlanCell(g, 2, 'a');
    expect(g.plan!.shifts[2]).toEqual(['a', 'c', 'd', 'e', 'f', 'g']);
    g = toggleGamePlanCell(g, 2, 'g');
    expect(g.plan!.shifts[2]).toEqual(['a', 'c', 'd', 'e', 'f']);
    expect(g.plan!.shifts[0]).toBe(before);
    // Editing the current shift changes what is suggested right now: keep c on, don't bring f in.
    expect(suggestSubs(g)).toEqual([{ outId: 'c', inId: 'f' }, { outId: 'd', inId: 'g' }]);
    g = toggleGamePlanCell(g, 1, 'f');
    g = toggleGamePlanCell(g, 1, 'c');
    expect(suggestSubs(g)).toEqual([{ outId: 'd', inId: 'g' }]);
  });
});

describe('creating a plan in the middle of a game', () => {
  it('starts from who is on court and evens out minutes for the rest', () => {
    let g = startClock(newGame(), 0);
    g = tick(g, 3 * MINUTE); // a–e 3 min, f g 0
    g = createPlanMidGame(g, 2);
    expect(g.plan!.shiftMs).toBe(5 * MINUTE);
    expect(g.plan!.shifts.length).toBe(4);
    expect(g.plan!.shifts[0]).toEqual(g.onCourt); // shift in progress = reality
    expect(g.plan!.shifts[1]).toEqual(expect.arrayContaining(['f', 'g']));
    expect(g.plan!.shifts.slice(1).every(s => s.length === 5)).toBe(true);
    expect(createPlanMidGame(g)).toBe(g);
  });
});


describe('plan before tip-off', () => {
  const plan = { shiftMs: 5 * MINUTE, shiftsPerPeriod: 2, shifts: [['a', 'b', 'c', 'd', 'e'], ['a', 'b', 'f', 'g', 'e'], ['c', 'd', 'f', 'g', 'e'], ['a', 'b', 'c', 'd', 'f']] };
  const ready = () => createGame({
    id: 'g', now: 0, settings: { periods: 2, periodMinutes: 10, onCourt: 5, subEveryMinutes: 4 }, players, starters: [], plan,
  });

  it('editing the first shift changes the starting lineup', () => {
    let g = ready();
    g = toggleGamePlanCell(g, 0, 'a'); // a off → plan has 4, court filled from the bench
    expect(g.plan!.shifts[0]).toEqual(['b', 'c', 'd', 'e']);
    expect(g.onCourt).toEqual(['b', 'c', 'd', 'e']); // the gap shows on court too
    g = toggleGamePlanCell(g, 0, 'g');
    expect(g.onCourt).toEqual(['b', 'c', 'd', 'e', 'g']);
    expect(g.starters).toEqual(g.onCourt);
  });

  it('changing the lineup on court updates the first shift of the plan', () => {
    let g = substitute(ready(), 'a', 'f');
    expect(g.plan!.shifts[0]).toEqual(['f', 'b', 'c', 'd', 'e']);
    g = sendOut(g, 'b');
    expect(g.plan!.shifts[0]).toEqual(['f', 'c', 'd', 'e']);
    expect(g.plan!.shifts[1]).toEqual(plan.shifts[1]);
  });

  it('a plan made before tip-off sets the starting lineup', () => {
    const g = createPlanMidGame(createGame({
      id: 'g', now: 0, settings: { periods: 2, periodMinutes: 10, onCourt: 5, subEveryMinutes: 4 }, players, starters: ['a', 'b', 'c', 'd', 'e'],
    }), 2);
    expect(g.onCourt).toEqual(g.plan!.shifts[0]);
    expect(g.plan!.shifts.every(s => s.length === 5)).toBe(true);
  });
});

describe('swapping in a running plan', () => {
  const plan = { shiftMs: 5 * MINUTE, shiftsPerPeriod: 2, shifts: [['a', 'b', 'c', 'd', 'e'], ['a', 'b', 'f', 'g', 'e'], ['c', 'd', 'f', 'g', 'e'], ['a', 'b', 'c', 'd', 'f']] };
  const make = () => createGame({ id: 'g', now: 0, settings: { periods: 2, periodMinutes: 10, onCourt: 5, subEveryMinutes: 4 }, players, starters: [], plan });

  it('swaps in later shifts, not played ones', () => {
    let g = tick(startClock(make(), 0), 6 * MINUTE);
    expect(swapGamePlan(g, 0, 'a', 'f')).toBe(g);
    g = swapGamePlan(g, 2, 'e', 'a');
    expect(g.plan!.shifts[2]).toEqual(['a', 'c', 'd', 'f', 'g']);
  });

  it('before tip-off, swapping in the first shift changes the lineup on court', () => {
    const g = swapGamePlan(make(), 0, 'a', 'g');
    expect(g.onCourt).toEqual(['b', 'c', 'd', 'e', 'g']);
  });
});

describe('lock and re-plan during a game', () => {
  const plan = { shiftMs: 5 * MINUTE, shiftsPerPeriod: 2, subsPerShift: 2, shifts: [['a', 'b', 'c', 'd', 'e'], ['a', 'b', 'f', 'g', 'e'], ['c', 'd', 'f', 'g', 'e'], ['a', 'b', 'c', 'd', 'f']] };
  const make = () => createGame({ id: 'g', now: 0, settings: { periods: 2, periodMinutes: 10, onCourt: 5, subEveryMinutes: 4 }, players, starters: [], plan });

  it('keeps shifts up to the locked one and re-plans the rest', () => {
    let g = tick(startClock(make(), 0), 2 * MINUTE);
    g = lockAndReplan(g, 1);
    expect(g.plan!.shifts[1]).toEqual(plan.shifts[1]);
    expect(g.plan!.shifts.slice(2).every(s => s.length === 5)).toBe(true);
    expect(lockAndReplan(tick(g, 6 * MINUTE), 0)).toEqual(tick(g, 6 * MINUTE)); // shift 0 is over
  });

  it('before tip-off, locking the first shift keeps the lineup and plans the rest', () => {
    const g = lockAndReplan(make(), 0);
    expect(g.plan!.shifts[0]).toEqual(plan.shifts[0]);
    expect(g.onCourt).toEqual(plan.shifts[0]);
  });
});

describe('switch now (Byt nu)', () => {
  const plan = { shiftMs: 5 * MINUTE, shiftsPerPeriod: 2, shifts: [['a', 'b', 'c', 'd', 'e'], ['a', 'b', 'f', 'g', 'e'], ['c', 'd', 'f', 'g', 'e'], ['a', 'b', 'c', 'd', 'f']] };
  const make = () => createGame({ id: 'g', now: 0, settings: { periods: 2, periodMinutes: 10, onCourt: 5, subEveryMinutes: 4 }, players, starters: [], plan });

  it('early: brings the next change forward and re-times the rest evenly', () => {
    let g = tick(startClock(make(), 0), 2 * MINUTE);
    g = switchNow(g);
    expect([...g.onCourt].sort()).toEqual(['a', 'b', 'e', 'f', 'g']);
    expect(g.plan!.starts).toEqual([0, 2 * MINUTE, 8 * MINUTE, 14 * MINUTE]);
    expect(currentShift(g)!.index).toBe(1);
    expect(isSubDue(g)).toBe(false);
    expect(nextPlannedChange(g)!.atMs).toBe(8 * MINUTE);
    // The clock keeps going: the next change comes at the new time.
    g = tick(g, 8 * MINUTE);
    expect(currentShift(g)!.index).toBe(2);
    expect(isSubDue(g)).toBe(true);
  });

  it('late: makes the due change now and re-times from this moment', () => {
    let g = tick(startClock(make(), 0), 6 * MINUTE); // shift 1 began at 5:00, not made yet
    expect(isSubDue(g)).toBe(true);
    g = switchNow(g);
    expect([...g.onCourt].sort()).toEqual(['a', 'b', 'e', 'f', 'g']);
    const st = g.plan!.starts!;
    expect(st[0]).toBe(0);
    expect(st[1]).toBe(6 * MINUTE);
    expect(st[2]).toBeCloseTo(6 * MINUTE + (14 * MINUTE) / 3);
    expect(st[3]).toBeCloseTo(6 * MINUTE + (28 * MINUTE) / 3);
    expect(isSubDue(g)).toBe(false);
  });

  it('does nothing before tip-off or after the last change', () => {
    expect(switchNow(make())).toEqual(make());
    let g = tick(startClock(make(), 0), 10 * MINUTE); // end of period 1 (break)
    g = startClock(g, 10 * MINUTE);
    g = tick(g, 16 * MINUTE); // period 2, last shift (starts 15:00)
    expect(currentShift(g)!.index).toBe(3);
    g = switchNow(g); // makes the due last-shift change
    expect(switchNow(g)).toBe(g);
  });
});

describe('locks during a game', () => {
  const plan = { shiftMs: 5 * MINUTE, shiftsPerPeriod: 2, subsPerShift: 2, shifts: [['a', 'b', 'c', 'd', 'e'], ['a', 'b', 'f', 'g', 'e'], ['c', 'd', 'f', 'g', 'e'], ['a', 'b', 'c', 'd', 'f']] };
  const make = () => createGame({ id: 'g', now: 0, settings: { periods: 2, periodMinutes: 10, onCourt: 5, subEveryMinutes: 4 }, players, starters: [], plan });

  it('remembers locked shifts, and re-planning keeps them', () => {
    let g = tick(startClock(make(), 0), MINUTE);
    g = swapGamePlan(g, 2, 'c', 'a'); // coach edits shift 3
    const edited = g.plan!.shifts[2];
    g = lockAndReplan(g, 2);
    expect(g.plan!.locked).toBe(3);
    expect(g.plan!.shifts[2]).toEqual(edited);
    g = replanRestFn(g);
    expect(g.plan!.shifts[2]).toEqual(edited);
    g = unlockGameShift(g, 2);
    expect(g.plan!.locked).toBe(2);
  });
});

describe('manual swaps during play update the plan', () => {
  const plan = { shiftMs: 5 * MINUTE, shiftsPerPeriod: 2, subsPerShift: 2, shifts: [['a', 'b', 'c', 'd', 'e'], ['a', 'b', 'f', 'g', 'e'], ['c', 'd', 'f', 'g', 'e'], ['a', 'b', 'c', 'd', 'f']] };
  const make = () => createGame({ id: 'g', now: 0, settings: { periods: 2, periodMinutes: 10, onCourt: 5, subEveryMinutes: 4 }, players, starters: [], plan });

  it('tells planned swaps from manual ones', () => {
    const g = tick(startClock(make(), 0), 6 * MINUTE); // shift 1 wants f, g in for c, d
    expect(isPlannedSwap(g, 'c', 'f')).toBe(true);
    expect(isPlannedSwap(g, 'a', 'f')).toBe(false); // a should stay on
    expect(isPlannedSwap(g, 'e', 'f')).toBe(false); // e should stay on
  });

  it('a manual swap becomes the current shift and the rest is re-planned', () => {
    let g = tick(startClock(make(), 0), 2 * MINUTE);
    g = followManualChange(substitute(g, 'a', 'g')); // coach takes a off early
    expect(g.plan!.shifts[0]).toEqual(g.onCourt);
    expect(suggestSubs(g)).toEqual([]); // no "swap back" suggestion
    expect(isSubDue(g)).toBe(false);
    expect(g.plan!.shifts.slice(1).every(s => s.length === 5)).toBe(true);
    // g has just come on: the next shift keeps g on (longest on court goes off first).
    expect(g.plan!.shifts[1]).toContain('g');
  });

  it('keeps locked shifts when re-planning after a manual swap', () => {
    let g = tick(startClock(make(), 0), MINUTE);
    g = lockAndReplan(g, 2);
    const locked2 = g.plan!.shifts[2];
    g = followManualChange(substitute(g, 'b', 'f'));
    expect(g.plan!.shifts[2]).toEqual(locked2);
  });

  it('does nothing before tip-off (the lineup already syncs with the plan)', () => {
    const g = make();
    expect(followManualChange(g)).toBe(g);
  });
});

describe('minutes per period', () => {
  it('records court time in the period it was played', () => {
    let g = startClock(newGame(), 0);
    g = tick(g, 4 * MINUTE);
    g = substitute(g, 'a', 'f');
    g = tick(g, 12 * MINUTE); // period 1 ends at 10:00
    g = startClock(g, 12 * MINUTE); // period 2
    g = tick(g, 15 * MINUTE);
    expect(minutesByPeriod(g, 'a')).toEqual([4 * MINUTE, 0]);
    expect(minutesByPeriod(g, 'f')).toEqual([6 * MINUTE, 3 * MINUTE]);
    expect(minutesByPeriod(g, 'b')).toEqual([10 * MINUTE, 3 * MINUTE]);
    expect(minutesByPeriod(g, 'g')).toEqual([0, 0]);
    expect(hasPeriodMinutes(g)).toBe(true);
  });

  it('knows when an older game has only totals', () => {
    const g = startClock(newGame(), 0);
    const old = { ...g, clocks: { ...g.clocks, a: { playedMs: 5 * MINUTE, benchMs: 0, stintMs: 0 } } };
    expect(minutesByPeriod(old, 'a')).toBeNull();
    expect(hasPeriodMinutes(old)).toBe(false);
  });
});


describe('extra changes late in a game', () => {
  const plan = { shiftMs: 5 * MINUTE, shiftsPerPeriod: 2, subsPerShift: 2, shifts: [['a', 'b', 'c', 'd', 'e'], ['a', 'b', 'f', 'g', 'e'], ['c', 'd', 'f', 'g', 'e'], ['a', 'b', 'c', 'd', 'f']] };
  const make = () => createGame({ id: 'g', now: 0, settings: { periods: 2, periodMinutes: 10, onCourt: 5, subEveryMinutes: 4 }, players, starters: [], plan });
  /** In the last shift (starts 15:00), its change made, at 16:00. */
  const lastShift = () => {
    let g = tick(startClock(make(), 0), 10 * MINUTE);
    g = tick(startClock(g, 10 * MINUTE), 16 * MINUTE);
    return switchNow(g);
  };

  it('adds a shift after the last one, splitting the time left from now', () => {
    const g0 = lastShift();
    expect(canAddShift(g0)).toBe(true);
    const g = addShift(g0);
    expect(g.plan!.shifts.length).toBe(5);
    expect(g.plan!.starts!.slice(3)).toEqual([16 * MINUTE, 18 * MINUTE]);
    expect(nextPlannedChange(g)!.atMs).toBe(18 * MINUTE);
    // The new lineup changes exactly two: longest on court out, longest on the bench in.
    const [prev, next] = [g.plan!.shifts[3], g.plan!.shifts[4]];
    expect(next.length).toBe(5);
    expect(next.filter(id => !prev.includes(id)).length).toBe(2);
    expect(next.filter(id => !prev.includes(id)).sort()).toEqual(['e', 'g']);
    // At the new time it is due like any other change; "Byt nu" makes it.
    const t = tick(g, 18 * MINUTE);
    expect(isSubDue(t)).toBe(true);
    expect([...switchNow(t).onCourt].sort()).toEqual([...next].sort());
  });

  it('can add several, each sharing the time left; re-planning keeps the count', () => {
    let g = addShift(addShift(lastShift()));
    expect(g.plan!.shifts.length).toBe(6);
    expect(g.plan!.starts!.slice(3)).toEqual([16 * MINUTE, 17 * MINUTE + 20_000, 18 * MINUTE + 40_000]);
    g = replanRest(g);
    expect(g.plan!.shifts.length).toBe(6);
    expect(g.plan!.shifts.every(s => s.length === 5)).toBe(true);
  });

  it('removes an added shift that has not started, but never a planned one', () => {
    expect(canRemoveLastShift(lastShift())).toBe(false);
    const g = addShift(lastShift());
    expect(canRemoveLastShift(g)).toBe(true);
    const back = removeLastShift(g);
    expect(back.plan!.shifts.length).toBe(4);
    expect(currentShift(back)!.nextMs).toBe(20 * MINUTE);
    expect(canRemoveLastShift(tick(g, 18 * MINUTE))).toBe(false);
  });

  it('only live, and only with time left', () => {
    expect(canAddShift(make())).toBe(false);
    let g = lastShift();
    g = tick(g, 19 * MINUTE + 50_000);
    expect(canAddShift(g)).toBe(false);
    expect(addShift(g)).toBe(g);
  });
});
