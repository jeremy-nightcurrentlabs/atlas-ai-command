// Where each person lives, as a ZIP code, so that "near me" is right for everybody. It is the person's own: nobody else's search uses it, and it is never said in a shared room.
import type { Store } from '../store.ts';
import { HomeError } from './search.ts';

export class Places {
  private s: Store;
  constructor(store: Store) { this.s = store; }
  private all(): Record<string, string> { const p = this.s.getSetting<Record<string, string>>('home.places', {}); return p && typeof p === 'object' && !Array.isArray(p) ? p : {}; }
  zip(userId: string): string | undefined { const z = this.all()[userId]; return typeof z === 'string' && /^\d{5}$/.test(z) ? z : undefined; }
  set(userId: string, zip: string | null) {
    if (zip !== null && !/^\d{5}$/.test(zip)) throw new HomeError(400, 'A ZIP code has five numbers.');
    const p = { ...this.all() }; if (zip === null) delete p[userId]; else p[userId] = zip; this.s.setSetting('home.places', p); if (zip === null) this.s.scrub();
  }
  removeFor(userId: string) { if (this.all()[userId] !== undefined) this.set(userId, null); }
}
