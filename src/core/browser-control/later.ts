// Where a scheduled request may look, with nobody at the screen.
//
// A page can tell a model anything, and an address can carry words out or do something ("/cart/add?item=5"). So the model never
// makes up an address here: it is the front page of a site on the owner's list, or one that stands in the owner's own request.
import { siteOf } from './control.ts';

/** Requests set on this PC's own screens. What came from a chat room stays without the browser. */
export const laterSpace = (space: string) => space === 'home:pc' || space === 'dashboard';
const same = (u: URL) => siteOf(u.href) + u.pathname.replace(/\/+$/, '') + u.search;

/** The address to open, in the owner's own writing. Throws, saying what is possible, when it may not be opened. */
export function laterAddress(v: unknown, request: string, sites: string[], read: (v: unknown) => URL): URL {
  const u = read(v), site = siteOf(u.href);
  if (!sites.includes(site)) throw new Error(`A scheduled request may only look at the websites the owner always allows, and ${site || 'this'} is not one of them. These are: ${sites.slice(0, 20).join(', ')}. Say in your answer what was left out.`);
  const named = request.split(/[\s<>"'()[\]{}“”„]+/).flatMap(w => { try { return [read(w.replace(/[.,;:!?]+$/, ''))]; } catch { return []; } });
  const hit = named.find(n => same(n) === same(u)); if (hit) return hit;
  if (u.pathname === '/' && !u.search) return new URL(u.origin + '/');
  throw new Error(`A scheduled request may only open the first page of ${site}, "${u.origin}/", or an address that stands in the request itself. Say in your answer that the owner can put the full address in the request.`);
}
