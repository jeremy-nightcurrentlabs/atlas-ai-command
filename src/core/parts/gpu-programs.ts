// The button "Which programs?" beside the memory of the graphics card. The work is in ../gpu-programs.ts.
import type { Part } from '../parts.ts';
import { holders, type Holders } from '../gpu-programs.ts';

export const part: Part = {
  name: 'gpuPrograms',
  install({ core, routes }) {
    let under: Promise<Holders> | null = null;      // pressed twice: asked once
    routes['GET /api/gpu/programs'] = () => (under ??= core.gpu.measure().then(g => holders(g, core.enginePids())).finally(() => { under = null; }));
  },
};
