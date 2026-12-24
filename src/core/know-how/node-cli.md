A Node.js script with a proper command line
Rules that are often broken:
- `parseArgs` from "node:util" reads options. Do not cut process.argv apart by hand, and no package is needed.
- Errors go to stderr (console.error) and set `process.exitCode`: 0 success, 1 something failed, 2 wrong options. Avoid process.exit() in the middle: output may be cut off.
- Read files with "node:fs/promises" and "utf8"; build paths with "node:path", never with "/" or "\\" by hand.
- Name the file .mjs, or set "type": "module" in package.json, so that `import` and `await` at the top work.

```js
#!/usr/bin/env node
// Counts the words in text files.
import { parseArgs } from 'node:util';
import { readFile } from 'node:fs/promises';

const HELP = `Usage: node count.mjs [options] <file...>
  -m, --min <n>   leave out files with fewer words than this
  -q, --quiet     print the total only
  -h, --help      show this help`;

export const countWords = text => text.split(/\s+/).filter(Boolean).length;

async function main(argv) {
  let args;
  try {
    args = parseArgs({ args: argv, allowPositionals: true, options: {
      min: { type: 'string', short: 'm', default: '0' }, quiet: { type: 'boolean', short: 'q', default: false }, help: { type: 'boolean', short: 'h', default: false } } });
  } catch (error) { console.error(`${error.message}\n${HELP}`); return 2; }
  const { values, positionals: files } = args, min = Number(values.min);
  if (values.help) { console.log(HELP); return 0; }
  if (!files.length || !Number.isInteger(min)) { console.error(HELP); return 2; }

  let total = 0, failed = false;
  for (const file of files) {
    let count;
    try { count = countWords(await readFile(file, 'utf8')); }
    catch (error) { console.error(`${file}: ${error.message}`); failed = true; continue; }
    total += count;
    if (!values.quiet && count >= min) console.log(`${count}\t${file}`);
  }
  console.log(`${total}\ttotal`);
  return failed ? 1 : 0;
}

process.exitCode = await main(process.argv.slice(2));
```

To check it: run it with `--help`, with a real file, with a file that does not exist, and with an option it does not know.
