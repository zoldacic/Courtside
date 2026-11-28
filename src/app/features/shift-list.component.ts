import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import { I18nService } from '../core/i18n/i18n.service';
import { formatClock, MINUTE } from '../core/game-engine';
import { Player } from '../core/models';
import { shortNames } from '../core/names';

/**
 * A rotation plan shown shift by shift — the phone-friendly view. Each shift lists who comes in
 * and goes out, and a chip per player (blue = on court, dashed = bench).
 *
 * One tap on a player moves them between court and bench in that shift. The head-count shows
 * x/5 (red when wrong), and a shift can only be locked once it is right.
 * Used on the match page before the game and on the game screen during it.
 */
@Component({
  selector: 'app-shift-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ol class="shift-list">
      @for (i of visible(); track i) {
        @let s = shifts()[i];
        <li class="shift" [class.pbreak]="i > fromIndex() && isBreak(i)" [class.current]="i === currentIndex()"
          [class.locked]="i < lockedCount()">
          <div class="shift-head">
            <strong>{{ label(i) }}</strong>
            @if (i === currentIndex()) {
              <span class="now-tag">{{ i18n.t('plan.now') }}</span>
            }
            @if (i < lockedCount()) {
              <span class="lock-tag" [attr.aria-label]="i18n.t('plan.locked')">🔒 {{ i18n.t('plan.locked') }}</span>
            }
            <span class="grow"></span>
            <span class="shift-count" [class.bad]="s.length !== onCourt()">{{ s.length }}/{{ onCourt() }}</span>
          </div>
          @if (i > 0 && changes()[i]; as c) {
            @if (c.inIds.length || c.outIds.length) {
              <div class="shift-change">
                <span class="io-label in">{{ i18n.t('live.planIn') }}</span><span class="io-names">{{ list(c.inIds) }}</span>
                <span class="io-label out">{{ i18n.t('live.planOut') }}</span><span class="io-names">{{ list(c.outIds) }}</span>
              </div>
            } @else {
              <div class="shift-change muted small-text">{{ i18n.t('live.noChange') }}</div>
            }
          }
          @if (i === switchIndex()) {
            <button class="primary block switch-now" type="button" (click)="switchNow.emit()">
              {{ i18n.t('live.switchNow') }}
            </button>
          }
          <div class="shift-chips">
            @for (p of players(); track p.id) {
              <button type="button" class="pchip" [class.on]="s.includes(p.id)"
                [attr.aria-pressed]="s.includes(p.id)"
                [attr.aria-label]="i18n.t('plan.cell', { name: p.name, n: i + 1 })"
                (click)="toggle.emit({ shift: i, id: p.id })">
                @if (p.number) {
                  <span class="pchip-no">{{ p.number }}</span>
                }
                {{ short(p.id) }}
              </button>
            }
          </div>
          @if (lockedCount() >= 0) {
            <div class="shift-lock">
              @if (i < lockedCount()) {
                @if (canUnlock()) {
                  <button class="link small-text" type="button" (click)="unlock.emit(i)">{{ i18n.t('plan.unlock') }}</button>
                }
              } @else if (i < shifts().length - 1) {
                <button class="ghost small" type="button" [disabled]="s.length !== onCourt()" (click)="lock.emit(i)">
                  🔒 {{ i18n.t('plan.lockRest') }}
                </button>
              }
            </div>
          }
        </li>
      }
    </ol>
  `,
})
export class ShiftListComponent {
  readonly i18n = inject(I18nService);

  readonly shifts = input.required<string[][]>();
  readonly shiftsPerPeriod = input.required<number>();
  readonly periodMinutes = input.required<number>();
  readonly onCourt = input.required<number>();
  /** Players shown as chips, in display order. */
  readonly players = input.required<Player[]>();
  /** Shifts before this index are not shown (already played). */
  readonly fromIndex = input(0);
  /** Shift being played right now, highlighted. */
  readonly currentIndex = input(-1);
  /** Actual start times (game ms) when shifts have been re-timed during a game; null = even spacing. */
  readonly starts = input<number[] | null>(null);
  /** Number of periods (to label the last shift's end when using `starts`). */
  readonly periods = input(0);

  /** Move one player between court and bench in a shift. */
  readonly toggle = output<{ shift: number; id: string }>();
  /**
   * Locking: shifts before `lockedCount` are locked (marked, still editable). -1 hides the lock
   * buttons. "Lås och planera resten" on shift i emits `lock(i)`; "Lås upp" emits `unlock(i)`.
   */
  readonly lockedCount = input(-1);
  readonly canUnlock = input(true);
  readonly lock = output<number>();
  /** Shift that "Byt nu" would start (-1 = none): the button is shown inside that shift's box. */
  readonly switchIndex = input(-1);
  readonly switchNow = output<void>();
  readonly unlock = output<number>();


  /** First shift of a new period (by its real start time once the plan has been re-timed). */
  isBreak(i: number): boolean {
    const st = this.starts();
    if (st && st.length === this.shifts().length && i > 0) {
      const pm = this.periodMinutes() * MINUTE;
      return Math.floor(st[i] / pm) > Math.floor(st[i - 1] / pm);
    }
    return i % this.shiftsPerPeriod() === 0;
  }

  readonly visible = computed(() => this.shifts().map((_, i) => i).filter(i => i >= this.fromIndex()));

  readonly changes = computed(() => {
    const shifts = this.shifts();
    return shifts.map((s, i) => (i === 0 ? null : {
      inIds: s.filter(id => !shifts[i - 1].includes(id)),
      outIds: shifts[i - 1].filter(id => !s.includes(id)),
    }));
  });

  private readonly names = computed(() => shortNames(this.players()));

  short(id: string): string {
    return this.names().get(id) ?? '?';
  }

  list(ids: string[]): string {
    return ids.map(id => this.short(id)).join(', ');
  }

  /** "P1 · 0:00–4:00", or "P1 6:40 – P2 1:20" when a re-timed shift runs over a period break. */
  label(i: number): string {
    const st = this.starts();
    if (st && st.length === this.shifts().length) {
      const pm = this.periodMinutes() * MINUTE;
      const end = st[i + 1] ?? Math.max(1, this.periods()) * pm;
      const at = (ms: number, isEnd: boolean) => {
        // An end exactly on a period break reads as that period's "8:00", not the next one's "0:00".
        let p = Math.floor(ms / pm);
        if (isEnd && p > 0 && ms % pm === 0) p--;
        return { p, txt: formatClock(ms - p * pm) };
      };
      const a = at(st[i], false);
      const b = at(end, true);
      const pa = this.i18n.t('plan.period', { n: a.p + 1 });
      return a.p === b.p
        ? this.i18n.t('plan.shiftLabel', { period: pa, from: a.txt, to: b.txt })
        : `${pa} ${a.txt} – ${this.i18n.t('plan.period', { n: b.p + 1 })} ${b.txt}`;
    }
    const spp = this.shiftsPerPeriod();
    const per = (this.periodMinutes() * MINUTE) / spp;
    const k = i % spp;
    return this.i18n.t('plan.shiftLabel', {
      period: this.i18n.t('plan.period', { n: Math.floor(i / spp) + 1 }),
      from: formatClock(k * per),
      to: formatClock((k + 1) * per),
    });
  }
}
