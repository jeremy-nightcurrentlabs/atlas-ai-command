// Shows this page in the language of the person's own browser. The door hands out words.js from the folder above.
import { startWords } from './words.js';

await startWords({ base: 'words-' });
