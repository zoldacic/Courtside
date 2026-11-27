import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { CourtStore } from '../core/court.store';
import { I18nService } from '../core/i18n/i18n.service';
import * as E from '../core/game-engine';
import { SummaryComponent } from './summary.component';
import { DialogService } from '../core/dialog.service';

@Component({
  selector: 'app-history',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SummaryComponent],
  template: `
    @if (viewing(); as v) {
      <app-summary [game]="v" mode="history" />
    } @else {
      <section class="panel">
        <h1>{{ i18n.t('history.title') }}</h1>
        @if (!store.history().length) {
          <p class="muted">{{ i18n.t('history.empty') }}</p>
        } @else {
          <div class="table-wrap">
            <table class="season">
              <thead>
                <tr>
                  <th scope="col">{{ i18n.t('summary.player') }}</th>
                  <th scope="col" class="num">{{ i18n.t('history.games') }}</th>
                  <th scope="col" class="num">{{ i18n.t('history.avg') }}</th>
                  <th scope="col" class="num">{{ i18n.t('history.total') }}</th>
                  <th scope="col" class="num">{{ i18n.t('history.starts') }}</th>
                </tr>
              </thead>
              <tbody>
                @for (r of season(); track r.id) {
                  <tr>
                    <th scope="row"><span class="jersey sm">{{ r.number || '–' }}</span> {{ r.name }}</th>
                    <td class="num">{{ r.games }}</td>
                    <td class="num strong">{{ fmt(r.avg) }}</td>
                    <td class="num">{{ fmt(r.playedMs) }}</td>
                    <td class="num">{{ r.starts }}</td>
                  </tr>
                }
              </tbody>
            </table>
          </div>

          <h2>{{ i18n.t('history.gameList') }}</h2>
          <ul class="game-list">
            @for (g of store.history(); track g.id) {
              <li>
                <button type="button" (click)="store.viewingId.set(g.id)">
                  <span class="grow">{{ i18n.t('history.gameItem', { date: i18n.date(g.createdAt), vs: g.opponent ? ' · ' + i18n.t('live.vs', { opponent: g.opponent }) : '' }) }}</span>
                  <span class="muted">{{ g.players.length }}</span>
                  <span aria-hidden="true">›</span>
                </button>
              </li>
            }
          </ul>
        }

        <details class="backup">
          <summary>{{ i18n.t('history.exportImport') }}</summary>
          <div class="actions">
            <button class="ghost block" type="button" (click)="exportData()">{{ i18n.t('history.export') }}</button>
            <label class="ghost block file-btn">
              {{ i18n.t('history.import') }}
              <input type="file" accept="application/json,.json" (change)="importData($event)" />
            </label>
          </div>
        </details>
      </section>
    }
  `,
})
export class HistoryComponent {
  readonly store = inject(CourtStore);
  readonly i18n = inject(I18nService);
  readonly fmt = E.formatClock;
  private readonly dialog = inject(DialogService);

  readonly viewing = computed(() => {
    const id = this.store.viewingId();
    return id ? this.store.history().find(g => g.id === id) ?? null : null;
  });

  /** Season rows for every player seen in a game; current roster names win over old snapshots. */
  readonly season = computed(() => {
    const names = new Map<string, { name: string; number: string }>();
    for (const g of [...this.store.history()].reverse()) for (const p of g.players) names.set(p.id, p);
    for (const p of this.store.roster()) names.set(p.id, p);
    return [...this.store.season().values()]
      .map(s => ({ ...s, id: s.playerId, ...names.get(s.playerId)!, avg: s.games ? s.playedMs / s.games : 0 }))
      .sort((a, b) => b.avg - a.avg);
  });

  exportData(): void {
    const blob = new Blob([this.store.exportBackup()], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `courtside-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  async importData(e: Event): Promise<void> {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    const text = await file.text();
    const ok = await this.dialog.confirm(this.i18n.t('history.importConfirm'), this.i18n.t('history.import'), this.i18n.t('dialog.cancel'), true);
    if (!ok) return;
    if (!this.store.importBackup(text)) await this.dialog.alert(this.i18n.t('history.importFailed'), this.i18n.t('dialog.ok'));
  }
}
