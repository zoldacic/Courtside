import { Match } from './models';

/** Everyone going to the match — players and coaches, each person once. */
export function travellerIds(m: Match): string[] {
  return [...new Set([...m.playerIds, ...m.coachIds])];
}

/** Travellers who need a seat in someone's car. */
export function riderIds(m: Match): string[] {
  const own = new Set(m.noRideIds);
  return travellerIds(m).filter(id => !own.has(id));
}

export interface CarCheck {
  seats: number;
  /** People who need a seat. */
  riders: number;
  /** People making their own way. */
  ownWay: number;
  /** seats − riders: negative means people without a seat. */
  spare: number;
}

export function carCheck(m: Match): CarCheck {
  const seats = m.cars.reduce((s, c) => s + Math.max(0, c.seats), 0);
  const travellers = travellerIds(m).length;
  const riders = riderIds(m).length;
  return { seats, riders, ownWay: travellers - riders, spare: seats - riders };
}

/** Local yyyy-mm-dd (not UTC, so a 23:30 game stays on its own day). */
export function isoDate(d: Date): string {
  const p = (n: number) => n.toString().padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function key(m: Match): string {
  return `${m.date}T${m.time || '99:99'}`;
}

/** Upcoming (today and later) soonest first; past most recent first. */
export function splitMatches(matches: Match[], today: string): { upcoming: Match[]; past: Match[] } {
  const upcoming = matches.filter(m => m.date >= today).sort((a, b) => key(a).localeCompare(key(b)));
  const past = matches.filter(m => m.date < today).sort((a, b) => key(b).localeCompare(key(a)));
  return { upcoming, past };
}

/** Things the coach still needs to sort out for a match. */
export type MatchIssue = 'noPlayers' | 'noLocation' | 'noKiosk' | 'noTable' | 'noCars' | 'seatsShort';

export function matchIssues(m: Match): MatchIssue[] {
  const issues: MatchIssue[] = [];
  if (m.playerIds.length === 0) issues.push('noPlayers');
  if (!m.location.trim()) issues.push('noLocation');
  if (m.home) {
    if (m.kiosk.length === 0) issues.push('noKiosk');
    if (m.table.length === 0) issues.push('noTable');
  } else if (m.cars.length === 0) {
    if (riderIds(m).length > 0) issues.push('noCars');
  } else if (carCheck(m).spare < 0) {
    issues.push('seatsShort');
  }
  return issues;
}
