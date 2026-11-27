/**
 * Loading saved data so it survives app updates.
 *
 * Everything the coach enters lives in localStorage (`cs.*` keys). Updates only replace the app's
 * code, never that storage — but a newer version may expect fields an older version never wrote.
 * So every record is *normalized* on load (missing fields get safe defaults, junk is dropped), the
 * stored data is stamped with SCHEMA_VERSION, and the raw pre-upgrade data is kept as a snapshot.
 * A value that can't be parsed is moved aside instead of being silently overwritten.
 *
 * When you change a stored shape: bump SCHEMA_VERSION and teach the normalizers the old shape.
 * Never remove a field's old reading — phones may skip several versions.
 */
import { DEFAULT_SETTINGS } from './game-engine';
import { Car, Game, GamePlan, GameSettings, GameStatus, Helper, Match, Player, PlayerClock, SubEvent } from './models';

/** 3: members got plays/coach roles; matches got coachIds and noRideIds. 4: rotation plans on matches and games.
 *  5: plans remember how many players change per shift (subsPerShift). 6: plans remember locked shifts.
 *  7: game plans can have their own shift start times ("Byt nu").
 *  8: player clocks record court time per period (periodMs). */
export const SCHEMA_VERSION = 8;

export const KEYS = {
  roster: 'cs.roster',
  matches: 'cs.matches',
  history: 'cs.history',
  game: 'cs.game',
  settings: 'cs.settings',
  schema: 'cs.schema',
} as const;

const DATA_KEYS = [KEYS.roster, KEYS.matches, KEYS.history, KEYS.game, KEYS.settings];
const SNAPSHOT_PREFIX = 'cs.snapshot.v';
const CORRUPT_PREFIX = 'cs.corrupt.';
const MAX_SNAPSHOTS = 3;

export interface SavedState {
  roster: Player[];
  matches: Match[];
  history: Game[];
  game: Game | null;
  settings: GameSettings;
}

// ---------- small coercion helpers ----------

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown, d = ''): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : d);
const num = (v: unknown, d = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const bool = (v: unknown, d: boolean): boolean => (typeof v === 'boolean' ? v : d);
const strArr = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
const list = <T>(v: unknown, f: (x: unknown) => T | null): T[] =>
  Array.isArray(v) ? v.map(f).filter((x): x is T => x !== null) : [];

// ---------- normalizers ----------

export function normalizePlayer(v: unknown): Player | null {
  if (!isObj(v) || !str(v['id'])) return null;
  // Before schema 3 every member was a player.
  const coach = bool(v['coach'], false);
  const plays = coach ? bool(v['plays'], true) : true;
  return { id: str(v['id']), name: str(v['name']), number: str(v['number']), plays, coach };
}

function normalizeHelper(v: unknown): Helper | null {
  if (!isObj(v) || !str(v['name']).trim()) return null;
  return { id: str(v['id']) || str(v['name']), name: str(v['name']), note: str(v['note']) };
}

function normalizeCar(v: unknown): Car | null {
  if (!isObj(v) || !str(v['driver']).trim()) return null;
  return { id: str(v['id']) || str(v['driver']), driver: str(v['driver']), seats: Math.max(0, Math.round(num(v['seats']))) };
}

function normalizeShifts(v: unknown): string[][] {
  return Array.isArray(v) ? v.map(strArr) : [];
}

function normalizeMatchPlan(v: unknown): Match['plan'] {
  if (!isObj(v)) return undefined;
  const shifts = normalizeShifts(v['shifts']);
  const spp = Math.round(num(v['shiftsPerPeriod']));
  if (!shifts.length || spp < 1 || spp > 8) return undefined;
  // Plans made before schema 5 have no fixed number of changes ("free").
  const subs = Math.round(num(v['subsPerShift']));
  const plan: { shiftsPerPeriod: number; subsPerShift?: number; locked?: number; shifts: string[][] } = { shiftsPerPeriod: spp, shifts };
  if (subs >= 1 && subs <= 5) plan.subsPerShift = subs;
  // Plans before schema 6 have nothing locked.
  const locked = Math.round(num(v['locked']));
  if (locked >= 1 && locked <= shifts.length) plan.locked = locked;
  return plan;
}

function normalizeGamePlan(v: unknown): GamePlan | undefined {
  const base = normalizeMatchPlan(v);
  const shiftMs = isObj(v) ? num(v['shiftMs']) : 0;
  if (!base || shiftMs <= 0) return undefined;
  const plan: GamePlan = { ...base, shiftMs };
  // Start times only if there is one per shift and they never go backwards.
  const raw = isObj(v) && Array.isArray(v['starts']) ? (v['starts'] as unknown[]) : null;
  if (raw && raw.length === base.shifts.length && raw.every(x => typeof x === 'number' && Number.isFinite(x))) {
    const starts = raw as number[];
    if (starts.every((x, i) => i === 0 || x >= starts[i - 1])) plan.starts = starts;
  }
  return plan;
}

export function normalizeMatch(v: unknown): Match | null {
  if (!isObj(v) || !str(v['id'])) return null;
  const m: Match = {
    id: str(v['id']),
    date: /^\d{4}-\d{2}-\d{2}$/.test(str(v['date'])) ? str(v['date']) : '1970-01-01',
    time: str(v['time']),
    location: str(v['location']),
    opponent: str(v['opponent']),
    home: bool(v['home'], true),
    playerIds: strArr(v['playerIds']),
    coachIds: strArr(v['coachIds']),
    noRideIds: strArr(v['noRideIds']),
    kiosk: list(v['kiosk'], normalizeHelper),
    table: list(v['table'], normalizeHelper),
    cars: list(v['cars'], normalizeCar),
  };
  if (str(v['gameId'])) m.gameId = str(v['gameId']);
  const plan = normalizeMatchPlan(v['plan']);
  if (plan) m.plan = plan;
  return m;
}

export function normalizeSettings(v: unknown): GameSettings {
  const o = isObj(v) ? v : {};
  const d = DEFAULT_SETTINGS;
  const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(x)));
  return {
    periods: clamp(num(o['periods'], d.periods), 1, 8),
    periodMinutes: clamp(num(o['periodMinutes'], d.periodMinutes), 1, 30),
    onCourt: clamp(num(o['onCourt'], d.onCourt), 1, 5),
    subEveryMinutes: clamp(num(o['subEveryMinutes'], d.subEveryMinutes), 0, 20),
  };
}

function normalizeClock(v: unknown): PlayerClock {
  const o = isObj(v) ? v : {};
  const c: PlayerClock = { playedMs: num(o['playedMs']), benchMs: num(o['benchMs']), stintMs: num(o['stintMs']) };
  // Per-period minutes exist from schema 8; older games simply don't have them.
  const pm = o['periodMs'];
  if (Array.isArray(pm) && pm.length <= 8 && pm.every(x => typeof x === 'number' && Number.isFinite(x) && x >= 0)) c.periodMs = pm as number[];
  return c;
}

function normalizeSub(v: unknown): SubEvent | null {
  if (!isObj(v) || !str(v['outId']) || !str(v['inId'])) return null;
  return { atMs: num(v['atMs']), period: num(v['period']), outId: str(v['outId']), inId: str(v['inId']) };
}

const STATUSES: GameStatus[] = ['ready', 'running', 'paused', 'break', 'finished'];

export function normalizeGame(v: unknown): Game | null {
  if (!isObj(v) || !str(v['id'])) return null;
  const players = list(v['players'], normalizePlayer);
  const ids = new Set(players.map(p => p.id));
  const clocksIn = isObj(v['clocks']) ? v['clocks'] : {};
  const clocks: Record<string, PlayerClock> = {};
  for (const id of ids) clocks[id] = normalizeClock(clocksIn[id]);
  const status = STATUSES.includes(v['status'] as GameStatus) ? (v['status'] as GameStatus) : 'paused';
  const g: Game = {
    id: str(v['id']),
    createdAt: num(v['createdAt'], Date.now()),
    opponent: str(v['opponent']),
    settings: normalizeSettings(v['settings']),
    players,
    available: strArr(v['available']).filter(id => ids.has(id)),
    onCourt: strArr(v['onCourt']).filter(id => ids.has(id)),
    starters: strArr(v['starters']).filter(id => ids.has(id)),
    period: Math.max(0, Math.round(num(v['period']))),
    periodElapsedMs: Math.max(0, num(v['periodElapsedMs'])),
    status,
    lastTick: status === 'running' && typeof v['lastTick'] === 'number' ? v['lastTick'] : null,
    lastSubAtMs: num(v['lastSubAtMs']),
    clocks,
    subs: list(v['subs'], normalizeSub),
  };
  // A running game with no tick time can't be caught up safely — pause it instead.
  if (g.status === 'running' && g.lastTick === null) g.status = 'paused';
  if (str(v['matchId'])) g.matchId = str(v['matchId']);
  const plan = normalizeGamePlan(v['plan']);
  if (plan) g.plan = plan;
  return g;
}

/** Normalize a whole state (also used for imported backups). */
export function normalizeState(raw: { roster?: unknown; matches?: unknown; history?: unknown; game?: unknown; settings?: unknown }): SavedState {
  return {
    roster: list(raw.roster, normalizePlayer),
    matches: list(raw.matches, normalizeMatch),
    history: list(raw.history, normalizeGame),
    game: normalizeGame(raw.game),
    settings: normalizeSettings(raw.settings),
  };
}

// ---------- loading ----------

function readRaw(storage: Storage, key: string, now: number): unknown {
  let raw: string | null;
  try {
    raw = storage.getItem(key);
  } catch {
    return undefined;
  }
  if (raw === null) return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    // Keep the damaged text so nothing is lost for good; the app starts from the remaining data.
    try {
      storage.setItem(`${CORRUPT_PREFIX}${key}.${now}`, raw);
    } catch {
      /* quota — nothing more we can do */
    }
    return undefined;
  }
}

/**
 * Read, normalize and (when the stored schema is older) upgrade everything the app has saved.
 * Before an upgrade the untouched data is copied to `cs.snapshot.v<old>`.
 */
export function loadState(storage: Storage = localStorage, now = Date.now()): SavedState {
  const raw = {
    roster: readRaw(storage, KEYS.roster, now),
    matches: readRaw(storage, KEYS.matches, now),
    history: readRaw(storage, KEYS.history, now),
    game: readRaw(storage, KEYS.game, now),
    settings: readRaw(storage, KEYS.settings, now),
  };
  const state = normalizeState(raw);

  let stored = 0;
  try {
    stored = Number(storage.getItem(KEYS.schema) ?? 0) || 0;
  } catch {
    return state;
  }
  const hasData = DATA_KEYS.some(k => {
    try {
      return storage.getItem(k) !== null;
    } catch {
      return false;
    }
  });

  if (stored < SCHEMA_VERSION) {
    try {
      if (hasData) {
        const snapshot: Record<string, string | null> = {};
        for (const k of DATA_KEYS) snapshot[k] = storage.getItem(k);
        storage.setItem(`${SNAPSHOT_PREFIX}${stored}`, JSON.stringify({ at: now, data: snapshot }));
        pruneSnapshots(storage);
        // Write the upgraded shapes back right away.
        storage.setItem(KEYS.roster, JSON.stringify(state.roster));
        storage.setItem(KEYS.matches, JSON.stringify(state.matches));
        storage.setItem(KEYS.history, JSON.stringify(state.history));
        storage.setItem(KEYS.settings, JSON.stringify(state.settings));
        if (state.game) storage.setItem(KEYS.game, JSON.stringify(state.game));
        else storage.removeItem(KEYS.game);
      }
      storage.setItem(KEYS.schema, String(SCHEMA_VERSION));
    } catch {
      /* storage full or blocked — keep running on the in-memory copy */
    }
  }
  return state;
}

function pruneSnapshots(storage: Storage): void {
  const keys: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const k = storage.key(i);
    if (k?.startsWith(SNAPSHOT_PREFIX)) keys.push(k);
  }
  keys.sort((a, b) => Number(a.slice(SNAPSHOT_PREFIX.length)) - Number(b.slice(SNAPSHOT_PREFIX.length)));
  for (const k of keys.slice(0, Math.max(0, keys.length - MAX_SNAPSHOTS))) storage.removeItem(k);
}

/**
 * Ask the browser not to evict our storage when the phone runs low on space.
 * Chrome grants this silently for installed apps and frequently used sites.
 */
export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (!navigator.storage?.persist) return false;
    if (await navigator.storage.persisted()) return true;
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}
