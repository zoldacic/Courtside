import { Injectable, signal } from '@angular/core';

export interface DialogState {
  message: string;
  confirmLabel: string;
  cancelLabel: string | null;
  danger: boolean;
  resolve: (ok: boolean) => void;
}

/** In-app replacement for window.confirm/alert, which some hosts (embedded previews) suppress. */
@Injectable({ providedIn: 'root' })
export class DialogService {
  readonly current = signal<DialogState | null>(null);

  confirm(message: string, confirmLabel: string, cancelLabel: string, danger = false): Promise<boolean> {
    return this.open({ message, confirmLabel, cancelLabel, danger });
  }

  alert(message: string, okLabel: string): Promise<boolean> {
    return this.open({ message, confirmLabel: okLabel, cancelLabel: null, danger: false });
  }

  close(ok: boolean): void {
    const c = this.current();
    this.current.set(null);
    c?.resolve(ok);
  }

  private open(s: Omit<DialogState, 'resolve'>): Promise<boolean> {
    this.current()?.resolve(false);
    return new Promise(resolve => this.current.set({ ...s, resolve }));
  }
}
