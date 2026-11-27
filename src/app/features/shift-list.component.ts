import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { I18nService } from '../core/i18n/i18n.service';
import { formatClock, MINUTE } from '../core/game-engine';
import { Player } from '../core/models';
import { shortNames } from '../core/names';

/**
 * A rotation plan shown shift by shift — the phone-friendly view. Each shift lists who comes in
 * and goes out, and a chip per player (blue = on court, dashed = bench).
 *
 * Changing a shift is one swap: tap the player going out, then the one coming in (either order).
 * When a shift has the wrong head-count, a single tap adds or removes a player to fix it.
 * Used on the match page before the game and on the game screen during it.
 */
@Component({
  selector: 'app-shift-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ol class="shift-list">
      @for (i of visible(); track i) {
        @let s = shifts()[i];
        <li class="shift" [class.pbreak]="i > fromIndex() && i % shiftsPerPeriod() === 0" [class.current]="i === currentIndex()"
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
            <button class="primary block switch-now" type="button" (click)="picked.set(null); switchNow.emit()">
              {{ i18n.t('live.switchNow') }}
            </button>
          }
          @if (picked(); as pk) {
            @if (pk.shift === i) {
              <p class="pick-hint" role="status">
                {{ i18n.t(s.includes(pk.id) ? 'plan.pickIn' : 'plan.pickOut', { name: short(pk.id) }) }}
                <button class="link small-text" type="button" (click)="picked.set(null)">{{ i18n.t('live.cancelSelect') }}</button>
              </p>
            }
          }
          <div class="shift-chips">
            @for (p of players(); track p.id) {
              <button type="button" class="pchip" [class.on]="s.includes(p.id)" [class.picked]="isPicked(i, p.id)"
                [attr.aria-pressed]="s.includes(p.id)"
                [attr.aria-label]="i18n.t('plan.cell', { name: p.name, n: i + 1 })"
                (click)="tap(i, p.id)">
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
                  <button class="link small-text" type="button" (click)="picked.set(null); unlock.emit(i)">{{ i18n.t('plan.unlock') }}</button>
                }
              } @else if (i < shifts().length - 1) {
                <button class="ghost small" type="button" [disabled]="s.length !== onCourt()" (click)="picked.set(null); lock.emit(i)">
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

  /** Add or remove one player (used to fix a shift's head-count). */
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

  /** One player off, another on, in the same shift. */
  readonly swap = output<{ shift: number; outId: string; inId: string }>();

  /** First tap of a swap. */
  readonly picked = signal<{ shift: number; id: string } | null>(null);

  isPicked(shift: number, id: string): boolean {
    const p = this.picked();
    return !!p && p.shift === shift && p.id === id;
  }

  tap(shift: number, id: string): void {
    const s = this.shifts()[shift] ?? [];
    const on = s.includes(id);
    const pick = this.picked();
    if (pick && pick.shift === shift) {
      if (pick.id === id) {
        this.picked.set(null);
        return;
      }
      const pickOn = s.includes(pick.id);
      if (pickOn !== on) {
        // One on court, one on the bench: swap them.
        this.swap.emit({ shift, outId: pickOn ? pick.id : id, inId: pickOn ? id : pick.id });
        this.picked.set(null);
        return;
      }
      // Same side twice: switch the pick to the new player.
      this.picked.set({ shift, id });
      return;
    }
    // Wrong head-count: a single tap fixes it directly.
    if ((!on && s.length < this.onCourt()) || (on && s.length > this.onCourt())) {
      this.picked.set(null);
      this.toggle.emit({ shift, id });
      return;
    }
    this.picked.set({ shift, id });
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
