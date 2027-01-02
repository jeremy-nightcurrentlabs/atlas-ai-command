// The home assistant.
import { make } from './kit.js';

export const home = {
  build(el) { el.append(make('p', 'small', 'Home')); },
};
