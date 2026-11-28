import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { CourtStore } from '../core/court.store';
import { I18nService } from '../core/i18n/i18n.service';
import * as E from '../core/game-engine';
import { Game, Player, PlayerClock } from '../core/models';
import { DialogService } from '../core/dialog.service';
import { ShiftListComponent } from './shift-list.component';
import { loadJson, saveJson } from '../core/storage';
import { shortNames } from '../core/names';

interface Card {
  p: Player;
  c: PlayerClock;
  /** Played time minus the team average, ms. */
  diff: number;
  /** 0–100, relative to whoever has played most. */
  bar: number;
}

type Selection = { side: 'court' | 'bench'; id: string } | null;

const EVEN_MS = 30_000;

@Component({
  selector: 'app-live',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ShiftListComponent, NgTemplateOutlet],
  template: `
    @let g = game();
    <div class="subbar">
      <button class="link back" type="button" (click)="store.showMatchList()">‹ {{ i18n.t('match.back') }}</button>
    </div>
    <section class="scoreboard" [class.due]="store.subDue()">
      <div class="score-top">
        <span class="period">{{ i18n.t('live.periodOf', { n: g.period + 1, total: g.settings.periods }) }}</span>
        @if (g.opponent) {
          <span class="muted">{{ i18n.t('live.vs', { opponent: g.opponent }) }}</span>
        }
      </div>
      <div class="clock" [class.stopped]="g.status !== 'running'" aria-live="off">{{ clock() }}</div>
      <div class="status-line">{{ statusText() }}</div>
      <button class="primary big block clock-btn" type="button" [class.pause]="g.status === 'running'" (click)="store.toggleClock()">
        {{ clockButtonText() }}
      </button>
      <div class="score-actions">
        @if (lastSub(); as u) {
          <button class="ghost small" type="button" (click)="store.undoLastSub()">
            {{ i18n.t('live.undo', { out: label(u.outId), in: label(u.inId) }) }}
          </button>
        }
        <span class="grow"></span>
        @if (g.status === 'ready') {
          <button class="ghost small" type="button" (click)="discard()">{{ i18n.t('live.discard') }}</button>
        } @else {
          <button class="ghost small" type="button" (click)="end()">{{ i18n.t('live.endGame') }}</button>
        }
      </div>
    </section>

    <section class="playtime" [attr.aria-label]="i18n.t('live.playTime')">
      <div class="playtime-head">
        <strong>{{ i18n.t('live.playTime') }}</strong>
        <span class="muted small-text grow">{{ i18n.t('live.playTimeAvg', { time: fmt(avgMs()) }) }}</span>
        <ng-container [ngTemplateOutlet]="miniClock" />
      </div>
      <div class="plan-minutes">
        @for (t of playTimes(); track t.id) {
          <span class="pm-chip" [class.on]="t.on"><span class="pm-name">{{ t.name }}</span><strong>{{ fmt(t.ms) }}</strong></span>
        }
      </div>
    </section>

    @if (g.plan) {
      <section class="plan-live" [class.stale]="stale()">
        <div class="plan-live-head">
          <strong class="grow">{{ i18n.t('plan.title') }}</strong>
          <ng-container [ngTemplateOutlet]="miniClock" />
        </div>
        @if (shift(); as sh) {
          <p class="muted small-text plan-shift-no">{{ i18n.t('live.planShift', { n: sh.index + 1, total: sh.count }) }}</p>
        }
        @if (showFollowed()) {
          <p class="plan-followed" role="status">✓ {{ i18n.t('live.planFollowed') }}</p>
        }
        @if (nextChange(); as nc) {
          <p class="plan-next">{{ i18n.t('live.planNext', { time: fmt(nc.atMs - elapsed()) }) }}</p>
          @if (nc.inIds.length) {
            <div class="plan-io">
              <span class="io-label in">{{ i18n.t('live.planIn') }}</span>
              <span>{{ names(nc.inIds) }}</span>
            </div>
            <div class="plan-io">
              <span class="io-label out">{{ i18n.t('live.planOut') }}</span>
              <span>{{ names(nc.outIds) }}</span>
            </div>
          } @else {
            <p class="muted small-text">{{ i18n.t('live.noChange') }}</p>
          }
        } @else {
          <p class="plan-next">{{ i18n.t('live.planLast') }}</p>
        }
        @if (canSwitchNow() && !showPlan()) {
          <button class="primary block switch-now" type="button" (click)="store.switchNow()">{{ i18n.t('live.switchNow') }}</button>
        }
        @if (stale()) {
          <p class="small-text">{{ i18n.t('live.replanHint') }}</p>
          <button class="primary small" type="button" (click)="store.replanGame()">{{ i18n.t(g.status === 'ready' ? 'plan.redoPlan' : 'live.replan') }}</button>
        }
        <div class="plan-live-actions">
          <button class="ghost small" type="button" [attr.aria-expanded]="showPlan()" (click)="togglePlan()">
            {{ showPlan() ? i18n.t('live.hidePlan') : i18n.t('live.showPlan') }}
          </button>
          @if (!stale()) {
            <button class="link small-text" type="button" (click)="store.replanGame()">{{ i18n.t(g.status === 'ready' ? 'plan.redoPlan' : 'live.replan') }}</button>
          }
        </div>
        @if (showPlan() && shift(); as sh) {
          <p class="muted small-text plan-edit-hint">{{ i18n.t(g.status === 'ready' ? 'live.planEditHintReady' : 'live.planEditHint') }}</p>
          <app-shift-list [shifts]="g.plan.shifts" [shiftsPerPeriod]="g.plan.shiftsPerPeriod" [periodMinutes]="g.settings.periodMinutes"
            [onCourt]="g.settings.onCourt" [players]="planPlayers()" [fromIndex]="sh.index" [currentIndex]="sh.index"
            [switchIndex]="switchIdx()" (switchNow)="store.switchNow()"
            [lockedCount]="lockedLive()" (lock)="store.lockGameShift($event)" (unlock)="store.unlockGameShift($event)"
            [starts]="g.plan.starts ?? null" [periods]="g.settings.periods"
            (toggle)="store.toggleGamePlanCell($event.shift, $event.id)" />
        }
        @if (canAddShift() || canRemoveShift()) {
          <div class="plan-extra">
            @if (canAddShift()) {
              <button class="ghost small" type="button" (click)="store.addGameShift()">+ {{ i18n.t('live.addShift') }}</button>
            }
            @if (canRemoveShift()) {
              <button class="link small-text" type="button" (click)="store.removeGameShift()">{{ i18n.t('live.removeShift') }}</button>
            }
          </div>
        }
      </section>
    } @else if (!g.plan) {
      <section class="plan-live none">
        <span class="muted small-text grow">{{ i18n.t('live.noPlan') }}</span>
        <button class="ghost small" type="button" (click)="createPlan()">{{ i18n.t(g.status === 'ready' ? 'plan.create' : 'live.createPlan') }}</button>
      </section>
    }

    @if (showSuggestions()) {
      <section class="suggest" [class.due]="store.subDue()" role="status">
        <div class="section-head">
          <h2>{{ g.plan ? (store.subDue() ? i18n.t('live.planDue') : i18n.t('live.planSuggested')) : (store.subDue() ? i18n.t('live.subDue') : i18n.t('live.suggested')) }}</h2>
          <span class="muted small-text grow">{{ i18n.t('live.subSince', { time: sinceLastSub() }) }}</span>
          <ng-container [ngTemplateOutlet]="miniClock" />
        </div>
        <ul>
          @for (s of suggestions(); track s.outId) {
            <li>
              <span class="swap-out">{{ label(s.outId) }}</span>
              <span class="arrow" aria-hidden="true">⇄</span>
              <span class="swap-in">{{ label(s.inId) }}</span>
              <button class="primary small" type="button" (click)="g.plan ? store.plannedSubstitute(s.outId, s.inId) : store.substitute(s.outId, s.inId)">{{ i18n.t('live.apply') }}</button>
            </li>
          }
        </ul>
        @if (suggestions().length > 1) {
          <button class="primary block" type="button" (click)="store.applySuggestions()">{{ i18n.t('live.applyAll') }}</button>
        }
      </section>
    }

    <section class="panel tight">
      <div class="section-head">
        <h2>{{ i18n.t('live.court') }} <span class="muted">{{ i18n.t('live.courtCount', { count: g.onCourt.length, max: g.settings.onCourt }) }}</span></h2>
        @if (g.status === 'ready') {
          <button class="ghost small" type="button" (click)="store.suggestStarters()">{{ i18n.t('live.suggestStarters') }}</button>
        }
        <ng-container [ngTemplateOutlet]="miniClock" />
      </div>
      <p class="hint" [class.active]="!!selection()">{{ hint() }}
        @if (selection()) {
          <button class="link" type="button" (click)="selection.set(null)">{{ i18n.t('live.cancelSelect') }}</button>
        }
      </p>
      <div class="cards">
        @for (k of court(); track k.p.id) {
          <div class="pcard-wrap">
            <button class="pcard court" type="button" [class.selected]="isSelected('court', k.p.id)" (click)="tapCourt(k.p.id)"
              [attr.aria-pressed]="isSelected('court', k.p.id)">
              <span class="pc-head"><span class="jersey">{{ k.p.number || '–' }}</span><span class="name">{{ k.p.name }}</span></span>
              <span class="mins">{{ fmt(k.c.playedMs) }}</span>
              <span class="bar"><i [style.width.%]="k.bar"></i></span>
              <span class="pc-meta">
                @if (g.status !== 'ready') {
                  <span>{{ i18n.t('live.onFor', { time: fmt(k.c.stintMs) }) }}</span>
                }
                <span class="diff" [class.over]="k.diff > evenMs" [class.under]="k.diff < -evenMs">{{ diffText(k.diff) }}</span>
              </span>
            </button>
            @if (g.status === 'ready') {
              <button class="corner-btn" type="button" (click)="store.sendOut(k.p.id)" [attr.aria-label]="i18n.t('live.takeOut', { name: k.p.name })">×</button>
            }
          </div>
        }
      </div>
    </section>

    <section class="panel tight">
      <div class="section-head"><h2>{{ i18n.t('live.bench') }}</h2><ng-container [ngTemplateOutlet]="miniClock" /></div>
      <div class="cards">
        @for (k of benchCards(); track k.p.id) {
          <div class="pcard-wrap">
            <button class="pcard bench" type="button" [class.selected]="isSelected('bench', k.p.id)" (click)="tapBench(k.p.id)"
              [attr.aria-pressed]="isSelected('bench', k.p.id)">
              <span class="pc-head"><span class="jersey">{{ k.p.number || '–' }}</span><span class="name">{{ k.p.name }}</span></span>
              <span class="mins">{{ fmt(k.c.playedMs) }}</span>
              <span class="bar"><i [style.width.%]="k.bar"></i></span>
              <span class="pc-meta">
                @if (g.status !== 'ready') {
                  <span [class.long-wait]="k.c.stintMs >= longWaitMs()">{{ i18n.t('live.waiting', { time: fmt(k.c.stintMs) }) }}</span>
                }
                <span class="diff" [class.over]="k.diff > evenMs" [class.under]="k.diff < -evenMs">{{ diffText(k.diff) }}</span>
              </span>
            </button>
            <button class="corner-btn" type="button" (click)="store.markUnavailable(k.p.id)" [attr.aria-label]="i18n.t('live.markOut', { name: k.p.name })">
              <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8" /><path d="m6.5 6.5 11 11" /></svg>
            </button>
          </div>
        }
      </div>

      @if (outPlayers().length) {
        <h3 class="sub-head">{{ i18n.t('live.out') }}</h3>
        <div class="chips">
          @for (p of outPlayers(); track p.id) {
            <button class="chip" type="button" (click)="store.markAvailable(p.id)" [attr.aria-label]="i18n.t('live.markIn', { name: p.name })">
              {{ p.number ? '#' + p.number + ' ' : '' }}{{ p.name }} <span aria-hidden="true">↺</span>
            </button>
          }
        </div>
      }

      <details class="late">
        <summary>{{ i18n.t('live.addLate') }}</summary>
        @if (lateCandidates().length) {
          <div class="chips">
            @for (p of lateCandidates(); track p.id) {
              <button class="chip" type="button" (click)="store.addLatePlayer(p.id)">+ {{ p.number ? '#' + p.number + ' ' : '' }}{{ p.name }}</button>
            }
          </div>
        } @else {
          <p class="muted small-text">{{ i18n.t('live.addLateNone') }}</p>
        }
      </details>
    </section>

    <!-- Game clock and pause in every block, so the coach never has to scroll back up. -->
    <ng-template #miniClock>
      <button type="button" class="mini-clock" [class.running]="g.status === 'running'" (click)="store.toggleClock()"
        [attr.aria-label]="clockButtonText() + ' (' + clock() + ')'">
        <span class="mc-period">{{ i18n.t('live.periodShort', { n: g.period + 1 }) }}</span>
        <strong>{{ clock() }}</strong>
        <span class="mc-icon" aria-hidden="true">{{ g.status === 'running' ? '❚❚' : '▶' }}</span>
      </button>
    </ng-template>
  `,
})
export class LiveComponent {
  readonly store = inject(CourtStore);
  readonly i18n = inject(I18nService);

  readonly selection = signal<Selection>(null);
  private readonly dialog = inject(DialogService);
  readonly evenMs = EVEN_MS;
  readonly fmt = E.formatClock;

  readonly game = computed(() => this.store.game() as Game);
  readonly longWaitMs = computed(() => Math.max(1, this.game().settings.subEveryMinutes) * E.MINUTE);

  private readonly byId = computed(() => new Map(this.game().players.map(p => [p.id, p])));

  private readonly cardsFor = (ids: string[]): Card[] => {
    const g = this.game();
    const avg = E.averagePlayedMs(g);
    const max = Math.max(1, ...g.available.map(id => g.clocks[id]?.playedMs ?? 0));
    return ids.flatMap(id => {
      const p = this.byId().get(id);
      const c = g.clocks[id];
      return p && c ? [{ p, c, diff: c.playedMs - avg, bar: (c.playedMs / max) * 100 }] : [];
    });
  };

  /** Everyone here, in squad order, with minutes so far: always visible near the clock. */
  readonly playTimes = computed(() => {
    const g = this.game();
    const here = new Set(g.available);
    const players = g.players.filter(p => here.has(p.id));
    const short = shortNames(players);
    const on = new Set(g.onCourt);
    return players.map(p => ({ id: p.id, name: short.get(p.id) ?? p.name, ms: g.clocks[p.id]?.playedMs ?? 0, on: on.has(p.id) }));
  });
  readonly avgMs = computed(() => E.averagePlayedMs(this.game()));

  readonly court = computed(() => this.cardsFor(this.game().onCourt));
  /** Bench ordered by who needs minutes most. */
  readonly benchCards = computed(() =>
    this.cardsFor(E.bench(this.game())).sort((a, b) => a.c.playedMs - b.c.playedMs || b.c.stintMs - a.c.stintMs));
  readonly outPlayers = computed(() => E.unavailable(this.game()).flatMap(id => this.byId().get(id) ?? []));
  readonly lateCandidates = computed(() => {
    const inGame = new Set(this.game().players.map(p => p.id));
    return this.store.players().filter(p => !inGame.has(p.id));
  });

  readonly suggestions = computed(() => E.suggestSubs(this.game()));
  readonly shift = computed(() => E.currentShift(this.game()));
  readonly nextChange = computed(() => E.nextPlannedChange(this.game()));
  readonly elapsed = computed(() => E.totalElapsedMs(this.game()));
  readonly stale = computed(() => E.planIsStale(this.game()));

  /** Short "plan updated" note after a manual change re-planned the rotation. */
  readonly showFollowed = signal(false);
  private followedTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly followedWatch = effect(() => {
    if (this.store.planFollowed() === 0) return;
    this.showFollowed.set(true);
    clearTimeout(this.followedTimer);
    this.followedTimer = setTimeout(() => this.showFollowed.set(false), 4000);
  });
  /** "Byt nu" is offered during play when there is a change left to make. */
  readonly canAddShift = computed(() => E.canAddShift(this.game()));
  readonly canRemoveShift = computed(() => E.canRemoveLastShift(this.game()));
  readonly switchIdx = computed(() => E.switchTarget(this.game()) ?? -1);
  readonly canSwitchNow = computed(() => {
    const g = this.game();
    const s = g.status;
    if (!g.plan || s === 'ready' || s === 'finished') return false;
    return E.planSubs(g).length > 0 || !!this.nextChange();
  });
  /** Locked shifts during the game: those the coach locked, never fewer than the ones already played. */
  readonly lockedLive = computed(() => Math.max(this.shift()?.index ?? 0, this.game().plan?.locked ?? 0));

  /** Plan list open on the game screen (remembered on this phone). */
  readonly showPlan = signal(loadJson<boolean>('cs.livePlanOpen', false) === true);
  /** Players who can be planned now: available ones, in roster order. */
  readonly planPlayers = computed(() => this.game().players.filter(p => this.game().available.includes(p.id)));

  togglePlan(): void {
    this.showPlan.update(v => !v);
    saveJson('cs.livePlanOpen', this.showPlan());
  }

  createPlan(): void {
    this.store.createGamePlan();
    this.showPlan.set(true);
    saveJson('cs.livePlanOpen', true);
  }

  readonly showSuggestions = computed(() => {
    const s = this.game().status;
    if (this.suggestions().length === 0 || s === 'ready') return false;
    // With a plan the suggestions are the plan's own changes — always worth showing.
    return !!this.game().plan || this.store.subDue() || s === 'paused' || s === 'break';
  });
  readonly sinceLastSub = computed(() => E.formatClock(E.totalElapsedMs(this.game()) - this.game().lastSubAtMs));
  readonly lastSub = computed(() => this.game().subs.at(-1) ?? null);

  readonly clock = computed(() => E.formatClock(Math.ceil(E.periodRemainingMs(this.game()) / 1000) * 1000));

  readonly statusText = computed(() => {
    const g = this.game();
    switch (g.status) {
      case 'ready': return this.i18n.t('live.status.ready');
      case 'running': return this.i18n.t('live.status.running');
      case 'paused': return this.i18n.t('live.status.paused');
      default: return this.i18n.t('live.status.break', { n: g.period + 1 });
    }
  });

  readonly clockButtonText = computed(() => {
    const g = this.game();
    switch (g.status) {
      case 'ready': return this.i18n.t('live.tipOff');
      case 'running': return this.i18n.t('live.pause');
      case 'paused': return this.i18n.t('live.resume');
      default: return this.i18n.t('live.nextPeriod', { n: g.period + 2 });
    }
  });

  readonly hint = computed(() => {
    const sel = this.selection();
    if (sel) {
      const name = this.byId().get(sel.id)?.name ?? '';
      return this.i18n.t(sel.side === 'court' ? 'live.selected' : 'live.selectedBench', { name });
    }
    return this.i18n.t(this.game().status === 'ready' ? 'live.readyHint' : 'live.tapHint');
  });

  names(ids: string[]): string {
    return ids.map(id => this.label(id)).join(', ');
  }

  label(id: string): string {
    const p = this.byId().get(id);
    if (!p) return '?';
    return p.number ? `#${p.number} ${p.name}` : p.name;
  }

  diffText(ms: number): string {
    if (Math.abs(ms) <= EVEN_MS) return this.i18n.t('live.even');
    const sign = ms > 0 ? '+' : '−';
    return this.i18n.t('live.vsAvg', { diff: sign + E.formatClock(Math.abs(ms)) });
  }

  isSelected(side: 'court' | 'bench', id: string): boolean {
    const s = this.selection();
    return !!s && s.side === side && s.id === id;
  }

  tapCourt(id: string): void {
    const sel = this.selection();
    if (sel?.side === 'bench') {
      this.store.substitute(id, sel.id);
      this.selection.set(null);
    } else {
      this.selection.set(this.isSelected('court', id) ? null : { side: 'court', id });
    }
  }

  tapBench(id: string): void {
    const sel = this.selection();
    const g = this.game();
    if (sel?.side === 'court') {
      this.store.substitute(sel.id, id);
      this.selection.set(null);
    } else if (g.onCourt.length < g.settings.onCourt) {
      this.store.sendIn(id);
      this.selection.set(null);
    } else {
      this.selection.set(this.isSelected('bench', id) ? null : { side: 'bench', id });
    }
  }

  async end(): Promise<void> {
    const ok = await this.dialog.confirm(this.i18n.t('live.endConfirm'), this.i18n.t('live.endGame'), this.i18n.t('dialog.cancel'));
    if (ok) this.store.endGame();
  }

  async discard(): Promise<void> {
    const ok = await this.dialog.confirm(this.i18n.t('live.discardConfirm'), this.i18n.t('live.discard'), this.i18n.t('dialog.cancel'), true);
    if (ok) this.store.discardGame();
  }
}
