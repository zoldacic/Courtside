import { DEFAULT_SETTINGS } from './game-engine';
import { KEYS, SCHEMA_VERSION, loadState, normalizeGame, normalizeMatch, normalizeState } from './persist';

/** Exactly what the first published version (schema 0, no cs.schema key) wrote to the phone. */
const V0 = {
  [KEYS.roster]: JSON.stringify([{ id: 'p1', name: 'Alva', number: '4' }, { id: 'p2', name: 'Elias', number: '7' }]),
  [KEYS.matches]: JSON.stringify([{
    id: 'm1', date: '2026-12-05', time: '10:30', location: 'Hall', opponent: 'Luleå', home: false,
    playerIds: ['p1', 'p2'], kiosk: [], table: [], cars: [{ id: 'c1', driver: 'Anna', seats: 3 }],
  }]),
  [KEYS.history]: JSON.stringify([{
    id: 'g1', createdAt: 1, opponent: 'X', settings: { periods: 4, periodMinutes: 8, onCourt: 5, subEveryMinutes: 4 },
    players: [{ id: 'p1', name: 'Alva', number: '4' }], available: ['p1'], onCourt: ['p1'], starters: ['p1'],
    period: 3, periodElapsedMs: 480000, status: 'finished', lastTick: null, lastSubAtMs: 0,
    clocks: { p1: { playedMs: 1920000, benchMs: 0, stintMs: 0 } }, subs: [],
  }]),
  [KEYS.settings]: JSON.stringify({ periods: 4, periodMinutes: 6, onCourt: 4, subEveryMinutes: 3 }),
};

function seed(data: Record<string, string>): void {
  localStorage.clear();
  for (const [k, v] of Object.entries(data)) localStorage.setItem(k, v);
}

describe('loadState', () => {
  beforeEach(() => localStorage.clear());

  it('keeps everything saved by the previous version', () => {
    seed(V0);
    const s = loadState(localStorage, 1000);
    expect(s.roster.map(p => p.name)).toEqual(['Alva', 'Elias']);
    expect(s.roster.every(p => p.plays && !p.coach)).toBe(true);
    expect(s.matches[0]).toEqual({ ...JSON.parse(V0[KEYS.matches])[0], coachIds: [], noRideIds: [] });
    expect(s.history[0].clocks['p1'].playedMs).toBe(1920000);
    expect(s.settings).toEqual({ periods: 4, periodMinutes: 6, onCourt: 4, subEveryMinutes: 3 });
    expect(s.game).toBeNull();
  });

  it('stamps the schema version and keeps a snapshot of the data before upgrading', () => {
    seed(V0);
    loadState(localStorage, 1000);
    expect(localStorage.getItem(KEYS.schema)).toBe(String(SCHEMA_VERSION));
    const snap = JSON.parse(localStorage.getItem('cs.snapshot.v0')!);
    expect(snap.data[KEYS.roster]).toBe(V0[KEYS.roster]);
    // A second start does not snapshot again.
    localStorage.removeItem('cs.snapshot.v0');
    loadState(localStorage, 2000);
    expect(localStorage.getItem('cs.snapshot.v0')).toBeNull();
  });

  it('starts empty on a fresh install without writing snapshots', () => {
    const s = loadState(localStorage, 1000);
    expect(s).toEqual({ roster: [], matches: [], history: [], game: null, settings: DEFAULT_SETTINGS });
    expect(localStorage.getItem('cs.snapshot.v0')).toBeNull();
  });

  it('moves a damaged value aside instead of losing it, and keeps the rest', () => {
    seed({ ...V0, [KEYS.matches]: '[{"id": "m1", broken' });
    const s = loadState(localStorage, 1234);
    expect(s.matches).toEqual([]);
    expect(s.roster.length).toBe(2);
    expect(localStorage.getItem(`cs.corrupt.${KEYS.matches}.1234`)).toBe('[{"id": "m1", broken');
  });

  it('fills in fields an older version never saved', () => {
    seed({ [KEYS.matches]: JSON.stringify([{ id: 'm2', date: '2026-12-01', opponent: 'Umeå' }]) });
    const m = loadState(localStorage).matches[0];
    expect(m).toEqual({
      id: 'm2', date: '2026-12-01', time: '', location: '', opponent: 'Umeå', home: true,
      playerIds: [], coachIds: [], noRideIds: [], kiosk: [], table: [], cars: [],
    });
  });
});

describe('normalizers', () => {
  it('keeps rotation plans on matches and games, drops broken ones', () => {
    const plan = { shiftsPerPeriod: 2, shifts: [['a', 'b'], ['b', 'c']] };
    expect(normalizeMatch({ id: 'm', plan })!.plan).toEqual(plan);
    expect(normalizeMatch({ id: 'm', plan: { shiftsPerPeriod: 0, shifts: [['a']] } })!.plan).toBeUndefined();
    expect(normalizeMatch({ id: 'm' })!.plan).toBeUndefined();
    expect(normalizeMatch({ id: 'm', plan: { ...plan, subsPerShift: 2 } })!.plan).toEqual({ ...plan, subsPerShift: 2 });
    expect(normalizeMatch({ id: 'm', plan: { ...plan, subsPerShift: 9 } })!.plan).toEqual(plan); // nonsense → free
    expect(normalizeMatch({ id: 'm', plan: { ...plan, locked: 1 } })!.plan).toEqual({ ...plan, locked: 1 });
    expect(normalizeMatch({ id: 'm', plan: { ...plan, locked: 7 } })!.plan).toEqual(plan); // more than there are
    const g = normalizeGame({ id: 'g', players: [{ id: 'a', name: 'A', number: '1' }], plan: { ...plan, shiftMs: 240000 } })!;
    expect(g.plan).toEqual({ ...plan, shiftMs: 240000 });
    expect(normalizeGame({ id: 'g', plan })!.plan).toBeUndefined();
    const timed = normalizeGame({ id: 'g', players: [{ id: 'a', name: 'A', number: '1' }], plan: { ...plan, shiftMs: 240000, starts: [0, 100000] } })!;
    expect(timed.plan!.starts).toEqual([0, 100000]);
    const bad = normalizeGame({ id: 'g', players: [{ id: 'a', name: 'A', number: '1' }], plan: { ...plan, shiftMs: 240000, starts: [5, 1] } })!;
    expect(bad.plan!.starts).toBeUndefined();
  });

  it('reads member roles: coaches, player-coaches, never nobody', () => {
    const s = normalizeState({ roster: [
      { id: 'c', name: 'Coach', number: '', plays: false, coach: true },
      { id: 'b', name: 'Both', number: '8', plays: true, coach: true },
      { id: 'x', name: 'Odd', number: '', plays: false, coach: false },
    ] });
    expect(s.roster.map(p => [p.plays, p.coach])).toEqual([[false, true], [true, true], [true, false]]);
  });

  it('drops records without an id and helpers/cars without a name', () => {
    expect(normalizeMatch({ opponent: 'x' })).toBeNull();
    const m = normalizeMatch({
      id: 'm', date: 'not a date', kiosk: [{ name: '' }, { id: 'h', name: 'Lisa' }],
      cars: [{ driver: 'Per', seats: -2 }, { seats: 4 }],
    })!;
    expect(m.date).toBe('1970-01-01');
    expect(m.kiosk).toEqual([{ id: 'h', name: 'Lisa', note: '' }]);
    expect(m.cars).toEqual([{ id: 'Per', driver: 'Per', seats: 0 }]);
  });

  it('keeps a live game running so the clock can catch up, but pauses one it cannot', () => {
    const base = { id: 'g', players: [{ id: 'a', name: 'A', number: '1' }], available: ['a', 'ghost'], onCourt: ['a'] };
    const running = normalizeGame({ ...base, status: 'running', lastTick: 5000 })!;
    expect(running.status).toBe('running');
    expect(running.lastTick).toBe(5000);
    expect(running.available).toEqual(['a']);
    expect(running.clocks['a']).toEqual({ playedMs: 0, benchMs: 0, stintMs: 0 });
    const withPeriods = normalizeGame({ ...base, clocks: { a: { playedMs: 9, benchMs: 0, stintMs: 0, periodMs: [4, 5] } } })!;
    expect(withPeriods.clocks['a'].periodMs).toEqual([4, 5]);
    const broken = normalizeGame({ ...base, clocks: { a: { playedMs: 9, benchMs: 0, stintMs: 0, periodMs: [4, 'x'] } } })!;
    expect(broken.clocks['a'].periodMs).toBeUndefined();
    expect(normalizeGame({ ...base, status: 'running' })!.status).toBe('paused');
    expect(normalizeGame({ ...base, status: 'weird' })!.status).toBe('paused');
  });

  it('clamps settings and normalizes imported backups', () => {
    const s = normalizeState({ roster: [{ id: 'p', name: 'A', number: 4 }, 'junk'], settings: { periods: 99, onCourt: 0 } });
    expect(s.roster).toEqual([{ id: 'p', name: 'A', number: '4', plays: true, coach: false }]);
    expect(s.settings).toEqual({ ...DEFAULT_SETTINGS, periods: 8, onCourt: 1 });
  });
});
