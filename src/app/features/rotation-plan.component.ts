import { ChangeDetectionStrategy, Component, computed, inject, input, linkedSignal, signal } from '@angular/core';
import { CourtStore } from '../core/court.store';
import { I18nService } from '../core/i18n/i18n.service';
import { formatClock, MINUTE } from '../core/game-engine';
import { GameSettings, Match } from '../core/models';
import { loadJson, saveJson } from '../core/storage';
import { badShifts, defaultShiftsPerPeriod, planFits, plannedMinutes, shiftMinutes } from '../core/rotation';

/**
 * The pre-game rotation chart: players down the side, shifts across, a filled square where a
 * player is on court. Generated with even minutes, then adjustable by tapping squares.
 */
@Component({
  selector: 'app-rotation-plan',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let m = match();
    <section class="plan">
      <div class="duty-head">
        <h3>{{ i18n.t('plan.title') }}</h3>
      </div>
      <p class="muted small-text">{{ i18n.t('plan.hint') }}</p>

      <div class="stepper plan-stepper">
        <span class="stepper-label">{{ i18n.t('plan.shiftsPerPeriod') }}</span>
        <div class="stepper-row">
          <button type="button" class="icon-btn round" [disabled]="spp() <= 1" (click)="setSpp(spp() - 1)"
            [attr.aria-label]="i18n.t('setup.decrease', { label: i18n.t('plan.shiftsPerPeriod') })">−</button>
          <output>{{ spp() }}</output>
          <button type="button" class="icon-btn round" [disabled]="spp() >= 4" (click)="setSpp(spp() + 1)"
            [attr.aria-label]="i18n.t('setup.increase', { label: i18n.t('plan.shiftsPerPeriod') })">+</button>
        </div>
        <span class="muted small-text">{{ i18n.t('plan.shiftLen', { len: shiftLenText() }) }}</span>
      </div>

      @if (!m.plan) {
        <button class="ghost block" type="button" (click)="generate()">{{ i18n.t('plan.create') }}</button>
      } @else {
        @if (!fits()) {
          <div class="plan-warn" role="status">
            <span class="grow">{{ i18n.t('plan.stale') }}</span>
            <button class="primary small" type="button" (click)="generate()">{{ i18n.t('plan.redo') }}</button>
          </div>
        }
        @for (i of bad(); track i) {
          <p class="warn small-text">{{ i18n.t('plan.badShift', { n: i + 1, count: m.plan.shifts[i].length, need: settings().onCourt }) }}</p>
        }

        <!-- Minutes per player: the fairness check at a glance. -->
        <div class="plan-minutes" [attr.aria-label]="i18n.t('plan.minutesTitle')">
          @for (p of rows(); track p.id) {
            <span class="pm-chip"><span class="pm-name">{{ short(p.id) }}</span><strong>{{ minutesOf(p.id) }}</strong></span>
          }
        </div>

        <div class="segmented plan-view" role="group" [attr.aria-label]="i18n.t('plan.title')">
          <button type="button" [class.on]="view() === 'list'" [attr.aria-pressed]="view() === 'list'" (click)="setView('list')">{{ i18n.t('plan.viewList') }}</button>
          <button type="button" [class.on]="view() === 'table'" [attr.aria-pressed]="view() === 'table'" (click)="setView('table')">{{ i18n.t('plan.viewTable') }}</button>
        </div>

        @if (view() === 'list') {
          <ol class="shift-list">
            @for (s of m.plan.shifts; track $index; let i = $index) {
              <li class="shift" [class.pbreak]="i > 0 && i % m.plan.shiftsPerPeriod === 0">
                <div class="shift-head">
                  <strong>{{ shiftLabel(i) }}</strong>
                  <span class="shift-count" [class.bad]="s.length !== settings().onCourt">{{ s.length }}/{{ settings().onCourt }}</span>
                </div>
                @if (changes()[i]; as c) {
                  @if (c.inIds.length || c.outIds.length) {
                    <div class="shift-change">
                      <span class="io-label in">{{ i18n.t('live.planIn') }}</span><span class="io-names">{{ shortList(c.inIds) }}</span>
                      <span class="io-label out">{{ i18n.t('live.planOut') }}</span><span class="io-names">{{ shortList(c.outIds) }}</span>
                    </div>
                  } @else {
                    <div class="shift-change muted small-text">{{ i18n.t('live.noChange') }}</div>
                  }
                }
                <div class="shift-chips">
                  @for (p of rows(); track p.id) {
                    <button type="button" class="pchip" [class.on]="s.includes(p.id)" [attr.aria-pressed]="s.includes(p.id)"
                      [attr.aria-label]="i18n.t('plan.cell', { name: p.name, n: i + 1 })"
                      (click)="store.toggleMatchPlanCell(m.id, i, p.id)">
                      @if (p.number) {
                        <span class="pchip-no">{{ p.number }}</span>
                      }
                      {{ short(p.id) }}
                    </button>
                  }
                </div>
              </li>
            }
          </ol>
        } @else {
          <div class="plan-scroll">
            <table class="plan-grid">
              <thead>
                <tr>
                  <th scope="col" rowspan="2" class="pg-name">{{ i18n.t('plan.player') }}</th>
                  @for (p of periods(); track p) {
                    <th scope="colgroup" [attr.colspan]="m.plan.shiftsPerPeriod" class="pg-period">{{ i18n.t('plan.period', { n: p + 1 }) }}</th>
                  }
                  <th scope="col" rowspan="2" class="pg-min">{{ i18n.t('plan.min') }}</th>
                </tr>
                <tr>
                  @for (s of m.plan.shifts; track $index) {
                    <th scope="col" class="pg-time" [class.pstart]="$index % m.plan.shiftsPerPeriod === 0">{{ shiftStart($index) }}</th>
                  }
                </tr>
              </thead>
              <tbody>
                @for (p of rows(); track p.id) {
                  <tr>
                    <th scope="row" class="pg-name"><span class="jersey sm">{{ p.number || '–' }}</span>{{ p.name }}</th>
                    @for (s of m.plan.shifts; track $index) {
                      <td [class.pstart]="$index % m.plan.shiftsPerPeriod === 0">
                        <button type="button" class="pg-cell" [class.on]="s.includes(p.id)" [attr.aria-pressed]="s.includes(p.id)"
                          [attr.aria-label]="i18n.t('plan.cell', { name: p.name, n: $index + 1 })"
                          (click)="store.toggleMatchPlanCell(m.id, $index, p.id)"></button>
                      </td>
                    }
                    <td class="pg-min">{{ minutesOf(p.id) }}</td>
                  </tr>
                }
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row" class="pg-name">{{ i18n.t('plan.onCourt') }}</th>
                  @for (s of m.plan.shifts; track $index) {
                    <td class="pg-count" [class.bad]="s.length !== settings().onCourt" [class.pstart]="$index % m.plan.shiftsPerPeriod === 0">{{ s.length }}</td>
                  }
                  <td></td>
                </tr>
              </tfoot>
            </table>
          </div>
        }

        <p class="muted small-text">{{ i18n.t('plan.willFollow') }}</p>
        <div class="plan-actions">
          <button class="ghost small" type="button" (click)="generate()">{{ i18n.t('plan.redo') }}</button>
          <button class="ghost small" type="button" (click)="store.clearMatchPlan(m.id)">{{ i18n.t('plan.remove') }}</button>
        </div>
      }
    </section>
  `,
})
export class RotationPlanComponent {
  readonly store = inject(CourtStore);
  readonly i18n = inject(I18nService);

  readonly match = input.required<Match>();
  /** Players who are here, in roster order. */
  readonly playerIds = input.required<string[]>();
  readonly settings = input.required<GameSettings>();

  readonly spp = linkedSignal(() =>
    this.match().plan?.shiftsPerPeriod ?? defaultShiftsPerPeriod(this.settings().periodMinutes, this.settings().subEveryMinutes));

  private readonly shape = computed(() => ({ ...this.settings(), shiftsPerPeriod: this.spp() }));
  readonly fits = computed(() => planFits(this.match().plan, this.playerIds(), this.shape()));
  readonly bad = computed(() => (this.match().plan ? badShifts(this.match().plan!, this.settings().onCourt) : []));
  readonly periods = computed(() => Array.from({ length: Math.round((this.match().plan?.shifts.length ?? 0) / (this.match().plan?.shiftsPerPeriod || 1)) }, (_, i) => i));

  readonly rows = computed(() => {
    const ids = new Set([...this.playerIds(), ...(this.match().plan?.shifts.flat() ?? [])]);
    return this.store.roster().filter(p => ids.has(p.id));
  });

  private readonly minutes = computed(() =>
    this.match().plan ? plannedMinutes(this.match().plan!, this.settings().periodMinutes) : new Map<string, number>());

  readonly shiftLenText = computed(() => formatClock(shiftMinutes(this.shape()) * MINUTE));

  /** Shift-by-shift list suits a phone; the table is an overview for bigger screens. Remembered per phone. */
  readonly view = signal<'list' | 'table'>(loadJson<string>('cs.planView', 'list') === 'table' ? 'table' : 'list');

  setView(v: 'list' | 'table'): void {
    this.view.set(v);
    saveJson('cs.planView', v);
  }

  /** Who comes in / goes out at the start of each shift (null for the first shift). */
  readonly changes = computed(() => {
    const shifts = this.match().plan?.shifts ?? [];
    return shifts.map((s, i) => (i === 0 ? null : {
      inIds: s.filter(id => !shifts[i - 1].includes(id)),
      outIds: shifts[i - 1].filter(id => !s.includes(id)),
    }));
  });

  /** First names, with a last-name initial when two players share a first name. */
  private readonly shortNames = computed(() => {
    const rows = this.rows();
    const first = (n: string) => n.trim().split(/\s+/)[0] ?? n;
    const counts = new Map<string, number>();
    for (const p of rows) counts.set(first(p.name), (counts.get(first(p.name)) ?? 0) + 1);
    return new Map(rows.map(p => {
      const f = first(p.name);
      const rest = p.name.trim().split(/\s+/).slice(1).join(' ');
      return [p.id, (counts.get(f) ?? 0) > 1 && rest ? `${f} ${rest[0]}.` : f];
    }));
  });

  short(id: string): string {
    return this.shortNames().get(id) ?? '?';
  }

  shortList(ids: string[]): string {
    return ids.map(id => this.short(id)).join(', ');
  }

  /** "P1 · 0:00–4:00" */
  shiftLabel(i: number): string {
    const plan = this.match().plan!;
    const per = (this.settings().periodMinutes * MINUTE) / plan.shiftsPerPeriod;
    const k = i % plan.shiftsPerPeriod;
    return this.i18n.t('plan.shiftLabel', {
      period: this.i18n.t('plan.period', { n: Math.floor(i / plan.shiftsPerPeriod) + 1 }),
      from: formatClock(k * per),
      to: formatClock((k + 1) * per),
    });
  }

  minutesOf(id: string): string {
    const m = this.minutes().get(id) ?? 0;
    return Number.isInteger(m) ? String(m) : m.toFixed(1);
  }

  /** Time into the period when shift `i` starts, e.g. "0:00", "4:00". */
  shiftStart(i: number): string {
    const plan = this.match().plan!;
    const k = i % plan.shiftsPerPeriod;
    return formatClock((k * this.settings().periodMinutes * MINUTE) / plan.shiftsPerPeriod);
  }

  setSpp(n: number): void {
    this.spp.set(n);
    if (this.match().plan) this.generate();
  }

  generate(): void {
    this.store.generateMatchPlan(this.match().id, this.playerIds(), this.settings(), this.spp());
  }
}
