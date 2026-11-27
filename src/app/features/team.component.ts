import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { CourtStore } from '../core/court.store';
import { I18nService } from '../core/i18n/i18n.service';
import { Player } from '../core/models';
import { DialogService } from '../core/dialog.service';

@Component({
  selector: 'app-team',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="panel">
      <div class="section-head">
        <h1>{{ i18n.t('team.title') }}</h1>
        @if (store.roster().length) {
          <span class="muted">{{ i18n.t('team.count', { count: store.roster().length }) }}</span>
        }
      </div>

      @if (!store.roster().length) {
        <p class="muted">{{ i18n.t('team.empty') }}</p>
      }

      <ul class="roster">
        @for (p of store.roster(); track p.id) {
          <li>
            @if (editingId() === p.id) {
              <form class="player-form" (submit)="saveEdit($event, p, num.value, name.value)">
                <input #num class="num-input" [value]="p.number" inputmode="numeric" maxlength="3"
                  [attr.aria-label]="i18n.t('team.number')" />
                <input #name class="grow" [value]="p.name" maxlength="30" [attr.aria-label]="i18n.t('team.name')" />
                <button class="primary small" type="submit">{{ i18n.t('team.save') }}</button>
                <button class="ghost small" type="button" (click)="editingId.set(null)">{{ i18n.t('team.cancel') }}</button>
              </form>
            } @else {
              <span class="jersey">{{ p.number || '–' }}</span>
              <span class="grow name">{{ p.name }}</span>
              <button class="icon-btn" type="button" (click)="editingId.set(p.id)" [attr.aria-label]="i18n.t('team.edit', { name: p.name })">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" /></svg>
              </button>
              <button class="icon-btn" type="button" (click)="remove(p)" [attr.aria-label]="i18n.t('team.remove', { name: p.name })">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18M8 6V4h8v2m-9 0 1 14h8l1-14" /></svg>
              </button>
            }
          </li>
        }
      </ul>

      <form class="player-form add" (submit)="add($event, num.value, name.value); num.value = ''; name.value = ''; name.focus()">
        <input #num class="num-input" inputmode="numeric" maxlength="3" [placeholder]="i18n.t('team.number')"
          [attr.aria-label]="i18n.t('team.number')" />
        <input #name class="grow" maxlength="30" [placeholder]="i18n.t('team.name')" [attr.aria-label]="i18n.t('team.name')"
          enterkeyhint="done" />
        <button class="primary" type="submit">{{ i18n.t('team.add') }}</button>
      </form>
    </section>
  `,
})
export class TeamComponent {
  readonly store = inject(CourtStore);
  readonly i18n = inject(I18nService);
  readonly editingId = signal<string | null>(null);
  private readonly dialog = inject(DialogService);

  add(e: Event, number: string, name: string): void {
    e.preventDefault();
    this.store.addPlayer(name, number);
  }

  saveEdit(e: Event, p: Player, number: string, name: string): void {
    e.preventDefault();
    this.store.updatePlayer(p.id, name, number);
    this.editingId.set(null);
  }

  async remove(p: Player): Promise<void> {
    const ok = await this.dialog.confirm(this.i18n.t('team.removeConfirm', { name: p.name }),
      this.i18n.t('team.removeBtn'), this.i18n.t('dialog.cancel'), true);
    if (ok) this.store.removePlayer(p.id);
  }
}
