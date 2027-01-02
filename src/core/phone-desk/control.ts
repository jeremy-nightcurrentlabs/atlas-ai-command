// The Control page of the owner's phone (../../ui/member/control.js). desk.ts says what the words in this list mean.
import type { Allowed } from './desk.ts';

export const controlDesk: Allowed[] = [
  { ask: 'POST /brains/<id>/unload' },
  { ask: 'GET /gpu/programs' },
  { ask: 'GET /heat' },
  { ask: 'POST /heat' },
  { ask: 'POST /queue/clear' },
  { ask: 'GET /catalog' },
  { ask: 'POST /catalog/download' },
  { ask: 'POST /catalog/cancel' },
  { ask: 'GET /tasks' },
  { ask: 'GET /tasks/<id>/preview' },
  { ask: 'POST /tasks/<id>/resume' },
  { ask: 'POST /tasks/<id>/restore' },
  { ask: 'POST /tasks/<id>/leave' },
  { ask: 'GET /talks' },
  { ask: 'GET /updates' },
  { ask: 'POST /updates/look' },
  { ask: 'POST /updates/download' },
  { ask: 'POST /updates/install' },
  { ask: 'GET /self-check' },
  { ask: 'POST /self-check/run' },
  { ask: 'GET /usage' },
  { ask: 'GET /activity' },
  { ask: 'GET /changes' },
];
