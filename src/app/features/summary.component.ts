import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { CourtStore } from '../core/court.store';
import { I18nService } from '../core/i18n/i18n.service';
import * as E from '../core/game-engine';
import { Game } from '../core/models';
import { shortNames } from '../core/names';
import { DialogService } from '../core/dialog.service';

@Component({
  selector: 'app-summary',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let g = game();
    <section class="panel">
      <div class="section-head">
        <h1>{{ i18n.t('summary.title') }}</h1>
        <span class="muted">{{ i18n.date(g.createdAt) }}</span>
      </div>
      @if (g.opponent) {
        <p class="muted">{{ i18n.t('live.vs', { opponent: g.opponent }) }}</p>
      }
      <p class="muted small-text">
        {{ i18n.t('summary.average', { time: fmt(average()) }) }} · {{ i18n.t('summary.subs', { count: g.subs.length }) }}
      </p>

      <ul class="summary-list">
        @for (r of rows(); track r.id) {
          <li>
            <span class="jersey">{{ r.number || '–' }}</span>
            <span class="grow">
              <span class="name">{{ r.name }}</span>
              @if (r.started) {
                <span class="badge" [attr.title]="i18n.t('summary.started')">{{ i18n.t('summary.started') }}</span>
              }
              <span class="bar"><i [style.width.%]="r.bar"></i></span>
            </span>
            <span class="mins">{{ r.playedMs > 0 ? fmt(r.playedMs) : '–' }}</span>
          </li>
        }
      </ul>

      <h2>{{ i18n.t('summary.byPeriod') }}</h2>
      @if (perPeriod()) {
        <div class="period-scroll">
          <table class="period-table">
            <thead>
              <tr>
                <th scope="col" class="pt-name">{{ i18n.t('summary.player') }}</th>
                @for (n of periodNumbers(); track n) {
                  <th scope="col">{{ i18n.t('plan.period', { n }) }}</th>
                }
                <th scope="col" class="pt-total">{{ i18n.t('history.total') }}</th>
              </tr>
            </thead>
            <tbody>
              @for (r of rows(); track r.id) {
                <tr>
                  <th scope="row" class="pt-name"><span class="jersey sm">{{ r.number || '–' }}</span>{{ short(r.id) }}</th>
                  @for (ms of r.periods ?? []; track $index) {
                    <td [class.zero]="ms < 1000">{{ ms < 1000 ? '–' : fmt(ms) }}</td>
                  }
                  <td class="pt-total">{{ r.playedMs > 0 ? fmt(r.playedMs) : '–' }}</td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      } @else {
        <p class="muted small-text">{{ i18n.t('summary.noPeriods') }}</p>
      }

      <div class="actions">
        <button class="primary block" type="button" (click)="share()">{{ i18n.t('summary.share') }}</button>
        @if (copied()) {
          <p class="muted small-text" role="status">{{ i18n.t('summary.copied') }}</p>
        }
        @if (mode() === 'justFinished') {
          <button class="ghost block" type="button" (click)="store.closeFinishedGame()">{{ i18n.t('summary.toMatches') }}</button>
        } @else {
          <button class="ghost block" type="button" (click)="store.viewingId.set(null)">{{ i18n.t('summary.back') }}</button>
          <button class="danger block" type="button" (click)="remove()">{{ i18n.t('summary.delete') }}</button>
        }
      </div>
    </section>
  `,
})
export class SummaryComponent {
  readonly store = inject(CourtStore);
  readonly i18n = inject(I18nService);
  readonly game = input.required<Game>();
  readonly mode = input<'justFinished' | 'history'>('history');
  readonly copied = signal(false);
  private readonly dialog = inject(DialogService);
  readonly fmt = E.formatClock;

  readonly rows = computed(() => {
    const g = this.game();
    const max = Math.max(1, ...g.players.map(p => g.clocks[p.id]?.playedMs ?? 0));
    return g.players
      .map(p => {
        const playedMs = g.clocks[p.id]?.playedMs ?? 0;
        const periods = E.minutesByPeriod(g, p.id)?.slice(0, Math.max(1, Math.min(g.settings.periods, g.period + 1))) ?? null;
        return { ...p, playedMs, started: g.starters.includes(p.id), bar: (playedMs / max) * 100, periods };
      })
      .sort((a, b) => b.playedMs - a.playedMs || a.name.localeCompare(b.name));
  });

  /** Minutes per period are only shown for games that recorded them. */
  readonly perPeriod = computed(() => E.hasPeriodMinutes(this.game()));
  /** Periods actually played (a game ended early doesn't show the ones never reached). */
  private readonly playedPeriods = computed(() => {
    const g = this.game();
    return Math.max(1, Math.min(g.settings.periods, g.period + 1));
  });
  readonly periodNumbers = computed(() => Array.from({ length: this.playedPeriods() }, (_, i) => i + 1));
  private readonly names = computed(() => shortNames(this.game().players));

  short(id: string): string {
    return this.names().get(id) ?? '?';
  }

  readonly average = computed(() => {
    const r = this.rows();
    return r.length ? r.reduce((s, x) => s + x.playedMs, 0) / r.length : 0;
  });

  shareText(): string {
    const g = this.game();
    const vs = g.opponent ? this.i18n.t('summary.shareVs', { opponent: g.opponent }) : '';
    const lines = [this.i18n.t('summary.shareTitle', { vs, date: this.i18n.date(g.createdAt) }), ''];
    for (const r of this.rows()) {
      const who = r.number ? `#${r.number} ${r.name}` : r.name;
      const total = r.playedMs > 0 ? E.formatClock(r.playedMs) : this.i18n.t('summary.didNotPlay');
      const per = this.perPeriod() && r.playedMs > 0 && r.periods
        ? ` (${r.periods.map((ms, i) => `${this.i18n.t('plan.period', { n: i + 1 })} ${ms < 1000 ? '–' : E.formatClock(ms)}`).join(' · ')})`
        : '';
      lines.push(`${who}: ${total}${per}`);
    }
    return lines.join('\n');
  }

  async share(): Promise<void> {
    const text = this.shareText();
    try {
      if (navigator.share) {
        await navigator.share({ text });
        return;
      }
    } catch (e) {
      if ((e as DOMException)?.name === 'AbortError') return;
    }
    try {
      await navigator.clipboard.writeText(text);
      this.copied.set(true);
      setTimeout(() => this.copied.set(false), 2500);
    } catch {
      /* no share or clipboard available */
    }
  }

  async remove(): Promise<void> {
    const ok = await this.dialog.confirm(this.i18n.t('summary.deleteConfirm'), this.i18n.t('summary.delete'), this.i18n.t('dialog.cancel'), true);
    if (ok) this.store.deleteGame(this.game().id);
  }
}
