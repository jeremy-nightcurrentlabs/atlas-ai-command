// The start-up part: whether Atlas starts by itself when the owner signs in, and, when Atlas runs as a
// background service, which workspace folders the service account cannot reach yet. The work is in ../startup.ts.
import type { Part } from '../parts.ts';
import { readSignIn, writeSignIn, signInCommand, inServiceMode, canUseFolder } from '../startup.ts';
import { WAITING_WORDS } from '../workspace.ts';

export const part: Part = {
  name: 'startup',

  install(d) {
    const core = d.core;
    const { how, cmd } = signInCommand();

    const service = () => {
      const on = inServiceMode();
      const needs: string[] = [], look: string[] = [];
      if (on) {
        for (const w of core.workspaces.list()) {
          // A folder that was seen and failed the normal checks is not offered: permission would not make it usable.
          if (w.why && w.why !== WAITING_WORDS) continue;
          if (canUseFolder(w.path, w.write)) continue;
          needs.push(w.path);
          if (!w.write) look.push(w.path);
        }
      }
      // "look" lists the folders in "needs" that only have to be read, so the service is given no more than that.
      return { on, account: on ? process.env.ATLAS_SERVICE_ACCOUNT ?? '' : '', needs, look };
    };

    const view = async () => {
      const s = service();
      // The real state is read back from the system each time, never from a remembered setting.
      const atSignIn = (await readSignIn().catch(() => null)) !== null;
      if (s.on) return { atSignIn, can: false, why: 'Atlas already starts with the computer, as a background service. Starting it at sign-in as well is not needed.', how, service: s };
      return { atSignIn, can: true, how, service: s };
    };

    Object.assign(d.routes, {
      'GET /api/startup': () => view(),
      'POST /api/startup': async (req: any) => {
        d.pin(req);
        const b = await d.readJson(req);
        if (typeof b?.atSignIn !== 'boolean') throw d.fail(400, 'Say whether Atlas should start by itself when you sign in: yes or no');
        const now = await view();
        if (!now.can) throw d.fail(409, now.why!);
        try { await writeSignIn({}, b.atSignIn ? cmd : null); }
        catch (e) { throw d.fail(500, 'The change could not be made. ' + (e as Error).message); }
        core.store.logChange('owner', b.atSignIn ? 'Atlas was set to start by itself when you sign in' : 'Atlas no longer starts by itself when you sign in', null, null);
        d.changed();
        return view();
      },
    });
  },
};
