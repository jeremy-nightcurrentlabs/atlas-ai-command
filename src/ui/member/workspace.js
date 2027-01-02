// Your project folders on the PC.
import { make } from './kit.js';

export const workspace = {
  build(el) { el.append(make('p', 'small', 'Workspace')); },
};
