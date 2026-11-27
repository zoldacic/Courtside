import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, afterNextRender, computed, effect, inject } from '@angular/core';
import { CourtStore, Tab } from './core/court.store';
import { I18nService } from './core/i18n/i18n.service';
import { TranslationKey } from './core/i18n/en';
import { TeamComponent } from './features/team.component';
import { MatchListComponent } from './features/match-list.component';
import { MatchDetailComponent } from './features/match-detail.component';
import { LiveComponent } from './features/live.component';
import { SummaryComponent } from './features/summary.component';
import { HistoryComponent } from './features/history.component';
import { DialogService } from './core/dialog.service';
import { AppUpdateService } from './core/app-update.service';

@Component({
  selector: 'app-root',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TeamComponent, MatchListComponent, MatchDetailComponent, LiveComponent, SummaryComponent, HistoryComponent],
  template: `
    <header class="topbar">
      <div class="brand">
        <img src="favicon.svg" alt="" width="34" height="34" />
        <span class="brand-text">
          <span class="brand-club">Skellefteå</span>
          <span class="brand-name">{{ i18n.t('app.short') }}</span>
        </span>
      </div>
      <button class="ghost small" type="button" (click)="i18n.setLang(i18n.lang() === 'en' ? 'sv' : 'en')">
        {{ i18n.t('lang.switch') }}
      </button>
    </header>

    @if (update.ready()) {
      <div class="update-bar" role="status">
        <span class="grow">{{ i18n.t('update.ready') }}</span>
        <button class="small update-btn" type="button" (click)="update.apply()">{{ i18n.t('update.apply') }}</button>
      </div>
    }

    <main class="content">
      @switch (store.tab()) {
        @case ('matches') {
          @let g = store.game();
          @if (g && g.status === 'finished') {
            <app-summary [game]="g" mode="justFinished" />
          } @else if (g && !store.browsingMatches()) {
            <app-live />
          } @else if (store.openMatch(); as m) {
            <app-match-detail [match]="m" />
          } @else {
            <app-match-list />
          }
        }
        @case ('team') {
          <app-team />
        }
        @case ('history') {
          <app-history />
        }
      }
    </main>

    @if (dialog.current(); as d) {
      <div class="scrim" (click)="dialog.close(false)"></div>
      <div class="dialog" role="alertdialog" aria-modal="true" aria-labelledby="dlg-msg">
        <p id="dlg-msg">{{ d.message }}</p>
        <div class="dialog-actions">
          @if (d.cancelLabel) {
            <button class="ghost" type="button" (click)="dialog.close(false)">{{ d.cancelLabel }}</button>
          }
          <button type="button" [class.primary]="!d.danger" [class.danger-solid]="d.danger" (click)="dialog.close(true)" autofocus>{{ d.confirmLabel }}</button>
        </div>
      </div>
    }

    <nav class="tabbar" [attr.aria-label]="i18n.t('app.name')">
      @for (t of tabs; track t.id) {
        <button type="button" [class.active]="store.tab() === t.id" [attr.aria-current]="store.tab() === t.id ? 'page' : null"
          (click)="selectTab(t.id)">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path [attr.d]="t.icon" /></svg>
          <span>{{ i18n.t(t.label) }}</span>
          @if (t.id === 'matches' && store.subDue() && store.tab() !== 'matches') {
            <span class="dot" aria-hidden="true"></span>
          }
        </button>
      }
    </nav>
  `,
})
export class App {
  readonly store = inject(CourtStore);
  readonly i18n = inject(I18nService);
  readonly dialog = inject(DialogService);
  readonly update = inject(AppUpdateService);

  /** Which screen is showing; jump to the top whenever it changes. */
  private readonly screen = computed(() => {
    const g = this.store.game();
    const gameScreen = g?.status === 'finished' ? 'summary'
      : g && !this.store.browsingMatches() ? 'live'
      : `match-${this.store.openMatchId() ?? 'list'}`;
    return `${this.store.tab()}:${gameScreen}:${this.store.viewingId() ?? ''}`;
  });

  constructor() {
    this.i18n.setLang(this.i18n.lang());
    this.update.init(() => {
      const g = this.store.game();
      return !g || g.status === 'ready' || g.status === 'finished';
    });
    effect(() => {
      this.screen();
      window.scrollTo({ top: 0 });
    });

    // Sticky bars sit right under the header, whose height follows the phone's text size and zoom.
    const host = inject(ElementRef<HTMLElement>);
    const destroyRef = inject(DestroyRef);
    afterNextRender(() => {
      const header = host.nativeElement.querySelector('.topbar');
      if (!header || typeof ResizeObserver === 'undefined') return;
      const sync = () => document.documentElement.style.setProperty('--topbar-full', `${header.getBoundingClientRect().height}px`);
      const headerObserver = new ResizeObserver(sync);
      headerObserver.observe(header);
      sync();
      destroyRef.onDestroy(() => headerObserver.disconnect());
    });
  }

  readonly tabs: { id: Tab; label: TranslationKey; icon: string }[] = [
    { id: 'matches', label: 'tab.matches', icon: 'M4 5h16v16H4ZM4 10h16M8 3v4m8-4v4' },
    { id: 'team', label: 'tab.team', icon: 'M16 20v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 10a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm13 10v-2a4 4 0 0 0-3-3.9M16 2.1a4 4 0 0 1 0 7.8' },
    { id: 'history', label: 'tab.history', icon: 'M4 20V10m6 10V4m6 16v-7m6 7H2' },
  ];

  /** Tapping the tab you're already on takes you to its start: the match list for Matches. */
  selectTab(id: Tab): void {
    if (id === 'matches' && this.store.tab() === 'matches') {
      const g = this.store.game();
      if (g && g.status === 'finished') return;
      if (this.store.openMatchId()) this.store.openMatchId.set(null);
      else if (g && !this.store.browsingMatches()) this.store.showMatchList();
      else if (g) this.store.showLiveGame();
      return;
    }
    this.store.tab.set(id);
  }
}

