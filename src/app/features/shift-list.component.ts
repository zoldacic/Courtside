import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import { I18nService } from '../core/i18n/i18n.service';
import { formatClock, MINUTE } from '../core/game-engine';
import { Player } from '../core/models';
import { shortNames } from '../core/names';

/**
 * A rotation plan shown shift by shift — the phone-friendly view. Each shift lists who comes in
 * and goes out, and a chip per player (blue = on court, dashed = bench) that toggles on tap.
 * Used on the match page before the game and on the game screen during it.
 */
@Component({
  selector: 'app-shift-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ol class="shift-list">
      @for (i of visible(); track i) {
        @let s = shifts()[i];
        <li class="shift" [class.pbreak]="i > fromIndex() && i % shiftsPerPeriod() === 0" [class.current]="i === currentIndex()">
          <div class="shift-head">
            <strong>{{ label(i) }}</strong>
            @if (i === currentIndex()) {
              <span class="now-tag">{{ i18n.t('plan.now') }}</span>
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
          <div class="shift-chips">
            @for (p of players(); track p.id) {
              <button type="button" class="pchip" [class.on]="s.includes(p.id)" [attr.aria-pressed]="s.includes(p.id)"
                [attr.aria-label]="i18n.t('plan.cell', { name: p.name, n: i + 1 })"
                (click)="toggle.emit({ shift: i, id: p.id })">
                @if (p.number) {
                  <span class="pchip-no">{{ p.number }}</span>
                }
                {{ short(p.id) }}
              </button>
            }
          </div>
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

  readonly toggle = output<{ shift: number; id: string }>();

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

  /** "P1 · 0:00–4:00" */
  label(i: number): string {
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
