// Runs before "npm start". A fresh copy of the project has none of the parts it needs until "npm install" has run,
// and without this check the only message would be that "electron" is not a known command.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const say = text => { console.error(`\n  ${text.split('\n').join('\n  ')}\n`); process.exit(1); };
if (Number(process.versions.node.split('.')[0]) < 24) say(`Atlas needs Node.js 24 or newer. This computer has ${process.versions.node}.\nGet the newest one from https://nodejs.org and try again.`);
if (!['electron', '@matrix-org/matrix-sdk-crypto-nodejs'].every(p => fs.existsSync(fileURLToPath(new URL(`../node_modules/${p}/package.json`, import.meta.url)))))
  say('One step is missing. This copy of Atlas has not been set up yet.\n\nType this first, in this same folder, and wait until it is finished:\n\n    npm install\n\nIt gets the parts Atlas needs (once: about 1 GB for an NVIDIA card, much less for any other). Then type npm start again.');
