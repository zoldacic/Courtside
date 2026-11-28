import { DestroyRef, Injectable, computed, effect, inject, signal } from '@angular/core';
import * as E from './game-engine';
import { Car, Game, GameSettings, Helper, Match, MemberRole, Player } from './models';
import { isoDate } from './match-util';
import { PlanShape, RotationPlan, planFits, planRest, randomStart, shiftCount, swapInShift, toggleCell } from './rotation';
import { newId, saveJson } from './storage';
import { KEYS as K, loadState, normalizeState, requestPersistentStorage } from './persist';

export type Tab = 'matches' | 'team' | 'history';
export type HelperList = 'kiosk' | 'table';


const TICK_MS = 250;

interface Backup {
  app: 'courtside';
  version: 1 | 2;
  roster: Player[];
  history: Game[];
  matches?: Match[];
}

/**
 * The single source of state. Everything is persisted to localStorage on change, and the
 * live game is caught up from wall-clock time on load, so closing the app mid-game is safe.
 */
@Injectable({ providedIn: 'root' })
export class CourtStore {
  /** Everything saved on this phone, upgraded to the current format. */
  private readonly saved = loadState();

  readonly tab = signal<Tab>('matches');
  readonly roster = signal<Player[]>(this.saved.roster);
  readonly matches = signal<Match[]>(this.saved.matches);
  /** Match open in the Matches tab. */
  readonly openMatchId = signal<string | null>(null);
  /** While a game is being tracked: true = the coach stepped out to the match list / another match. */
  readonly browsingMatches = signal(false);
  /** A tracked game that hasn't finished yet. */
  readonly liveGame = computed(() => {
    const g = this.game();
    return g && g.status !== 'finished' ? g : null;
  });
  readonly openMatch = computed(() => this.matches().find(m => m.id === this.openMatchId()) ?? null);
  /** Finished games, newest first. */
  readonly history = signal<Game[]>(this.saved.history);
  readonly game = signal<Game | null>(this.saved.game);
  readonly settings = signal<GameSettings>(this.saved.settings);
  /** Finished game being viewed from the History tab. */
  readonly viewingId = signal<string | null>(null);

  readonly subDue = computed(() => {
    const g = this.game();
    return g ? E.isSubDue(g) : false;
  });

  readonly season = computed(() => E.seasonStats(this.history()));

  private wakeLock: { release(): Promise<void> } | null = null;
  private wakeLockPending = false;

  constructor() {
    const destroyRef = inject(DestroyRef);
    void requestPersistentStorage();

    // Catch up on time that passed while the app was closed.
    this.tickNow();
    const timer = setInterval(() => this.tickNow(), TICK_MS);
    const onVisible = () => {
      this.tickNow();
      if (document.visibilityState === 'visible') this.syncWakeLock();
    };
    document.addEventListener('visibilitychange', onVisible);
    destroyRef.onDestroy(() => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    });

    effect(() => saveJson(K.roster, this.roster()));
    effect(() => saveJson(K.matches, this.matches()));
    effect(() => saveJson(K.history, this.history()));
    effect(() => saveJson(K.game, this.game()));
    effect(() => saveJson(K.settings, this.settings()));

    // Buzz once when a sub becomes due.
    let wasDue = this.subDue();
    effect(() => {
      const due = this.subDue();
      if (due && !wasDue) vibrate([200, 100, 200]);
      wasDue = due;
    });

    // Buzz at the end of each period; archive the game once it is finished.
    let lastStatus = this.game()?.status;
    effect(() => {
      const g = this.game();
      const status = g?.status;
      if (g && status !== lastStatus && (status === 'break' || status === 'finished') && lastStatus === 'running') {
        vibrate([500, 150, 500]);
      }
      if (g && status === 'finished') this.archive(g);
      lastStatus = status;
      this.syncWakeLock();
    });
  }

  // ---------- team ----------

  /** Members who play in games. */
  readonly players = computed(() => this.roster().filter(p => p.plays));
  /** Members who coach. */
  readonly coaches = computed(() => this.roster().filter(p => p.coach));

  addPlayer(name: string, number: string, role: MemberRole = 'player'): void {
    const n = name.trim();
    if (!n) return;
    this.roster.update(r => [...r, { id: newId(), name: n, number: number.trim(), ...roleFlags(role) }]);
  }

  updatePlayer(id: string, name: string, number: string, role?: MemberRole): void {
    const n = name.trim();
    if (!n) return;
    const flags = role ? roleFlags(role) : null;
    this.roster.update(r => r.map(p => (p.id === id ? { ...p, name: n, number: number.trim(), ...(flags ?? {}) } : p)));
    if (flags) {
      // Matches not yet played follow the new role: a coach-only member leaves the player list, etc.
      this.matches.update(ms => ms.map(m => m.gameId ? m : {
        ...m,
        playerIds: flags.plays ? m.playerIds : m.playerIds.filter(x => x !== id),
        coachIds: flags.coach ? m.coachIds : m.coachIds.filter(x => x !== id),
      }));
    }
  }

  removePlayer(id: string): void {
    this.roster.update(r => r.filter(p => p.id !== id));
    this.matches.update(ms => ms.map(m => ({
      ...m,
      playerIds: m.playerIds.filter(x => x !== id),
      coachIds: m.coachIds.filter(x => x !== id),
      noRideIds: m.noRideIds.filter(x => x !== id),
    })));
  }

  // ---------- matches ----------

  /** Back to the list of matches (also while a game is being tracked). */
  showMatchList(): void {
    this.openMatchId.set(null);
    this.browsingMatches.set(true);
    this.tab.set('matches');
  }

  /** Back to the game being tracked. */
  showLiveGame(): void {
    this.openMatchId.set(null);
    this.browsingMatches.set(false);
    this.tab.set('matches');
  }

  createMatch(): string {
    const m: Match = {
      id: newId(),
      date: isoDate(new Date()),
      time: '',
      location: '',
      opponent: '',
      home: true,
      playerIds: this.players().map(p => p.id),
      coachIds: this.coaches().map(p => p.id),
      noRideIds: [],
      kiosk: [],
      table: [],
      cars: [],
    };
    this.matches.update(ms => [...ms, m]);
    this.browsingMatches.set(true);
    this.openMatchId.set(m.id);
    return m.id;
  }

  updateMatch(id: string, patch: Partial<Omit<Match, 'id'>>): void {
    this.matches.update(ms => ms.map(m => (m.id === id ? { ...m, ...patch } : m)));
  }

  deleteMatch(id: string): void {
    this.matches.update(ms => ms.filter(m => m.id !== id));
    if (this.openMatchId() === id) this.openMatchId.set(null);
  }

  toggleMatchPlayer(matchId: string, playerId: string): void {
    const m = this.matches().find(x => x.id === matchId);
    if (!m) return;
    const set = new Set(m.playerIds);
    if (set.has(playerId)) set.delete(playerId);
    else set.add(playerId);
    // Keep roster order.
    this.updateMatch(matchId, { playerIds: this.roster().map(p => p.id).filter(id => set.has(id)) });
  }

  setAllMatchPlayers(matchId: string, all: boolean): void {
    this.updateMatch(matchId, { playerIds: all ? this.players().map(p => p.id) : [] });
  }

  toggleMatchCoach(matchId: string, coachId: string): void {
    const m = this.matches().find(x => x.id === matchId);
    if (!m) return;
    const set = new Set(m.coachIds);
    if (set.has(coachId)) set.delete(coachId);
    else set.add(coachId);
    this.updateMatch(matchId, { coachIds: this.roster().map(p => p.id).filter(id => set.has(id)) });
  }

  /** Mark a traveller as making their own way (no seat needed), or as needing a ride again. */
  toggleOwnWay(matchId: string, personId: string): void {
    const m = this.matches().find(x => x.id === matchId);
    if (!m) return;
    const noRideIds = m.noRideIds.includes(personId)
      ? m.noRideIds.filter(x => x !== personId)
      : [...m.noRideIds, personId];
    this.updateMatch(matchId, { noRideIds });
  }

  addHelper(matchId: string, list: HelperList, name: string, note: string): void {
    const n = name.trim();
    const m = this.matches().find(x => x.id === matchId);
    if (!n || !m) return;
    const h: Helper = { id: newId(), name: n, note: note.trim() };
    this.updateMatch(matchId, { [list]: [...m[list], h] });
  }

  removeHelper(matchId: string, list: HelperList, helperId: string): void {
    const m = this.matches().find(x => x.id === matchId);
    if (m) this.updateMatch(matchId, { [list]: m[list].filter(h => h.id !== helperId) });
  }

  addCar(matchId: string, driver: string, seats: number): void {
    const d = driver.trim();
    const m = this.matches().find(x => x.id === matchId);
    if (!d || !m) return;
    const car: Car = { id: newId(), driver: d, seats: Math.max(0, Math.round(seats)) };
    this.updateMatch(matchId, { cars: [...m.cars, car] });
  }

  setCarSeats(matchId: string, carId: string, seats: number): void {
    const m = this.matches().find(x => x.id === matchId);
    if (m) this.updateMatch(matchId, { cars: m.cars.map(c => (c.id === carId ? { ...c, seats: Math.max(0, seats) } : c)) });
  }

  removeCar(matchId: string, carId: string): void {
    const m = this.matches().find(x => x.id === matchId);
    if (m) this.updateMatch(matchId, { cars: m.cars.filter(c => c.id !== carId) });
  }

  // ---------- rotation plan ----------

  /** Priority for plans: players who started / played least this season first. */
  private planOrder(playerIds: string[]): string[] {
    return E.suggestStarters(playerIds, this.history(), playerIds.length);
  }

  private planShape(settings: GameSettings, shiftsPerPeriod: number, subsPerShift?: number): PlanShape {
    return { periods: settings.periods, periodMinutes: settings.periodMinutes, onCourt: settings.onCourt, shiftsPerPeriod, subsPerShift };
  }

  /** A new plan: random starting lineup, the rest planned evenly. */
  private makePlan(playerIds: string[], settings: GameSettings, shiftsPerPeriod: number, subsPerShift?: number): RotationPlan {
    return planRest({
      playerIds: this.planOrder(playerIds),
      shape: this.planShape(settings, shiftsPerPeriod, subsPerShift),
      locked: 0,
      start: randomStart(playerIds, settings.onCourt),
    });
  }

  /**
   * Make or redo the plan. Locked shifts are kept when they still fit the game shape;
   * with nothing locked the starting lineup is drawn at random again.
   */
  generateMatchPlan(matchId: string, playerIds: string[], settings: GameSettings, shiftsPerPeriod: number, subsPerShift: number): void {
    const m = this.matches().find(x => x.id === matchId);
    const shape = this.planShape(settings, shiftsPerPeriod, subsPerShift);
    const old = m?.plan;
    const locked = old?.locked && old.shiftsPerPeriod === shiftsPerPeriod && old.shifts.length === shiftCount(shape) ? old.locked : 0;
    const plan = locked
      ? planRest({ plan: old, playerIds: this.planOrder(playerIds), shape, locked })
      : this.makePlan(playerIds, settings, shiftsPerPeriod, subsPerShift);
    this.updateMatch(matchId, { plan });
  }

  /** Draw a new random starting lineup and plan the rest (clears any locks). */
  shuffleMatchStart(matchId: string, playerIds: string[], settings: GameSettings, shiftsPerPeriod: number, subsPerShift: number): void {
    this.updateMatch(matchId, { plan: this.makePlan(playerIds, settings, shiftsPerPeriod, subsPerShift) });
  }

  /** Lock shifts 0…index as they are and plan every shift after them. */
  lockMatchShift(matchId: string, index: number, playerIds: string[], settings: GameSettings): void {
    const m = this.matches().find(x => x.id === matchId);
    if (!m?.plan) return;
    const shape = this.planShape(settings, m.plan.shiftsPerPeriod, m.plan.subsPerShift);
    this.updateMatch(matchId, { plan: planRest({ plan: m.plan, playerIds: this.planOrder(playerIds), shape, locked: index + 1 }) });
  }

  /** Unlock shift `index` and everything after it (nothing is re-planned). */
  unlockMatchShift(matchId: string, index: number): void {
    const m = this.matches().find(x => x.id === matchId);
    if (!m?.plan) return;
    const { locked: _old, ...rest } = m.plan;
    this.updateMatch(matchId, { plan: index > 0 ? { ...rest, locked: index } : rest });
  }

  toggleMatchPlanCell(matchId: string, shift: number, playerId: string): void {
    const m = this.matches().find(x => x.id === matchId);
    if (!m?.plan) return;
    this.updateMatch(matchId, { plan: toggleCell(m.plan, shift, playerId, this.roster().map(p => p.id)) });
  }

  swapMatchPlan(matchId: string, shift: number, outId: string, inId: string): void {
    const m = this.matches().find(x => x.id === matchId);
    if (!m?.plan) return;
    this.updateMatch(matchId, { plan: swapInShift(m.plan, shift, outId, inId, this.roster().map(p => p.id)) });
  }

  clearMatchPlan(matchId: string): void {
    this.updateMatch(matchId, { plan: undefined });
  }

  /** During a game: keep the plan through shift `index`, re-plan the shifts after it. */
  lockGameShift(index: number): void {
    this.mutate(g => E.lockAndReplan(g, index));
  }

  unlockGameShift(index: number): void {
    this.mutate(g => E.unlockGameShift(g, index));
  }

  /** Make the next planned change now and re-time the rest of the plan. */
  switchNow(): void {
    this.mutate(g => E.switchNow(g));
  }

  /** Add one more change after the last shift (late in a game). */
  addGameShift(): void {
    this.mutate(g => E.addShift(g));
  }

  /** Remove a change added during the game, before it has started. */
  removeGameShift(): void {
    this.mutate(g => E.removeLastShift(g));
  }

  /** During a game: re-plan the rest from the minutes actually played. */
  replanGame(): void {
    this.mutate(g => E.replanRest(g));
  }

  /** During a game: move a player on/off court in the current or a later shift of the plan. */
  toggleGamePlanCell(shift: number, playerId: string): void {
    this.mutate(g => E.toggleGamePlanCell(g, shift, playerId));
  }

  swapGamePlan(shift: number, outId: string, inId: string): void {
    this.mutate(g => E.swapGamePlan(g, shift, outId, inId));
  }

  /** During a game without a plan: make one for the rest of the game. */
  createGamePlan(): void {
    this.mutate(g => E.createPlanMidGame(g));
  }

  /** Start playing-time tracking for a match with the players who actually showed up. */
  startMatchGame(matchId: string, presentIds: string[], settings: GameSettings): void {
    const m = this.matches().find(x => x.id === matchId);
    if (!m) return;
    let plan: E.PlanForGame | undefined;
    if (m.plan) {
      const ids = this.players().map(p => p.id).filter(id => presentIds.includes(id));
      const shape = { periods: settings.periods, periodMinutes: settings.periodMinutes, onCourt: settings.onCourt, shiftsPerPeriod: m.plan.shiftsPerPeriod };
      // A plan made for other players or another game length is redone for who is actually here.
      const p = planFits(m.plan, ids, shape) ? m.plan : this.makePlan(ids, settings, m.plan.shiftsPerPeriod, m.plan.subsPerShift);
      if (p !== m.plan) this.updateMatch(matchId, { plan: p });
      plan = {
        shiftMs: (settings.periodMinutes * E.MINUTE) / p.shiftsPerPeriod,
        shiftsPerPeriod: p.shiftsPerPeriod,
        ...(p.subsPerShift ? { subsPerShift: p.subsPerShift } : {}),
        ...(p.locked ? { locked: p.locked } : {}),
        shifts: p.shifts,
      };
    }
    const gameId = this.newGame(presentIds, settings, m.opponent, matchId, plan);
    this.showLiveGame();
    this.updateMatch(matchId, { gameId });
  }

  // ---------- game lifecycle ----------

  newGame(presentIds: string[], settings: GameSettings, opponent: string, matchId?: string, plan?: E.PlanForGame): string {
    // Only members who play get playing time — a coach-only member never goes on court.
    const players = this.roster().filter(p => p.plays && presentIds.includes(p.id));
    const starters = E.suggestStarters(players.map(p => p.id), this.history(), settings.onCourt);
    this.settings.set({ ...settings });
    const game = E.createGame({ id: newId(), now: Date.now(), settings, players, starters, opponent, plan });
    this.game.set(matchId ? { ...game, matchId } : game);
    this.viewingId.set(null);
    return game.id;
  }

  suggestStarters(): void {
    this.mutate(g => {
      if (g.status !== 'ready') return g;
      const onCourt = E.suggestStarters(g.available, this.history(), g.settings.onCourt);
      return E.courtToPlan({ ...g, onCourt, starters: onCourt });
    });
  }

  toggleClock(): void {
    this.mutate((g, now) => (g.status === 'running' ? E.pauseClock(g, now) : E.startClock(g, now)));
  }

  endGame(): void {
    this.browsingMatches.set(false);
    this.mutate((g, now) => E.finishGame(g, now));
  }

  discardGame(): void {
    this.browsingMatches.set(false);
    const g = this.game();
    if (g?.matchId) this.updateMatch(g.matchId, { gameId: undefined });
    this.game.set(null);
    // Back to the match the tracking was for, ready to start again.
    if (g?.matchId) this.openMatchId.set(g.matchId);
  }

  /** Leave the summary of a just-finished game and go back to setup. */
  closeFinishedGame(): void {
    const g = this.game();
    if (g?.status === 'finished') {
      this.archive(g);
      this.game.set(null);
      this.openMatchId.set(g.matchId ?? null);
    }
  }

  // ---------- substitutions ----------

  /** Bumped when a manual change re-planned the rotation, so the game screen can say so. */
  readonly planFollowed = signal(0);

  /** A swap the plan asked for (the "Byt" buttons): the plan stays as it is. */
  plannedSubstitute(outId: string, inId: string): void {
    this.mutate(g => E.substitute(g, outId, inId));
  }

  /** A swap made by hand on the court/bench cards: the plan follows if it differs from the plan. */
  substitute(outId: string, inId: string): void {
    this.mutate(g => {
      const planned = E.isPlannedSwap(g, outId, inId);
      const next = E.substitute(g, outId, inId);
      return planned || next === g ? next : this.followPlan(next);
    });
  }

  applySuggestions(): void {
    // Following a plan, "Byt alla" is the planned change made now — late or on time — so the rest
    // of the plan is re-timed from this moment.
    this.mutate(g => (g.plan ? E.switchNow(g) : E.suggestSubs(g).reduce((acc, s) => E.substitute(acc, s.outId, s.inId), g)));
  }

  sendIn(id: string): void {
    this.mutate(g => { const n = E.sendIn(g, id); return n === g ? n : this.followPlan(n); });
  }

  sendOut(id: string): void {
    this.mutate(g => { const n = E.sendOut(g, id); return n === g ? n : this.followPlan(n); });
  }

  undoLastSub(): void {
    this.mutate(g => { const n = E.undoLastSub(g); return n === g ? n : this.followPlan(n); });
  }

  private followPlan(g: Game): Game {
    const next = E.followManualChange(g);
    if (next !== g) this.planFollowed.update(n => n + 1);
    return next;
  }

  markUnavailable(id: string): void {
    this.mutate(g => E.markUnavailable(g, id));
  }

  markAvailable(id: string): void {
    this.mutate(g => E.markAvailable(g, id));
  }

  addLatePlayer(id: string): void {
    const p = this.roster().find(x => x.id === id);
    if (p) this.mutate(g => E.addPlayer(g, p));
  }

  // ---------- history ----------

  deleteGame(id: string): void {
    this.history.update(h => h.filter(g => g.id !== id));
    this.matches.update(ms => ms.map(m => (m.gameId === id ? { ...m, gameId: undefined } : m)));
    if (this.viewingId() === id) this.viewingId.set(null);
  }

  exportBackup(): string {
    const b: Backup = { app: 'courtside', version: 2, roster: this.roster(), history: this.history(), matches: this.matches() };
    return JSON.stringify(b, null, 2);
  }

  /** Returns false if the text isn't a Courtside backup. */
  importBackup(text: string): boolean {
    try {
      const b = JSON.parse(text) as Partial<Backup>;
      if (b.app !== 'courtside' || !Array.isArray(b.roster) || !Array.isArray(b.history)) return false;
      // Backups from older app versions go through the same upgrade as saved data.
      const s = normalizeState({ roster: b.roster, history: b.history, matches: b.matches });
      this.roster.set(s.roster);
      this.history.set(s.history);
      this.matches.set(s.matches);
      return true;
    } catch {
      return false;
    }
  }

  // ---------- internals ----------

  private mutate(fn: (g: Game, now: number) => Game): void {
    const g = this.game();
    if (!g) return;
    const now = Date.now();
    this.game.set(fn(E.tick(g, now), now));
  }

  private tickNow(): void {
    const g = this.game();
    if (g?.status === 'running') this.game.set(E.tick(g, Date.now()));
  }

  private archive(g: Game): void {
    this.history.update(h => [g, ...h.filter(x => x.id !== g.id)].sort((a, b) => b.createdAt - a.createdAt));
  }

  /** Keep the screen on while a game is in progress (where the browser supports it). */
  private async syncWakeLock(): Promise<void> {
    const g = this.game();
    const want = !!g && g.status !== 'finished' && g.status !== 'ready';
    const wl = (navigator as Navigator & { wakeLock?: { request(type: 'screen'): Promise<{ release(): Promise<void> }> } }).wakeLock;
    if (this.wakeLockPending) return;
    try {
      if (want && !this.wakeLock && wl && document.visibilityState === 'visible') {
        this.wakeLockPending = true;
        const lock = await wl.request('screen');
        this.wakeLockPending = false;
        this.wakeLock = lock;
        (lock as unknown as EventTarget).addEventListener?.('release', () => {
          if (this.wakeLock === lock) this.wakeLock = null;
        });
      } else if (!want && this.wakeLock) {
        const lock = this.wakeLock;
        this.wakeLock = null;
        await lock.release();
      }
    } catch {
      /* not supported or denied — not critical */
      this.wakeLockPending = false;
    }
  }
}

function vibrate(pattern: number[]): void {
  try {
    navigator.vibrate?.(pattern);
  } catch {
    /* unsupported */
  }
}

function roleFlags(role: MemberRole): { plays: boolean; coach: boolean } {
  return { plays: role !== 'coach', coach: role !== 'player' };
}
