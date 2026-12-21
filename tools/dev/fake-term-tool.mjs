// A small stand-in program for the terminal tests. The first argument says what it does.
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const [mode, ...rest] = process.argv.slice(2);
// "For ever" is two minutes: long enough for any test, and nothing is left behind on the PC if a test goes wrong.
const forever = () => setTimeout(() => process.exit(0), 120_000);

switch (mode) {
  case 'args':      // prints its arguments exactly as they arrived
    console.log(JSON.stringify(rest));
    break;
  case 'read':      // prints a file named relative to the working folder
    console.log(fs.readFileSync(rest[0], 'utf8').trim());
    break;
  case 'env':       // prints which of the named variables it can see
    console.log(JSON.stringify(Object.fromEntries(rest.map(n => [n, process.env[n] ?? null]))));
    break;
  case 'exit':      // prints on both streams and ends with the given code
    console.log('to output');
    console.error('to errors');
    process.exitCode = Number(rest[0]);
    break;
  case 'ask':       // asks a question and waits for one line
    process.stdout.write('What is your name?\n');
    process.stdin.setEncoding('utf8');
    process.stdin.once('data', line => { console.log(`Hello ${String(line).trim()}.`); process.exit(0); });
    break;
  case 'long': {    // starts a child of its own, says both process ids, and does not end by itself while a test runs
    const child = spawn(process.execPath, [fileURLToPath(import.meta.url), 'wait'], { stdio: 'ignore' });
    console.log(`pids ${process.pid} ${child.pid}`);
    forever();
    break;
  }
  case 'orphan': {  // the same, but the child is started so that it outlives this program
    const child = spawn(process.execPath, [fileURLToPath(import.meta.url), 'wait'], { stdio: 'ignore', detached: true });
    console.log(`pids ${process.pid} ${child.pid}`);
    forever();
    break;
  }
  case 'wait':
    forever();
    break;
  case 'flood': {   // prints numbered lines
    let out = '';
    for (let i = 1; i <= Number(rest[0]); i++) out += `line ${i}\n`;
    process.stdout.write(out);
    break;
  }
  default:
    console.error('unknown mode');
    process.exitCode = 2;
}
