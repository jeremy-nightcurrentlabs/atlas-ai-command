// The mesh, for the screens: the map of PCs, their queues, the marks of each model, and votes.
import type { Part } from '../parts.ts';

export const part: Part = {
  name: 'mesh',
  install({ core, routes, readJson, pin, fail, send }) {
    const { mesh, jobs } = core;
    routes['GET /api/mesh'] = () => mesh.view();
    routes['POST /api/mesh'] = async req => { pin(req); return mesh.set(await readJson(req)); };
    routes['GET /api/mesh/scores'] = () => mesh.scoreView();
    routes['POST /api/mesh/stars'] = async req => { pin(req); const b = await readJson(req); mesh.scores.setStars(b?.family, b?.task, b?.stars); return mesh.scoreView(); };
    routes['POST /api/mesh/explain'] = async req => mesh.explain((await readJson(req))?.text);
    routes['POST /api/jobs/([\\w-]+)/vote'] = async (req, _res, _u, m) => {
      const b = await readJson(req); if (!b || !('up' in b)) throw fail(400, 'Thumbs up, thumbs down, or neither');
      const vote = mesh.scores.vote(m[1], 'owner', b.up); const j = jobs.get(m[1]); if (j) j.vote = vote;
      return { vote };
    };
    const tell = () => send('mesh', {});
    mesh.on('change', tell);
  },
};
