/**
 * Pure game-clock and substitution logic. Every function takes a Game and returns a new one;
 * nothing here reads the real clock — callers pass `now` (ms timestamps) so it is testable
 * and so a game survives the app being closed: on reopen, `tick(game, Date.now())` catches up.
 */
import { Game, GamePlan, GameSettings, Player, PlayerClock, PlayerSeasonStats, SubSuggestion } from './models';
import { DEFAULT_SUBS_PER_SHIFT, defaultShiftsPerPeriod, generatePlan, shiftCount, swapInShift, toggleCell } from './rotation';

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
  plan?: GamePlan;
}): Game {
  const ids = args.players.map(p => p.id);
  // With a plan, the first shift is the starting lineup.
  const wanted = args.plan?.shifts[0]?.length ? args.plan.shifts[0] : args.starters;
  const starters = wanted.filter(id => ids.includes(id)).slice(0, args.settings.onCourt);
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
    ...(args.plan ? { plan: args.plan } : {}),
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
    if (game.onCourt.includes(id)) {
      const periodMs = [...(c.periodMs ?? [])];
      while (periodMs.length <= game.period) periodMs.push(0);
      periodMs[game.period] += d;
      clocks[id] = { ...c, playedMs: c.playedMs + d, stintMs: c.stintMs + d, periodMs };
    } else {
      clocks[id] = { ...c, benchMs: c.benchMs + d, stintMs: c.stintMs + d };
    }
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
  if (game.status === 'ready') return courtToPlan({ ...game, onCourt, starters: onCourt });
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
  return courtToPlan({
    ...game,
    onCourt: [...game.onCourt, inId],
    clocks: { ...game.clocks, [inId]: { ...game.clocks[inId], stintMs: 0 } },
    starters: game.status === 'ready' ? [...game.starters, inId] : game.starters,
  });
}

/** Take a court player off without a replacement (only allowed before tip-off, or if the bench is empty). */
export function sendOut(game: Game, outId: string): Game {
  if (!game.onCourt.includes(outId)) return game;
  return courtToPlan({
    ...game,
    onCourt: game.onCourt.filter(id => id !== outId),
    clocks: { ...game.clocks, [outId]: { ...game.clocks[outId], stintMs: 0 } },
    starters: game.status === 'ready' ? game.starters.filter(id => id !== outId) : game.starters,
  });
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
  if (game.plan) {
    // Following a plan: due when a new shift has started, the court doesn't match it yet,
    // and the coach hasn't made a change since the shift began.
    const shift = currentShift(game);
    return game.status === 'running' && shift !== null && game.lastSubAtMs < shift.startMs && planSubs(game).length > 0;
  }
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
  if (game.plan) return planSubs(game);
  return fairSubs(game);
}

function fairSubs(game: Game): SubSuggestion[] {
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

// ---------- following a rotation plan ----------

export type PlanForGame = GamePlan;

export interface ShiftInfo {
  index: number;
  count: number;
  /** Game time when this shift started / the next one starts. */
  startMs: number;
  nextMs: number;
}

/** The plan's shift for the current game time. At a shift boundary (or a period break) this is the new shift. */
export function currentShift(game: Game): ShiftInfo | null {
  const plan = game.plan;
  if (!plan || plan.shifts.length === 0 || plan.shiftMs <= 0) return null;
  const starts = shiftStarts(game);
  const t = totalElapsedMs(game);
  let index = 0;
  while (index + 1 < starts.length && starts[index + 1] <= t) index++;
  return { index, count: plan.shifts.length, startMs: starts[index], nextMs: starts[index + 1] ?? gameEndMs(game) };
}

/** Game time at the final buzzer. */
export function gameEndMs(game: Game): number {
  return game.settings.periods * periodMs(game);
}

/** When each planned shift starts (game time). Evenly spaced unless the coach re-timed them. */
export function shiftStarts(game: Game): number[] {
  const plan = game.plan;
  if (!plan) return [];
  if (plan.starts && plan.starts.length === plan.shifts.length) return plan.starts;
  return plan.shifts.map((_, i) => i * plan.shiftMs);
}

/**
 * Who the plan wants on court in shift `index`, adjusted to reality: unavailable players are
 * dropped and the gaps filled with the available players who have played least.
 */
export function plannedCourt(game: Game, index: number): string[] {
  const planned = (game.plan?.shifts[index] ?? []).filter(id => game.available.includes(id));
  const need = Math.min(game.settings.onCourt, game.available.length) - planned.length;
  if (need <= 0) return planned.slice(0, game.settings.onCourt);
  const played = (id: string) => game.clocks[id]?.playedMs ?? 0;
  const fill = game.available
    .filter(id => !planned.includes(id))
    .sort((a, b) => played(a) - played(b) || Number(game.onCourt.includes(b)) - Number(game.onCourt.includes(a)))
    .slice(0, need);
  return [...planned, ...fill];
}

/** Swaps needed to match the current shift of the plan. */
export function planSubs(game: Game): SubSuggestion[] {
  const shift = currentShift(game);
  if (!shift) return [];
  const target = plannedCourt(game, shift.index);
  const out = game.onCourt.filter(id => !target.includes(id));
  const inn = target.filter(id => !game.onCourt.includes(id) && game.available.includes(id));
  return out.slice(0, inn.length).map((outId, i) => ({ outId, inId: inn[i] }));
}

/** Changes the plan makes at the next shift (relative to the current shift's lineup). */
export function nextPlannedChange(game: Game): { atMs: number; inIds: string[]; outIds: string[] } | null {
  const shift = currentShift(game);
  if (!shift || shift.index + 1 >= shift.count) return null;
  const now = plannedCourt(game, shift.index);
  const next = plannedCourt(game, shift.index + 1);
  return { atMs: shift.nextMs, inIds: next.filter(id => !now.includes(id)), outIds: now.filter(id => !next.includes(id)) };
}

/** True when the plan still includes someone who can't play, or misses someone who can. */
export function planIsStale(game: Game): boolean {
  const shift = currentShift(game);
  if (!game.plan || !shift) return false;
  const rest = game.plan.shifts.slice(shift.index).flat();
  return rest.some(id => !game.available.includes(id)) || game.available.some(id => !rest.includes(id));
}

/**
 * Re-plan the rest of the game from the minutes actually played, for the players available now.
 * Keeps the current shift as it is mid-shift; at a boundary or break the new shift is re-planned too.
 */
export function replanRest(game: Game, lockThrough = -1): Game {
  const plan = game.plan;
  const shift = currentShift(game);
  if (!plan || !shift) return game;
  const starts = shiftStarts(game);
  const end = gameEndMs(game);
  const t = totalElapsedMs(game);
  const midShift = t > shift.startMs;
  const lockUntil = Math.max(lockThrough + 1, plan.locked ?? 0);
  const from = Math.min(plan.shifts.length, Math.max(midShift ? shift.index + 1 : shift.index, lockUntil));
  if (from >= plan.shifts.length) return game;
  // Measure everything in "future shifts": the length the remaining shifts will have.
  const unit = Math.max(1, (end - starts[from]) / (plan.shifts.length - from));
  const len = (i: number) => ((starts[i + 1] ?? end) - starts[i]) / unit;
  const playedShifts: Record<string, number> = {};
  for (const id of game.available) playedShifts[id] = (game.clocks[id]?.playedMs ?? 0) / unit;
  if (from > shift.index) {
    // Time still to come in the kept shifts counts too: the rest of the current shift for those on
    // court (or planned, before tip-off), and every locked shift after it.
    const left = (shift.nextMs - t) / unit;
    const nowOn = game.status === 'ready' ? plan.shifts[shift.index] ?? [] : game.onCourt;
    for (const id of nowOn) if (id in playedShifts) playedShifts[id] += left;
    for (let i = shift.index + 1; i < from; i++) for (const id of plan.shifts[i] ?? []) if (id in playedShifts) playedShifts[id] += len(i);
  }
  // Keep the current lineup for the shift in progress so the re-plan starts from reality
  // (before tip-off the plan's first shift *is* the lineup).
  const keep = {
    shiftsPerPeriod: plan.shiftsPerPeriod,
    shifts: plan.shifts.map((s, i) => (i === shift.index && game.status !== 'ready' ? [...game.onCourt] : s)),
  };
  const order = [...game.available].sort((a, b) => (playedShifts[a] ?? 0) - (playedShifts[b] ?? 0));
  const next = generatePlan({
    playerIds: order,
    shape: {
      periods: game.settings.periods, periodMinutes: game.settings.periodMinutes, onCourt: game.settings.onCourt,
      shiftsPerPeriod: plan.shiftsPerPeriod, subsPerShift: plan.subsPerShift,
    },
    fromShift: from,
    total: plan.shifts.length,
    keep,
    // Shifts before `from` are already counted in the minutes played.
    playedShifts,
    // Who has been on (or off) the longest, from the real clocks: the stint so far plus what is
    // left of the current shift. Only when re-planning straight after the shift in progress.
    ...(from === shift.index + 1 && game.status !== 'ready' ? { streaks: liveStreaks(game, (shift.nextMs - t), unit) } : {}),
  });
  return planToCourt({ ...game, plan: { ...plan, shifts: next.shifts } });
}

/** Edit the plan during a game: only the current and later shifts can change. */
export function toggleGamePlanCell(game: Game, shift: number, id: string): Game {
  const now = currentShift(game);
  if (!game.plan || !now || shift < now.index || !game.players.some(p => p.id === id)) return game;
  const order = game.players.map(p => p.id);
  const next = toggleCell({ shiftsPerPeriod: game.plan.shiftsPerPeriod, shifts: game.plan.shifts }, shift, id, order);
  return planToCourt({ ...game, plan: { ...game.plan, shifts: next.shifts } });
}

/** No plan yet? Make one for the rest of the game, starting from who is on court now. */
export function createPlanMidGame(
  game: Game,
  shiftsPerPeriod = defaultShiftsPerPeriod(game.settings.periodMinutes, game.settings.subEveryMinutes),
  subsPerShift = DEFAULT_SUBS_PER_SHIFT,
): Game {
  if (game.plan) return game;
  const total = shiftCount({ periods: game.settings.periods, shiftsPerPeriod });
  const shiftMs = (game.settings.periodMinutes * MINUTE) / shiftsPerPeriod;
  // Shifts already played are left empty — the minutes actually played are what count.
  const blank: Game = { ...game, plan: { shiftMs, shiftsPerPeriod, subsPerShift, shifts: Array.from({ length: total }, () => []) } };
  return replanRest(blank);
}

/**
 * Before tip-off the plan's first shift *is* the starting lineup. These keep the two in step:
 * editing the plan moves players on/off court, and changing the lineup on court updates the plan.
 */
export function planToCourt(game: Game): Game {
  if (game.status !== 'ready' || !game.plan) return game;
  // Exactly the plan's first shift (no auto-fill): a gap stays visible for the coach to fill.
  const court = (game.plan.shifts[0] ?? []).filter(id => game.available.includes(id)).slice(0, game.settings.onCourt);
  return { ...game, onCourt: court, starters: court };
}

export function courtToPlan(game: Game): Game {
  if (game.status !== 'ready' || !game.plan || game.plan.shifts.length === 0) return game;
  const shifts = [...game.plan.shifts];
  shifts[0] = [...game.onCourt];
  return { ...game, plan: { ...game.plan, shifts } };
}

/** Swap two players in the current or a later shift of the plan (one step: one off, one on). */
export function swapGamePlan(game: Game, shift: number, outId: string, inId: string): Game {
  const now = currentShift(game);
  if (!game.plan || !now || shift < now.index) return game;
  const order = game.players.map(p => p.id);
  const next = swapInShift({ shiftsPerPeriod: game.plan.shiftsPerPeriod, shifts: game.plan.shifts }, shift, outId, inId, order);
  if (next.shifts === game.plan.shifts) return game;
  return planToCourt({ ...game, plan: { ...game.plan, shifts: next.shifts } });
}

/** During a game: keep the plan up to and including shift `index`, re-plan every shift after it. */
export function lockAndReplan(game: Game, index: number): Game {
  const now = currentShift(game);
  if (!game.plan || !now || index < now.index || index >= game.plan.shifts.length) return game;
  const locked = Math.max(index + 1, game.plan.locked ?? 0);
  return replanRest({ ...game, plan: { ...game.plan, locked } }, index);
}

/** Unlock shift `index` and every later one (shifts already played stay as they were). */
export function unlockGameShift(game: Game, index: number): Game {
  const now = currentShift(game);
  if (!game.plan || !now || index < now.index) return game;
  const { locked: _l, ...rest } = game.plan;
  return { ...game, plan: index > 0 ? { ...rest, locked: index } : rest };
}

/**
 * "Byt nu": make the next planned change at the current time.
 * - If the current shift's lineup isn't on court yet (a change is due, or overdue), make it now.
 * - Otherwise bring forward the next shift's lineup.
 * The order of changes stays; the shift that starts now and all later ones are re-timed to share
 * the rest of the game evenly.
 */
export function switchNow(game: Game): Game {
  const plan = game.plan;
  const shift = currentShift(game);
  if (!plan || !shift || game.status === 'ready' || game.status === 'finished') return game;
  const t = totalElapsedMs(game);
  const target = switchTarget(game);
  if (target === null) return game;
  const lineup = plannedCourt(game, target);
  const out = game.onCourt.filter(id => !lineup.includes(id));
  const inn = lineup.filter(id => !game.onCourt.includes(id) && game.available.includes(id));
  let g = game;
  out.slice(0, inn.length).forEach((o, i) => { g = substitute(g, o, inn[i]); });
  const starts = [...shiftStarts(game)];
  const end = gameEndMs(game);
  const m = plan.shifts.length - target;
  for (let j = 0; j < m; j++) starts[target + j] = t + ((end - t) * j) / m;
  return { ...g, lastSubAtMs: t, plan: { ...plan, starts } };
}

/** Is swapping `outId` off for `inId` one of the changes the plan wants right now? */
export function isPlannedSwap(game: Game, outId: string, inId: string): boolean {
  const shift = currentShift(game);
  if (!game.plan || !shift) return false;
  const target = plannedCourt(game, shift.index);
  return target.includes(inId) && !target.includes(outId);
}

/**
 * The coach changed the court by hand (a swap that isn't the plan's, ×, undo…). During play the
 * plan follows reality: the current shift becomes what is on court and every later, unlocked shift
 * is re-planned from the minutes actually played. Before tip-off the lineup already syncs itself.
 */
export function followManualChange(game: Game): Game {
  const plan = game.plan;
  const shift = currentShift(game);
  if (!plan || !shift || game.status === 'ready' || game.status === 'finished') return game;
  const shifts = plan.shifts.map((s, i) => (i === shift.index ? [...game.onCourt] : s));
  return replanRest({ ...game, plan: { ...plan, shifts } }, shift.index);
}

/** Current stints from the game clocks, in shifts of length `unit` (> 0 on court, < 0 on the bench). */
function liveStreaks(game: Game, leftMs: number, unit: number): Record<string, number> {
  const out: Record<string, number> = {};
  for (const id of game.available) {
    const ms = (game.clocks[id]?.stintMs ?? 0) + leftMs;
    out[id] = (game.onCourt.includes(id) ? 1 : -1) * Math.max(ms / unit, 0.001);
  }
  return out;
}

/** Court time per period for a player, or null for games recorded before per-period tracking. */
export function minutesByPeriod(game: Game, id: string): number[] | null {
  const c = game.clocks[id];
  if (!c) return null;
  if (!c.periodMs) return c.playedMs > 0 ? null : Array.from({ length: game.settings.periods }, () => 0);
  return Array.from({ length: game.settings.periods }, (_, i) => c.periodMs![i] ?? 0);
}

/** True when the game recorded minutes per period (any player with court time has them). */
export function hasPeriodMinutes(game: Game): boolean {
  return game.players.every(p => minutesByPeriod(game, p.id) !== null);
}

/** The shift "Byt nu" would start: the current one if its change isn't made yet, else the next. */
export function switchTarget(game: Game): number | null {
  const shift = currentShift(game);
  if (!game.plan || !shift || game.status === 'ready' || game.status === 'finished') return null;
  const target = planSubs(game).length > 0 ? shift.index : shift.index + 1;
  return target < game.plan.shifts.length ? target : null;
}

/** An added shift must be at least this long. */
export const MIN_EXTRA_SHIFT_MS = 30_000;

/** Shifts a plan has by its shape; any beyond that were added during the game. */
export function baseShiftCount(game: Game): number {
  return game.plan ? shiftCount({ periods: game.settings.periods, shiftsPerPeriod: game.plan.shiftsPerPeriod }) : 0;
}

/** Can one more change be added after the last shift? (Live only, and with time left to share.) */
export function canAddShift(game: Game): boolean {
  const shift = currentShift(game);
  if (!game.plan || !shift || game.status === 'ready' || game.status === 'finished') return false;
  const segments = game.plan.shifts.length - shift.index + 1;
  return (gameEndMs(game) - totalElapsedMs(game)) / segments >= MIN_EXTRA_SHIFT_MS;
}

/**
 * Add one more change at the end of the game. The time left is shared evenly from now between the
 * rest of the current shift, the shifts still to come and the new one. The new shift's lineup is
 * planned like any other: longest on court goes out, longest on the bench comes in.
 */
export function addShift(game: Game): Game {
  if (!canAddShift(game)) return game;
  const plan = game.plan!;
  const shift = currentShift(game)!;
  const t = totalElapsedMs(game);
  const end = gameEndMs(game);
  const last = plan.shifts.length - 1;
  const starts = [...shiftStarts(game)];
  const segments = last - shift.index + 2;
  for (let j = 1; j < segments; j++) starts[shift.index + j] = t + ((end - t) * j) / segments;
  const shifts = [...plan.shifts, [...plan.shifts[last]]];
  const grown: Game = { ...game, plan: { ...plan, shifts, starts } };
  return replanRest(grown, last);
}

/** Remove the last shift again, if it was added during the game and hasn't started. */
export function canRemoveLastShift(game: Game): boolean {
  const shift = currentShift(game);
  if (!game.plan || !shift || game.status === 'finished') return false;
  const last = game.plan.shifts.length - 1;
  return last >= baseShiftCount(game) && last > shift.index;
}

export function removeLastShift(game: Game): Game {
  if (!canRemoveLastShift(game)) return game;
  const plan = game.plan!;
  const starts = shiftStarts(game).slice(0, -1);
  const locked = plan.locked !== undefined ? Math.min(plan.locked, plan.shifts.length - 1) : undefined;
  const { locked: _l, ...rest } = plan;
  return { ...game, plan: { ...rest, ...(locked ? { locked } : {}), shifts: plan.shifts.slice(0, -1), starts } };
}
