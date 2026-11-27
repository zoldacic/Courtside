import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { CourtStore, HelperList } from '../core/court.store';
import { I18nService } from '../core/i18n/i18n.service';
import { Helper } from '../core/models';

/** One home-game duty list (kiosk, or score table & clock). */
@Component({
  selector: 'app-helper-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="duty">
      <div class="duty-head">
        <h3>{{ title() }}</h3>
        <span class="count-pill" [class.zero]="!helpers().length">{{ helpers().length }}</span>
      </div>
      <p class="muted small-text">{{ hint() }}</p>
      @if (!helpers().length) {
        <p class="nobody">{{ i18n.t('match.nobody') }}</p>
      }
      <ul class="helpers">
        @for (h of helpers(); track h.id) {
          <li>
            <span class="grow"><strong>{{ h.name }}</strong>
              @if (h.note) {
                <span class="muted"> · {{ h.note }}</span>
              }
            </span>
            <button class="icon-btn" type="button" (click)="store.removeHelper(matchId(), list(), h.id)"
              [attr.aria-label]="i18n.t('match.remove', { name: h.name })">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
            </button>
          </li>
        }
      </ul>
      <form class="inline-add" (submit)="add($event, name, note)">
        <input #name class="grow" maxlength="40" [placeholder]="i18n.t('match.helperName')" [attr.aria-label]="i18n.t('match.helperName')" />
        <input #note class="note-input" maxlength="30" [placeholder]="i18n.t('match.helperNote')" [attr.aria-label]="i18n.t('match.helperNote')" />
        <button class="primary small" type="submit">{{ i18n.t('match.add') }}</button>
      </form>
    </section>
  `,
})
export class HelperListComponent {
  readonly store = inject(CourtStore);
  readonly i18n = inject(I18nService);
  readonly matchId = input.required<string>();
  readonly list = input.required<HelperList>();
  readonly title = input.required<string>();
  readonly hint = input.required<string>();
  readonly helpers = input.required<Helper[]>();

  add(e: Event, name: HTMLInputElement, note: HTMLInputElement): void {
    e.preventDefault();
    if (!name.value.trim()) {
      name.focus();
      return;
    }
    this.store.addHelper(this.matchId(), this.list(), name.value, note.value);
    name.value = '';
    note.value = '';
    name.focus();
  }
}
