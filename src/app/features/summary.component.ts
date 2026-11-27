import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { CourtStore } from '../core/court.store';
import { I18nService } from '../core/i18n/i18n.service';
import * as E from '../core/game-engine';
import { Game } from '../core/models';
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
        return { ...p, playedMs, started: g.starters.includes(p.id), bar: (playedMs / max) * 100 };
      })
      .sort((a, b) => b.playedMs - a.playedMs || a.name.localeCompare(b.name));
  });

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
      lines.push(`${who}: ${r.playedMs > 0 ? E.formatClock(r.playedMs) : this.i18n.t('summary.didNotPlay')}`);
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
