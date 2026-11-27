import { carCheck, isoDate, matchIssues, splitMatches } from './match-util';
import { Match } from './models';

function match(o: Partial<Match> = {}): Match {
  return {
    id: 'm', date: '2026-12-05', time: '10:00', location: 'Medlefors', opponent: 'Luleå',
    home: true, playerIds: ['a', 'b', 'c'], coachIds: [], noRideIds: [], kiosk: [], table: [], cars: [], ...o,
  };
}

describe('carCheck', () => {
  it('compares seats with called-up players', () => {
    const m = match({ home: false, cars: [{ id: '1', driver: 'Anna', seats: 2 }, { id: '2', driver: 'Per', seats: 3 }] });
    expect(carCheck(m)).toEqual({ seats: 5, riders: 3, ownWay: 0, spare: 2 });
    expect(carCheck({ ...m, playerIds: ['a', 'b', 'c', 'd', 'e', 'f'] }).spare).toBe(-1);
  });

  it('counts coaches, a player-coach once, and skips people making their own way', () => {
    const m = match({
      home: false, playerIds: ['a', 'b', 'c', 'pc'], coachIds: ['pc', 'k'], noRideIds: ['b', 'k'],
      cars: [{ id: '1', driver: 'Anna', seats: 3 }],
    });
    // travellers a, b, c, pc, k (5); b and k make their own way → riders a, c, pc
    expect(carCheck(m)).toEqual({ seats: 3, riders: 3, ownWay: 2, spare: 0 });
  });

  it('ignores own-way marks for people no longer going', () => {
    const m = match({ home: false, playerIds: ['a'], noRideIds: ['gone'], cars: [] });
    expect(carCheck(m)).toEqual({ seats: 0, riders: 1, ownWay: 0, spare: -1 });
  });

  it('ignores negative seat counts', () => {
    expect(carCheck(match({ cars: [{ id: '1', driver: 'X', seats: -3 }] })).seats).toBe(0);
  });
});

describe('matchIssues', () => {
  it('flags missing helpers for home games', () => {
    expect(matchIssues(match())).toEqual(['noKiosk', 'noTable']);
    const staffed = match({ kiosk: [{ id: 'k', name: 'Lisa', note: '' }], table: [{ id: 't', name: 'Ola', note: 'Klocka' }] });
    expect(matchIssues(staffed)).toEqual([]);
  });

  it('needs no cars when everyone makes their own way', () => {
    expect(matchIssues(match({ home: false, noRideIds: ['a', 'b', 'c'] }))).toEqual([]);
  });

  it('flags missing cars or seats for away games, never home duties', () => {
    expect(matchIssues(match({ home: false }))).toEqual(['noCars']);
    expect(matchIssues(match({ home: false, cars: [{ id: '1', driver: 'Anna', seats: 2 }] }))).toEqual(['seatsShort']);
    expect(matchIssues(match({ home: false, cars: [{ id: '1', driver: 'Anna', seats: 3 }] }))).toEqual([]);
  });

  it('flags no players and no location', () => {
    expect(matchIssues(match({ playerIds: [], location: ' ', kiosk: [{ id: 'k', name: 'L', note: '' }], table: [{ id: 't', name: 'O', note: '' }] })))
      .toEqual(['noPlayers', 'noLocation']);
  });
});

describe('splitMatches', () => {
  it('puts today and later in upcoming (soonest first), earlier in past (latest first)', () => {
    const ms = [
      match({ id: '1', date: '2026-11-20' }),
      match({ id: '2', date: '2026-12-10', time: '' }),
      match({ id: '3', date: '2026-11-27', time: '18:00' }),
      match({ id: '4', date: '2026-11-27', time: '09:00' }),
      match({ id: '5', date: '2026-10-01' }),
    ];
    const { upcoming, past } = splitMatches(ms, '2026-11-27');
    expect(upcoming.map(m => m.id)).toEqual(['4', '3', '2']);
    expect(past.map(m => m.id)).toEqual(['1', '5']);
  });
});

describe('isoDate', () => {
  it('uses local date parts', () => {
    expect(isoDate(new Date(2026, 0, 5, 23, 30))).toBe('2026-01-05');
  });
});
