/** A team member: a player, a coach, or both. */
export interface Player {
  id: string;
  name: string;
  /** Shirt number as text, so "00" and "" both work. */
  number: string;
  /** Plays in games (gets playing time). At least one of plays/coach is true. */
  plays: boolean;
  /** Coaches the team. */
  coach: boolean;
}

export type MemberRole = 'player' | 'coach' | 'both';

export function roleOf(p: Pick<Player, 'plays' | 'coach'>): MemberRole {
  return p.plays && p.coach ? 'both' : p.coach ? 'coach' : 'player';
}

export interface GameSettings {
  periods: number;
  periodMinutes: number;
  /** Players on court at once (5 in regular basketball, often 3 or 4 for the youngest). */
  onCourt: number;
  /** Remind the coach to sub every N minutes of game time. 0 = no reminders. */
  subEveryMinutes: number;
}

export interface PlayerClock {
  playedMs: number;
  benchMs: number;
  /** Time in the current stint, on court or on the bench. */
  stintMs: number;
  /** Court time per period (index = period). Missing in games played before schema 8. */
  periodMs?: number[];
}

/**
 * ready    – created, clock never started
 * running  – game clock running
 * paused   – stopped mid-period (timeout, foul, free throws…)
 * break    – a period has ended, the next one has not started
 * finished – the last period has ended or the coach ended the game
 */
export type GameStatus = 'ready' | 'running' | 'paused' | 'break' | 'finished';

export interface SubEvent {
  /** Total game time when the swap happened. */
  atMs: number;
  period: number;
  outId: string;
  inId: string;
}

export interface Game {
  id: string;
  /** The planned match this game was played for, if any. */
  matchId?: string;
  createdAt: number;
  opponent: string;
  settings: GameSettings;
  /** Every player who has been part of this game (snapshot of name/number at the time). */
  players: Player[];
  /** Players who can be subbed in. Injured/left players are removed from here. */
  available: string[];
  onCourt: string[];
  starters: string[];
  /** 0-based. */
  period: number;
  periodElapsedMs: number;
  status: GameStatus;
  /** Wall-clock timestamp of the last tick while running, otherwise null. */
  lastTick: number | null;
  /** Total game time at the last substitution (or game start). Drives the sub reminder. */
  lastSubAtMs: number;
  clocks: Record<string, PlayerClock>;
  subs: SubEvent[];
  /** Rotation plan followed during this game, if the coach made one. */
  plan?: GamePlan;
}

/** A rotation plan as used in a running game. */
export interface GamePlan {
  shiftMs: number;
  shiftsPerPeriod: number;
  /** Players changed at each shift change; missing = free. */
  subsPerShift?: number;
  /** Shifts before this index are locked by the coach (re-planning keeps them). */
  locked?: number;
  /**
   * Game time (ms) when each shift starts. Missing = evenly spaced (index × shiftMs). Set when the
   * coach switches early or late ("Byt nu"): the remaining shifts are then re-timed evenly.
   */
  starts?: number[];
  /** Ids on court per shift, in game order. */
  shifts: string[][];
}

export interface SubSuggestion {
  outId: string;
  inId: string;
}

export interface PlayerSeasonStats {
  playerId: string;
  games: number;
  playedMs: number;
  starts: number;
}

/** A parent/volunteer with a job at a home game (kiosk, score table, clock…). */
export interface Helper {
  id: string;
  name: string;
  /** Optional detail, e.g. "Klocka", "Protokoll", "Bakar". */
  note: string;
}

/** A car driving to an away game. */
export interface Car {
  id: string;
  driver: string;
  /** How many players the car can take (not counting the driver). */
  seats: number;
}

export interface Match {
  id: string;
  /** yyyy-mm-dd */
  date: string;
  /** HH:mm, may be empty. */
  time: string;
  location: string;
  opponent: string;
  home: boolean;
  /** Players called up for the match, in roster order. */
  playerIds: string[];
  /** Coaches going to the match, in roster order. */
  coachIds: string[];
  /** Travellers (players or coaches) who make their own way and need no seat in a car. */
  noRideIds: string[];
  /** Home games: kiosk / coffee. */
  kiosk: Helper[];
  /** Home games: score table, clock, shot clock. */
  table: Helper[];
  /** Away games. */
  cars: Car[];
  /** Set once the live game for this match has been started. */
  gameId?: string;
  /** Rotation plan made before the game ("bytesschema"). */
  plan?: { shiftsPerPeriod: number; subsPerShift?: number; locked?: number; shifts: string[][] };
}
