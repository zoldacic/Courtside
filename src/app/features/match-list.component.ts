import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { CourtStore } from '../core/court.store';
import { I18nService } from '../core/i18n/i18n.service';
import { TranslationKey } from '../core/i18n/en';
import { isoDate, matchIssues, splitMatches } from '../core/match-util';
import { Match } from '../core/models';

@Component({
  selector: 'app-match-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="panel">
      <div class="section-head">
        <h1>{{ i18n.t('matches.title') }}</h1>
        <button class="primary small" type="button" (click)="store.createMatch()">+ {{ i18n.t('matches.new') }}</button>
      </div>

      @if (store.liveGame(); as g) {
        <button class="live-banner" type="button" [class.due]="store.subDue()" (click)="store.showLiveGame()">
          <span class="live-dot" aria-hidden="true"></span>
          <span class="grow">
            <strong>{{ store.subDue() ? i18n.t('live.subDue') : (g.opponent ? i18n.t('matches.liveVs', { opponent: g.opponent }) : i18n.t('matches.liveNow')) }}</strong>
            <span class="small-text">{{ i18n.t('live.periodOf', { n: g.period + 1, total: g.settings.periods }) }}</span>
          </span>
          <span class="live-open">{{ i18n.t('matches.openLive') }} ›</span>
        </button>
      }

      @if (!store.matches().length) {
        <div class="empty-card">
          <p>{{ i18n.t('matches.empty') }}</p>
          <button class="primary" type="button" (click)="store.createMatch()">+ {{ i18n.t('matches.new') }}</button>
        </div>
      }

      @if (groups().upcoming.length) {
        <h2>{{ i18n.t('matches.upcoming') }}</h2>
        <ul class="match-list">
          @for (m of groups().upcoming; track m.id) {
            <li>
              <ng-container *ngTemplateOutlet="row; context: { $implicit: m }" />
            </li>
          }
        </ul>
      }

      @if (groups().past.length) {
        <h2>{{ i18n.t('matches.past') }}</h2>
        <ul class="match-list past">
          @for (m of groups().past; track m.id) {
            <li>
              <ng-container *ngTemplateOutlet="row; context: { $implicit: m }" />
            </li>
          }
        </ul>
      }
    </section>

    <ng-template #row let-m>
      <button class="match-card" type="button" (click)="store.openMatchId.set(m.id)">
        <span class="mc-date">
          <span class="mc-day">{{ i18n.matchDate(m.date) }}</span>
          @if (m.time) {
            <span class="mc-time">{{ m.time }}</span>
          }
        </span>
        <span class="mc-body">
          <span class="mc-title">
            <span class="ha" [class.away]="!m.home">{{ i18n.t(m.home ? 'matches.home' : 'matches.away') }}</span>
            <span class="mc-opp">{{ m.opponent || i18n.t('matches.noOpponent') }}</span>
          </span>
          <span class="mc-meta">
            @if (m.location) {
              <span>{{ m.location }}</span>
            }
            <span>{{ i18n.t('matches.players', { count: m.playerIds.length }) }}</span>
            @if (store.liveGame()?.matchId === m.id) {
              <span class="live-text">● {{ i18n.t('matches.inProgress') }}</span>
            } @else if (m.gameId) {
              <span class="ok-text">✓ {{ i18n.t('matches.played') }}</span>
            }
          </span>
          @if (!isPast(m)) {
            @let issues = issuesOf(m);
            @if (issues.length) {
              <span class="issues">
                @for (key of issues; track key) {
                  <span class="issue">{{ i18n.t(key) }}</span>
                }
              </span>
            }
          }
        </span>
        <span class="chev" aria-hidden="true">›</span>
      </button>
    </ng-template>
  `,
  imports: [NgTemplateOutlet],
})
export class MatchListComponent {
  readonly store = inject(CourtStore);
  readonly i18n = inject(I18nService);
  private readonly today = isoDate(new Date());

  readonly groups = computed(() => splitMatches(this.store.matches(), this.today));

  isPast(m: Match): boolean {
    return m.date < this.today;
  }

  issuesOf(m: Match): TranslationKey[] {
    return matchIssues(m).map(i => `issue.${i}` as TranslationKey);
  }
}
