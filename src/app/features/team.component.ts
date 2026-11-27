import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { CourtStore } from '../core/court.store';
import { I18nService } from '../core/i18n/i18n.service';
import { TranslationKey } from '../core/i18n/en';
import { MemberRole, Player, roleOf } from '../core/models';
import { DialogService } from '../core/dialog.service';

const ROLES: { id: MemberRole; label: TranslationKey }[] = [
  { id: 'player', label: 'team.role.player' },
  { id: 'coach', label: 'team.role.coach' },
  { id: 'both', label: 'team.role.both' },
];

@Component({
  selector: 'app-team',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="panel">
      <div class="section-head">
        <h1>{{ i18n.t('team.title') }}</h1>
        @if (store.roster().length) {
          <span class="muted">{{ i18n.t('team.count', { players: store.players().length, coaches: store.coaches().length }) }}</span>
        }
      </div>

      @if (!store.roster().length) {
        <p class="muted">{{ i18n.t('team.empty') }}</p>
      }

      <ul class="roster">
        @for (p of store.roster(); track p.id) {
          <li [class.editing]="editingId() === p.id">
            @if (editingId() === p.id) {
              <form class="member-form" (submit)="saveEdit($event, p, num.value, name.value)">
                <div class="member-row">
                  <input #num class="num-input" [value]="p.number" inputmode="numeric" maxlength="3"
                    [attr.aria-label]="i18n.t('team.number')" />
                  <input #name class="grow" [value]="p.name" maxlength="30" [attr.aria-label]="i18n.t('team.name')" />
                </div>
                <div class="segmented three" role="group" [attr.aria-label]="i18n.t('team.role')">
                  @for (r of roles; track r.id) {
                    <button type="button" [class.on]="editRole() === r.id" [attr.aria-pressed]="editRole() === r.id"
                      (click)="editRole.set(r.id)">{{ i18n.t(r.label) }}</button>
                  }
                </div>
                <div class="member-row end">
                  <button class="ghost small" type="button" (click)="editingId.set(null)">{{ i18n.t('team.cancel') }}</button>
                  <button class="primary small" type="submit">{{ i18n.t('team.save') }}</button>
                </div>
              </form>
            } @else {
              <span class="jersey" [class.coach-jersey]="!p.plays">{{ p.plays ? (p.number || '–') : 'T' }}</span>
              <span class="grow name">{{ p.name }}
                @if (p.coach) {
                  <span class="badge">{{ i18n.t('match.coachTag') }}</span>
                }
              </span>
              <button class="icon-btn" type="button" (click)="startEdit(p)" [attr.aria-label]="i18n.t('team.edit', { name: p.name })">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" /></svg>
              </button>
              <button class="icon-btn" type="button" (click)="remove(p)" [attr.aria-label]="i18n.t('team.remove', { name: p.name })">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18M8 6V4h8v2m-9 0 1 14h8l1-14" /></svg>
              </button>
            }
          </li>
        }
      </ul>

      <form class="member-form add" (submit)="add($event, num, name)">
        <div class="member-row">
          <input #num id="new-number" class="num-input" inputmode="numeric" maxlength="3" [placeholder]="i18n.t('team.number')"
            [attr.aria-label]="i18n.t('team.number')" />
          <input #name id="new-name" class="grow" maxlength="30" [placeholder]="i18n.t('team.name')" [attr.aria-label]="i18n.t('team.name')"
            enterkeyhint="done" />
        </div>
        <div class="segmented three" role="group" [attr.aria-label]="i18n.t('team.role')">
          @for (r of roles; track r.id) {
            <button type="button" [class.on]="newRole() === r.id" [attr.aria-pressed]="newRole() === r.id"
              (click)="newRole.set(r.id)">{{ i18n.t(r.label) }}</button>
          }
        </div>
        <button class="primary block" type="submit">{{ i18n.t('team.add') }}</button>
      </form>
    </section>
  `,
})
export class TeamComponent {
  readonly store = inject(CourtStore);
  readonly i18n = inject(I18nService);
  private readonly dialog = inject(DialogService);

  readonly roles = ROLES;
  readonly editingId = signal<string | null>(null);
  readonly editRole = signal<MemberRole>('player');
  /** Remembered between adds, so entering several coaches in a row is quick. */
  readonly newRole = signal<MemberRole>('player');

  add(e: Event, num: HTMLInputElement, name: HTMLInputElement): void {
    e.preventDefault();
    if (!name.value.trim()) {
      name.focus();
      return;
    }
    this.store.addPlayer(name.value, num.value, this.newRole());
    num.value = '';
    name.value = '';
    name.focus();
  }

  startEdit(p: Player): void {
    this.editRole.set(roleOf(p));
    this.editingId.set(p.id);
  }

  saveEdit(e: Event, p: Player, number: string, name: string): void {
    e.preventDefault();
    this.store.updatePlayer(p.id, name, number, this.editRole());
    this.editingId.set(null);
  }

  async remove(p: Player): Promise<void> {
    const ok = await this.dialog.confirm(this.i18n.t('team.removeConfirm', { name: p.name }),
      this.i18n.t('team.removeBtn'), this.i18n.t('dialog.cancel'), true);
    if (ok) this.store.removePlayer(p.id);
  }
}
