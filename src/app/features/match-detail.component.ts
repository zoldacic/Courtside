import { ChangeDetectionStrategy, Component, computed, inject, input, linkedSignal, signal } from '@angular/core';
import { CourtStore } from '../core/court.store';
import { DialogService } from '../core/dialog.service';
import { I18nService } from '../core/i18n/i18n.service';
import { TranslationKey } from '../core/i18n/en';
import { carCheck, travellerIds } from '../core/match-util';
import { GameSettings, Match } from '../core/models';
import { HelperListComponent } from './helper-list.component';
import { RotationPlanComponent } from './rotation-plan.component';

interface Stepper {
  key: keyof GameSettings;
  label: TranslationKey;
  min: number;
  max: number;
  unit: boolean;
}

@Component({
  selector: 'app-match-detail',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [HelperListComponent, RotationPlanComponent],
  template: `
    @let m = match();
    <div class="subbar">
      <button class="link back" type="button" (click)="store.openMatchId.set(null)">‹ {{ i18n.t('match.back') }}</button>
      <button class="primary small" type="button" (click)="store.createMatch()">+ {{ i18n.t('matches.new') }}</button>
    </div>

    <section class="match-hero" [class.away]="!m.home">
      <span class="ha-big">{{ i18n.t(m.home ? 'matches.home' : 'matches.away') }}</span>
      <h1>{{ m.opponent || i18n.t('matches.noOpponent') }}</h1>
      <p>{{ i18n.matchDate(m.date) }}{{ m.time ? ' · ' + m.time : '' }}{{ m.location ? ' · ' + m.location : '' }}</p>
      @if (canPlan()) {
        <button class="hero-shortcut" type="button" (click)="goToPlan()">
          {{ m.plan ? '✓ ' : '' }}{{ i18n.t('plan.title') }} ↓
        </button>
      }
    </section>

    <!-- Basics -->
    <section class="card">
      <label class="field">
        <span>{{ i18n.t('match.opponent') }}</span>
        <input id="m-opponent" #opp [value]="m.opponent" maxlength="40" (input)="patch({ opponent: opp.value })" />
      </label>
      <div class="field-row">
        <label class="field">
          <span>{{ i18n.t('match.date') }}</span>
          <input id="m-date" #date type="date" [value]="m.date" (change)="date.value && patch({ date: date.value })" />
        </label>
        <label class="field">
          <span>{{ i18n.t('match.time') }}</span>
          <input id="m-time" #time type="time" [value]="m.time" (change)="patch({ time: time.value })" />
        </label>
      </div>
      <label class="field">
        <span>{{ i18n.t('match.location') }}</span>
        <input id="m-location" #loc [value]="m.location" maxlength="60" [placeholder]="i18n.t('match.locationHint')"
          (input)="patch({ location: loc.value })" />
      </label>
      <div class="field">
        <span id="ha-label">{{ i18n.t('match.homeAway') }}</span>
        <div class="segmented" role="group" aria-labelledby="ha-label">
          <button type="button" [class.on]="m.home" [attr.aria-pressed]="m.home" (click)="patch({ home: true })">
            {{ i18n.t('matches.home') }}
          </button>
          <button type="button" [class.on]="!m.home" [attr.aria-pressed]="!m.home" (click)="patch({ home: false })">
            {{ i18n.t('matches.away') }}
          </button>
        </div>
      </div>
    </section>

    <!-- Players -->
    <section class="card">
      <div class="section-head">
        <h2>{{ i18n.t('match.players') }}</h2>
        <span class="count-pill">{{ m.playerIds.length }}</span>
      </div>
      @if (!store.players().length) {
        <p class="muted">{{ i18n.t('match.noRoster') }}</p>
        <button class="ghost" type="button" (click)="store.tab.set('team')">{{ i18n.t('setup.goTeam') }}</button>
      } @else {
        <div class="row-between">
          <span class="muted small-text">{{ i18n.t('match.playersCount', { count: m.playerIds.length, total: store.players().length }) }}</span>
          <span>
            <button class="ghost small" type="button" (click)="store.setAllMatchPlayers(m.id, true)">{{ i18n.t('match.all') }}</button>
            <button class="ghost small" type="button" (click)="store.setAllMatchPlayers(m.id, false)">{{ i18n.t('match.none') }}</button>
          </span>
        </div>
        <ul class="checklist">
          @for (p of store.players(); track p.id) {
            <li>
              <label [class.checked]="m.playerIds.includes(p.id)">
                <input type="checkbox" [checked]="m.playerIds.includes(p.id)" (change)="store.toggleMatchPlayer(m.id, p.id)" />
                <span class="jersey">{{ p.number || '–' }}</span>
                <span class="name">{{ p.name }}</span>
              </label>
            </li>
          }
        </ul>
      }
    </section>

    <!-- Coaches -->
    <section class="card">
      <div class="section-head">
        <h2>{{ i18n.t('match.coaches') }}</h2>
        <span class="count-pill" [class.zero]="!m.coachIds.length">{{ m.coachIds.length }}</span>
      </div>
      @if (!store.coaches().length) {
        <p class="muted small-text">{{ i18n.t('match.noCoaches') }}</p>
      } @else {
        <ul class="checklist">
          @for (p of store.coaches(); track p.id) {
            <li>
              <label [class.checked]="m.coachIds.includes(p.id)">
                <input type="checkbox" [checked]="m.coachIds.includes(p.id)" (change)="store.toggleMatchCoach(m.id, p.id)" />
                <span class="jersey coach-jersey">{{ p.plays && p.number ? p.number : 'T' }}</span>
                <span class="name">{{ p.name }}</span>
              </label>
            </li>
          }
        </ul>
      }
    </section>

    <!-- Home: duties / Away: cars -->
    @if (m.home) {
      <section class="card">
        <app-helper-list [matchId]="m.id" list="kiosk" [helpers]="m.kiosk"
          [title]="i18n.t('match.kiosk')" [hint]="i18n.t('match.kioskHint')" />
      </section>
      <section class="card">
        <app-helper-list [matchId]="m.id" list="table" [helpers]="m.table"
          [title]="i18n.t('match.table')" [hint]="i18n.t('match.tableHint')" />
      </section>
    } @else {
      <section class="card">
        <div class="duty-head">
          <h3>{{ i18n.t('match.cars') }}</h3>
          <span class="count-pill" [class.zero]="!m.cars.length">{{ m.cars.length }}</span>
        </div>
        <h4 class="travel-head">{{ i18n.t('match.travel') }}</h4>
        @if (travellers().length) {
          <p class="muted small-text">{{ i18n.t('match.travelHint') }}</p>
          <div class="chips travel">
            @for (t of travellers(); track t.p.id) {
              <button class="chip" type="button" [class.own]="t.ownWay" [attr.aria-pressed]="t.ownWay"
                [attr.aria-label]="i18n.t(t.ownWay ? 'match.removeOwnWay' : 'match.markOwnWay', { name: t.p.name })"
                (click)="store.toggleOwnWay(m.id, t.p.id)">
                <span class="chip-name">{{ t.p.name }}</span>
                @if (t.isCoach) {
                  <span class="chip-tag">{{ i18n.t('match.coachTag') }}</span>
                }
                @if (t.ownWay) {
                  <span class="chip-tag own-tag">{{ i18n.t('match.ownWay') }}</span>
                }
              </button>
            }
          </div>
        } @else {
          <p class="muted small-text">{{ i18n.t('match.nobodyTravels') }}</p>
        }

        @let cc = cars();
        <div class="seat-status" [class.short]="cc.spare < 0" [class.ok]="cc.spare >= 0 && (m.cars.length > 0 || (cc.riders === 0 && travellers().length > 0))" role="status">
          <div class="seat-dots" aria-hidden="true">
            @for (i of seatDots(); track $index) {
              <span class="seat" [class.seated]="i === 'seated'" [class.unseated]="i === 'unseated'" [class.spare]="i === 'spare'"></span>
            }
          </div>
          <!-- The dots say it all on screen; the sentence is kept for screen readers. -->
          <span class="sr-only">{{ carText() }}</span>
        </div>

        <p class="muted small-text cars-hint">{{ i18n.t('match.carsHint') }}</p>
        <ul class="cars">
          @for (c of m.cars; track c.id) {
            <li>
              <span class="car-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24"><path d="M5 17h14M5 17a2 2 0 1 0 4 0m6 0a2 2 0 1 0 4 0M3 17v-4l2-5h14l2 5v4M5 13h14" /></svg>
              </span>
              <span class="grow"><strong>{{ c.driver }}</strong><br /><span class="muted small-text">{{ c.seats === 1 ? i18n.t('match.seatsOne') : i18n.t('match.seatsN', { n: c.seats }) }}</span></span>
              <button class="icon-btn round" type="button" [disabled]="c.seats <= 0" (click)="store.setCarSeats(m.id, c.id, c.seats - 1)"
                [attr.aria-label]="i18n.t('match.decreaseSeats', { name: c.driver })">−</button>
              <output class="seat-count">{{ c.seats }}</output>
              <button class="icon-btn round" type="button" [disabled]="c.seats >= 8" (click)="store.setCarSeats(m.id, c.id, c.seats + 1)"
                [attr.aria-label]="i18n.t('match.increaseSeats', { name: c.driver })">+</button>
              <button class="icon-btn" type="button" (click)="store.removeCar(m.id, c.id)" [attr.aria-label]="i18n.t('match.remove', { name: c.driver })">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
              </button>
            </li>
          }
        </ul>
        <form class="inline-add" (submit)="addCar($event, driver, seats)">
          <input #driver id="car-driver" class="grow" maxlength="40" [placeholder]="i18n.t('match.driver')" [attr.aria-label]="i18n.t('match.driver')" />
          <input #seats id="car-seats" class="num-input" type="number" inputmode="numeric" min="0" max="8" value="3"
            [attr.aria-label]="i18n.t('match.seats')" />
          <button class="primary small" type="submit">{{ i18n.t('match.add') }}</button>
        </form>
      </section>
    }

    <!-- Game day -->
    <section class="card gameday" id="gameday">
      <h2>{{ i18n.t('match.gameDay') }}</h2>
      @if (isLiveHere()) {
        <button class="primary big block" type="button" (click)="store.showLiveGame()">{{ i18n.t('matches.openLive') }}</button>
      } @else if (summaryGame(); as g) {
        <button class="primary block" type="button" (click)="openSummary(g.id)">{{ i18n.t('match.viewSummary') }}</button>
      } @else if (otherGameRunning()) {
        <p class="warn">{{ i18n.t('match.otherGame') }}</p>
      } @else if (matchPlayers().length) {
        <p class="muted small-text">{{ i18n.t('match.startHint') }}</p>
        <ul class="checklist compact">
          @for (p of matchPlayers(); track p.id) {
            <li>
              <label [class.checked]="present().includes(p.id)">
                <input type="checkbox" [checked]="present().includes(p.id)" (change)="togglePresent(p.id)" />
                <span class="jersey">{{ p.number || '–' }}</span>
                <span class="name">{{ p.name }}</span>
              </label>
            </li>
          }
        </ul>
        <div class="steppers">
          @for (s of steppers; track s.key) {
            <div class="stepper">
              <span class="stepper-label">{{ i18n.t(s.label) }}</span>
              <div class="stepper-row">
                <button type="button" class="icon-btn round" (click)="bump(s, -1)" [disabled]="settings()[s.key] <= s.min"
                  [attr.aria-label]="i18n.t('setup.decrease', { label: i18n.t(s.label) })">−</button>
                <output>
                  @if (s.key === 'subEveryMinutes' && settings()[s.key] === 0) {
                    {{ i18n.t('setup.subOff') }}
                  } @else if (s.unit) {
                    {{ i18n.t('setup.minutes', { n: settings()[s.key] }) }}
                  } @else {
                    {{ settings()[s.key] }}
                  }
                </output>
                <button type="button" class="icon-btn round" (click)="bump(s, 1)" [disabled]="settings()[s.key] >= s.max"
                  [attr.aria-label]="i18n.t('setup.increase', { label: i18n.t(s.label) })">+</button>
              </div>
            </div>
          }
        </div>
        @if (!tooFew()) {
          <app-rotation-plan id="rotation-plan" [match]="m" [playerIds]="presentIds()" [settings]="settings()" />
        }
        @if (tooFew()) {
          <p class="warn">{{ i18n.t('setup.tooFew', { n: settings().onCourt }) }}</p>
        }
        <button class="primary big block" type="button" [disabled]="tooFew()" (click)="start()">
          {{ i18n.t('match.startTracking') }}
        </button>
      } @else {
        <p class="muted">{{ i18n.t('issue.noPlayers') }}</p>
      }
    </section>

    <button class="danger block delete-match" type="button" (click)="remove()">{{ i18n.t('match.delete') }}</button>
  `,
})
export class MatchDetailComponent {
  readonly store = inject(CourtStore);
  readonly i18n = inject(I18nService);
  private readonly dialog = inject(DialogService);

  readonly match = input.required<Match>();

  /** Called-up members who play — the ones who can get playing time. */
  readonly matchPlayers = computed(() => {
    const ids = new Set(this.match().playerIds);
    return this.store.players().filter(p => ids.has(p.id));
  });

  /** Everyone going (players and coaches, each once), with whether they make their own way. */
  readonly travellers = computed(() => {
    const m = this.match();
    const byId = new Map(this.store.roster().map(p => [p.id, p]));
    return travellerIds(m).flatMap(id => {
      const p = byId.get(id);
      return p ? [{ p, isCoach: m.coachIds.includes(id), ownWay: m.noRideIds.includes(id) }] : [];
    });
  });

  /** Who actually showed up — starts as everyone called up, re-syncs if the call-up changes. */
  /** Stable key of the called-up players, so edits elsewhere on the match (plan, cars…) don't reset who's here. */
  private readonly matchPlayerKey = computed(() => this.matchPlayers().map(p => p.id).join('|'));
  readonly present = linkedSignal(() => (this.matchPlayerKey() ? this.matchPlayerKey().split('|') : []));
  readonly settings = signal<GameSettings>({ ...this.store.settings() });
  readonly tooFew = computed(() => this.present().length < this.settings().onCourt);
  /** Players here today, in roster order. */
  readonly presentIds = computed(() => this.matchPlayers().map(p => p.id).filter(id => this.present().includes(id)));

  readonly cars = computed(() => carCheck(this.match()));

  /** One dot per seat or rider: seated riders, riders without a seat, empty seats. */
  readonly seatDots = computed(() => {
    const { seats, riders } = this.cars();
    const dots: ('seated' | 'unseated' | 'spare')[] = [];
    for (let i = 0; i < Math.max(seats, riders); i++) {
      dots.push(i < riders ? (i < seats ? 'seated' : 'unseated') : 'spare');
    }
    return dots;
  });

  readonly carText = computed(() => {
    const { seats, riders, spare } = this.cars();
    if (riders === 0 && this.travellers().length > 0) return this.i18n.t('match.carAllOwn');
    if (!this.match().cars.length) return this.i18n.t('match.carNone', { riders });
    if (spare < 0) return this.i18n.t('match.carShort', { seats, riders, short: -spare });
    if (spare === 0) return this.i18n.t('match.carOk', { seats, riders });
    return this.i18n.t('match.carSpare', { seats, riders, spare });
  });

  readonly summaryGame = computed(() => {
    const id = this.match().gameId;
    return id ? this.store.history().find(g => g.id === id) ?? null : null;
  });

  readonly isLiveHere = computed(() => this.store.liveGame()?.matchId === this.match().id);

  /** The plan can still be made or edited: not played, not being played, no other game running. */
  readonly canPlan = computed(() => !this.isLiveHere() && !this.summaryGame() && !this.otherGameRunning() && this.matchPlayers().length > 0);

  /** Jump to the rotation plan (or to game day, where it explains what's missing). */
  goToPlan(): void {
    const target = document.getElementById('rotation-plan') ?? document.getElementById('gameday');
    target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  readonly otherGameRunning = computed(() => {
    const g = this.store.game();
    return !!g && g.status !== 'finished' && g.matchId !== this.match().id;
  });

  readonly steppers: Stepper[] = [
    { key: 'periods', label: 'setup.periods', min: 1, max: 8, unit: false },
    { key: 'periodMinutes', label: 'setup.periodMinutes', min: 1, max: 30, unit: true },
    { key: 'onCourt', label: 'setup.onCourt', min: 1, max: 5, unit: false },
    { key: 'subEveryMinutes', label: 'setup.subEvery', min: 0, max: 20, unit: true },
  ];

  patch(p: Partial<Omit<Match, 'id'>>): void {
    this.store.updateMatch(this.match().id, p);
  }

  addCar(e: Event, driver: HTMLInputElement, seats: HTMLInputElement): void {
    e.preventDefault();
    if (!driver.value.trim()) {
      driver.focus();
      return;
    }
    const n = Math.min(8, Math.max(0, Number(seats.value) || 0));
    this.store.addCar(this.match().id, driver.value, n);
    driver.value = '';
    seats.value = '3';
    driver.focus();
  }

  togglePresent(id: string): void {
    this.present.update(p => (p.includes(id) ? p.filter(x => x !== id) : [...p, id]));
  }

  bump(s: Stepper, dir: 1 | -1): void {
    this.settings.update(cur => ({ ...cur, [s.key]: Math.min(s.max, Math.max(s.min, cur[s.key] + dir)) }));
  }

  start(): void {
    if (this.tooFew()) return;
    const ids = this.matchPlayers().map(p => p.id).filter(id => this.present().includes(id));
    this.store.startMatchGame(this.match().id, ids, this.settings());
  }

  openSummary(gameId: string): void {
    this.store.viewingId.set(gameId);
    this.store.tab.set('history');
  }

  async remove(): Promise<void> {
    const ok = await this.dialog.confirm(this.i18n.t('match.deleteConfirm'), this.i18n.t('match.delete'),
      this.i18n.t('dialog.cancel'), true);
    if (ok) this.store.deleteMatch(this.match().id);
  }
}
