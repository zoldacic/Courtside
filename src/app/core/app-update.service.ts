import { DestroyRef, Injectable, inject, signal } from '@angular/core';
import { SwUpdate } from '@angular/service-worker';

/** How long after start-up an update may be applied without asking (nobody has typed anything yet). */
const QUIET_START_MS = 4000;

/**
 * Gets new app versions onto the phone promptly. Saved data lives in localStorage and is never
 * touched by an update, so reloading is always safe — but we never reload by surprise during a game
 * or while the coach may be typing: then a banner offers the update instead.
 */
@Injectable({ providedIn: 'root' })
export class AppUpdateService {
  private readonly sw = inject(SwUpdate);
  private readonly startedAt = Date.now();
  /** A new version has been downloaded and will run after a reload. */
  readonly ready = signal(false);

  /** `canReloadNow` should be false while a game is in progress. */
  init(canReloadNow: () => boolean): void {
    if (!this.sw.isEnabled) return;
    const sub = this.sw.versionUpdates.subscribe(e => {
      if (e.type !== 'VERSION_READY') return;
      if (Date.now() - this.startedAt < QUIET_START_MS && canReloadNow()) this.apply();
      else this.ready.set(true);
    });
    // Coming back to the app from the background is when a coach most likely needs the latest version.
    const onVisible = () => {
      if (document.visibilityState === 'visible') this.sw.checkForUpdate().catch(() => {});
    };
    document.addEventListener('visibilitychange', onVisible);
    inject(DestroyRef, { optional: true })?.onDestroy(() => {
      sub.unsubscribe();
      document.removeEventListener('visibilitychange', onVisible);
    });
  }

  apply(): void {
    document.location.reload();
  }
}
