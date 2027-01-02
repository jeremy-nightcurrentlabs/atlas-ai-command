// The PC itself: models, work that waits, downloads.
import { make } from './kit.js';

export const control = {
  build(el) { el.append(make('p', 'small', 'Control')); },
};
