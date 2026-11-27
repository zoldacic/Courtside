/**
 * Pure game-clock and substitution logic. Every function takes a Game and returns a new one;
 * nothing here reads the real clock — callers pass `now` (ms timestamps) so it is testable
 * and so a game survives the app being closed: on reopen, `tick(game, Date.now())` catches up.
 */
import { Game, GameSettings, Player, PlayerClock, PlayerSeasonStats, SubSuggestion } from './models';

export const MINUTE = 60_000;

export const DEFAULT_SETTINGS: GameSettings = {
  periods: 4,
  periodMinutes: 8,
  onCourt: 5,
  subEveryMinutes: 4,
};

const emptyClock = (): PlayerClock => ({ playedMs: 0, benchMs: 0, stintMs: 0 });

export function periodMs(game: Game): number {
  return game.settings.periodMinutes * MINUTE;
}

/** Game time played so far, across all periods. */
export function totalElapsedMs(game: Game): number {
  return game.period * periodMs(game) + game.periodElapsedMs;
}

export function periodRemainingMs(game: Game): number {
  return Math.max(0, periodMs(game) - game.periodElapsedMs);
}

export function createGame(args: {
  id: string;
  now: number;
  settings: GameSettings;
  players: Player[];
  starters: string[];
  opponent?: string;
}): Game {
  const ids = args.players.map(p => p.id);
  const starters = args.starters.filter(id => ids.includes(id)).slice(0, args.settings.onCourt);
  const clocks: Record<string, PlayerClock> = {};
  for (const id of ids) clocks[id] = emptyClock();
  return {
    id: args.id,
    createdAt: args.now,
    opponent: args.opponent?.trim() ?? '',
    settings: { ...args.settings },
    players: args.players.map(p => ({ ...p })),
    available: ids,
    onCourt: starters,
    starters,
    period: 0,
    periodElapsedMs: 0,
    status: 'ready',
    lastTick: null,
    lastSubAtMs: 0,
    clocks,
    subs: [],
  };
}

/** Advance the clocks to `now`. Stops at the end of a period. No-op unless running. */
export function tick(game: Game, now: number): Game {
  if (game.status !== 'running' || game.lastTick === null) return game;
  const delta = Math.max(0, now - game.lastTick);
  const d = Math.min(delta, periodRemainingMs(game));
  const clocks = { ...game.clocks };
  for (const id of game.available) {
    const c = clocks[id] ?? emptyClock();
    clocks[id] = game.onCourt.includes(id)
      ? { ...c, playedMs: c.playedMs + d, stintMs: c.stintMs + d }
      : { ...c, benchMs: c.benchMs + d, stintMs: c.stintMs + d };
  }
  const periodElapsedMs = game.periodElapsedMs + d;
  const ended = periodElapsedMs >= periodMs(game);
  const last = game.period >= game.settings.periods - 1;
  return {
    ...game,
    clocks,
    periodElapsedMs,
    lastTick: ended ? null : now,
    status: ended ? (last ? 'finished' : 'break') : 'running',
  };
}

/** Start the clock: first tip-off, resume after a pause, or start the next period after a break. */
export function startClock(game: Game, now: number): Game {
  switch (game.status) {
    case 'ready':
    case 'paused':
      return { ...game, status: 'running', lastTick: now };
    case 'break':
      return { ...game, status: 'running', lastTick: now, period: game.period + 1, periodElapsedMs: 0 };
    default:
      return game;
  }
}

export function pauseClock(game: Game, now: number): Game {
  if (game.status !== 'running') return game;
  const t = tick(game, now);
  return t.status === 'running' ? { ...t, status: 'paused', lastTick: null } : t;
}

export function finishGame(game: Game, now: number): Game {
  const t = tick(game, now);
  return { ...t, status: 'finished', lastTick: null };
}

export function bench(game: Game): string[] {
  return game.available.filter(id => !game.onCourt.includes(id));
}

export function unavailable(game: Game): string[] {
  return game.players.map(p => p.id).filter(id => !game.available.includes(id));
}

/**
 * Swap a court player for a bench player. Call `tick` first so the old stint is credited.
 * The incoming player takes the outgoing player's slot so the court order stays stable.
 */
export function substitute(game: Game, outId: string, inId: string): Game {
  const slot = game.onCourt.indexOf(outId);
  if (slot < 0 || !bench(game).includes(inId)) return game;
  const onCourt = [...game.onCourt];
  onCourt[slot] = inId;
  // Before tip-off a swap just changes the starting lineup — it isn't a substitution.
  if (game.status === 'ready') return { ...game, onCourt, starters: onCourt };
  const at = totalElapsedMs(game);
  return {
    ...game,
    onCourt,
    clocks: {
      ...game.clocks,
      [outId]: { ...game.clocks[outId], stintMs: 0 },
      [inId]: { ...game.clocks[inId], stintMs: 0 },
    },
    lastSubAtMs: at,
    subs: [...game.subs, { atMs: at, period: game.period, outId, inId }],
  };
}

/** Put a bench player on the court without taking anyone off (court not full, e.g. at start). */
export function sendIn(game: Game, inId: string): Game {
  if (game.onCourt.length >= game.settings.onCourt || !bench(game).includes(inId)) return game;
  return {
    ...game,
    onCourt: [...game.onCourt, inId],
    clocks: { ...game.clocks, [inId]: { ...game.clocks[inId], stintMs: 0 } },
    starters: game.status === 'ready' ? [...game.starters, inId] : game.starters,
  };
}

/** Take a court player off without a replacement (only allowed before tip-off, or if the bench is empty). */
export function sendOut(game: Game, outId: string): Game {
  if (!game.onCourt.includes(outId)) return game;
  return {
    ...game,
    onCourt: game.onCourt.filter(id => id !== outId),
    clocks: { ...game.clocks, [outId]: { ...game.clocks[outId], stintMs: 0 } },
    starters: game.status === 'ready' ? game.starters.filter(id => id !== outId) : game.starters,
  };
}

/** Reverse the last substitution (time already played is kept — it really was played). */
export function undoLastSub(game: Game): Game {
  const last = game.subs.at(-1);
  if (!last) return game;
  const slot = game.onCourt.indexOf(last.inId);
  if (slot < 0 || !bench(game).includes(last.outId)) return { ...game, subs: game.subs.slice(0, -1) };
  const onCourt = [...game.onCourt];
  onCourt[slot] = last.outId;
  const prev = game.subs.at(-2);
  return {
    ...game,
    onCourt,
    clocks: {
      ...game.clocks,
      [last.inId]: { ...game.clocks[last.inId], stintMs: 0 },
      [last.outId]: { ...game.clocks[last.outId], stintMs: 0 },
    },
    subs: game.subs.slice(0, -1),
    lastSubAtMs: prev?.atMs ?? 0,
  };
}

/** Injured, sick, or left early: a bench player stops being eligible (and stops collecting bench time). */
export function markUnavailable(game: Game, id: string): Game {
  if (game.onCourt.includes(id) || !game.available.includes(id)) return game;
  return { ...game, available: game.available.filter(x => x !== id) };
}

/** Back from injury, or a late arrival who was already in the game's player list. */
export function markAvailable(game: Game, id: string): Game {
  if (game.available.includes(id) || !game.players.some(p => p.id === id)) return game;
  return {
    ...game,
    available: [...game.available, id],
    clocks: { ...game.clocks, [id]: { ...(game.clocks[id] ?? emptyClock()), stintMs: 0 } },
  };
}

/** A late arrival who wasn't checked in at setup. */
export function addPlayer(game: Game, player: Player): Game {
  if (game.players.some(p => p.id === player.id)) return markAvailable(game, player.id);
  return {
    ...game,
    players: [...game.players, { ...player }],
    available: [...game.available, player.id],
    clocks: { ...game.clocks, [player.id]: emptyClock() },
  };
}

/** Average playing time of everyone currently available — the "fair share" so far. */
export function averagePlayedMs(game: Game): number {
  if (game.available.length === 0) return 0;
  const sum = game.available.reduce((s, id) => s + (game.clocks[id]?.playedMs ?? 0), 0);
  return sum / game.available.length;
}

/** True when the reminder interval has passed since the last sub and someone is waiting on the bench. */
export function isSubDue(game: Game): boolean {
  const every = game.settings.subEveryMinutes * MINUTE;
  if (every <= 0 || game.status !== 'running' || bench(game).length === 0) return false;
  return totalElapsedMs(game) - game.lastSubAtMs >= every;
}

/** Minimum minutes gap before a swap is worth suggesting — avoids ping-ponging equal players. */
const SUGGEST_GAP_MS = 30_000;

/**
 * Pair the court players with the most minutes against the bench players with the fewest,
 * as long as each swap narrows the gap. Ties: longest current stint goes off / longest wait goes on.
 */
export function suggestSubs(game: Game): SubSuggestion[] {
  const c = (id: string) => game.clocks[id] ?? emptyClock();
  const out = [...game.onCourt].sort(
    (a, b) => c(b).playedMs - c(a).playedMs || c(b).stintMs - c(a).stintMs);
  const inn = bench(game).sort(
    (a, b) => c(a).playedMs - c(b).playedMs || c(b).stintMs - c(a).stintMs);
  const pairs: SubSuggestion[] = [];
  for (let i = 0; i < Math.min(out.length, inn.length); i++) {
    if (c(out[i]).playedMs - c(inn[i]).playedMs < SUGGEST_GAP_MS) break;
    pairs.push({ outId: out[i], inId: inn[i] });
  }
  return pairs;
}

/** Season totals per player across finished games. */
export function seasonStats(games: Game[]): Map<string, PlayerSeasonStats> {
  const stats = new Map<string, PlayerSeasonStats>();
  for (const g of games) {
    for (const p of g.players) {
      const s = stats.get(p.id) ?? { playerId: p.id, games: 0, playedMs: 0, starts: 0 };
      s.games += 1;
      s.playedMs += g.clocks[p.id]?.playedMs ?? 0;
      if (g.starters.includes(p.id)) s.starts += 1;
      stats.set(p.id, s);
    }
  }
  return stats;
}

/**
 * Pick a starting lineup that spreads starts across the season: fewest starts first,
 * then least average playing time, then roster order.
 */
export function suggestStarters(playerIds: string[], history: Game[], count: number): string[] {
  const stats = seasonStats(history);
  const avg = (id: string) => {
    const s = stats.get(id);
    return s && s.games > 0 ? s.playedMs / s.games : 0;
  };
  return playerIds
    .map((id, order) => ({ id, order, starts: stats.get(id)?.starts ?? 0, avg: avg(id) }))
    .sort((a, b) => a.starts - b.starts || a.avg - b.avg || a.order - b.order)
    .slice(0, count)
    .map(x => x.id);
}

/** "7:05" — minutes:seconds, rounding down. */
export function formatClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}
