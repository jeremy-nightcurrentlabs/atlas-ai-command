import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, renameSync, rmSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';

export type Mode = 'cpu' | 'rtx' | 'hybrid';
export type Task = 'selector' | 'adapter' | 'all' | 'compare';
export type Hardware = { cpu: number; gpu: number; card: string };
export type Adapter = Hardware & {
  night?: boolean;
  stepFraction?: number;
  goalWins?: number;
  goalRegressions?: number;
  wins: number;
  regressions: number;
  before: number;
  after: number;
  initial: number;
  final: number;
  tokens: number;
  heldTokens: number;
  sha256: string;
  file: string;
  at: number;
  mode: Mode;
  ms: number;
};

export const engine = path.resolve(import.meta.dirname, '../../../engines/llama-b13528-cuda');
const script = path.join(import.meta.dirname, 'train.py');

export function interpreter(dir: string) {
  // A data file must never become an arbitrary executable or command.
  const configured = process.env.ATLAS_ACADEMY_PYTHON;
  if (configured && path.isAbsolute(configured) && existsSync(configured)) return configured;
  try {
    const file = readFileSync(path.join(dir, 'python.local.txt'), 'utf8').trim();
    if (
      /^C:\\Program Files\\WindowsApps\\OpenAI\.CodexPrimaryRuntime[\w.-]+\\dependencies\\python\\python\.exe$/i.test(file) &&
      existsSync(file)
    )
      return file;
  } catch {
    /* Optional local runtime. */
  }
  return '';
}

export function capabilities(dir: string) {
  const python = !!interpreter(dir);
  return {
    cuda: python && process.platform === 'win32' && ['cudart64_12.dll', 'cublas64_12.dll'].every((f) => existsSync(path.join(engine, f))),
    adapter: python && ['train.json', 'train-projection.npz'].every((f) => existsSync(path.join(dir, 'cache', f))),
  };
}

export function validAdapter(value: Adapter) {
  return (
    !!value &&
    /^[a-f0-9]{64}$/.test(value.sha256) &&
    value.file === 'qwen4-' + value.sha256 + '.gguf' &&
    [value.before, value.after, value.initial, value.final].every((n) => Number.isFinite(n) && n >= 0) &&
    value.initial > value.final &&
    (value.night === true ? Number.isSafeInteger(value.tokens) && value.tokens>0 && Number.isSafeInteger(value.heldTokens) && value.heldTokens>0 : value.tokens === 10998 && value.heldTokens === 1792) &&
    [value.wins, value.regressions].every((n) => Number.isInteger(n) && n >= 0) &&
    value.wins + value.regressions <= 32 &&
    ['cpu', 'rtx', 'hybrid'].includes(value.mode) &&
    Number.isSafeInteger(value.at) &&
    Number.isSafeInteger(value.ms)
  );
}

// One short-lived process per stage. Only a completed, verified result is published.
// Every batch waits for a permit, so a paused job cannot keep training in the background.
export function worker(dir: string, mode: Mode, samples: number[][] | null, step: (n: number) => void) {
  const exe = interpreter(dir);
  if (!exe) throw new Error('Missing training runtime');
  mkdirSync(dir, { recursive: true });
  const temp = path.join(dir, randomUUID() + '.part');
  const start = Date.now();
  const child = spawn(exe, ['-I', '-u', script, mode, samples ? 'selector' : 'adapter', engine, path.join(dir, 'cache'), temp], {
    windowsHide: true,
    cwd: path.dirname(script),
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  let paused = false,
    waiting = false,
    cancelled = false;
  let timeout: ReturnType<typeof setTimeout>;
  const stop = () => {
    cancelled = true;
    clearTimeout(timeout);
    child.kill();
  };
  const watch = () => {
    clearTimeout(timeout);
    timeout = setTimeout(stop, 60_000);
  };
  const permit = () => {
    if (!paused && waiting && !cancelled) {
      waiting = false;
      watch();
      child.stdin.write('next\n');
    }
  };
  const result = new Promise<{ hardware: Hardware; weights?: number[]; adapter?: Adapter }>((resolve, reject) => {
    let last = -1,
      output: any;
    watch();
    child.once('error', () => {
      stop();
      reject(new Error('Cannot start trainer'));
    });
    child.stdin.on('error', stop);
    createInterface({ input: child.stdout }).on('line', (line) => {
      try {
        const message = JSON.parse(line);
        if (output || cancelled) throw new Error('Unexpected trainer output');
        if ('step' in message) {
          if (message.step !== last + 1 || waiting) throw new Error('Unexpected training step');
          step(++last);
          waiting = true;
          permit();
        } else output = message;
      } catch {
        stop();
      }
    });
    child.once('close', (code) => {
      clearTimeout(timeout);
      try {
        if (cancelled || code !== 0 || last !== (samples ? 59 : 42) || !output) throw new Error('Training stopped before completion');
        const { cpu, gpu, card } = output;
        if (
          gpu !== (mode === 'cpu' ? 0 : samples ? 120 : 1400) ||
          cpu !== (mode === 'rtx' ? 0 : samples ? 120 : 1400) ||
          (gpu && !card.includes('RTX'))
        )
          throw new Error('Unexpected device counts');
        const hardware = { cpu, gpu, card };
        if (samples) {
          const { weights } = output;
          if (!Array.isArray(weights) || weights.length !== 18 || !weights.every(Number.isFinite)) throw new Error('Invalid weights');
          resolve({ hardware, weights });
        } else {
          const at = Date.now();
          const adapter = { ...output, mode, at, ms: at - start, file: 'qwen4-' + output.sha256 + '.gguf' };
          if (!validAdapter(adapter)) throw new Error('Invalid adapter report');
          const blob = readFileSync(temp);
          if (blob.toString('ascii', 0, 4) !== 'GGUF' || createHash('sha256').update(blob).digest('hex') !== adapter.sha256) throw new Error('Invalid adapter contents');
          const dest = path.join(dir, adapter.file);
          if (!existsSync(dest)) renameSync(temp, dest);
          else if (!blob.equals(readFileSync(dest))) throw new Error('Saved adapter differs');
          resolve({ hardware, adapter });
        }
      } catch {
        reject(new Error('Training failed'));
      } finally {
        try {
          rmSync(temp, { force: true });
        } catch {
          /* A locked temporary file cannot be promoted. */
        }
      }
    });
    if (samples) {
      const bytes = new Float64Array(samples.length * 18);
      samples.forEach((r, i) => bytes.set(r, i * 18));
      child.stdin.write(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64') + '\n');
    }
  });
  return {
    result,
    stop,
    pause() {
      paused = true;
      clearTimeout(timeout);
    },
    resume() {
      paused = false;
      watch();
      permit();
    },
  };
}
