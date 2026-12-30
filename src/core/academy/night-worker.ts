import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { engineAuth } from '../engines/key.ts';
import { engine, interpreter } from './worker.ts';
import { practice } from './practice.ts';
import { curriculum, diverse, repair } from './curriculum.ts';

export const MODEL = 'e460b427a02773d2efb8f7c267460763333991ef46fb7e6db632894f7a2da3e7';
export async function verifyBase(file: string, signal: AbortSignal) {
  const hash = createHash('sha256');
  for await (const block of fs.createReadStream(file, { signal, highWaterMark: 4 * 1024 ** 2 })) hash.update(block);
  if (hash.digest('hex') !== MODEL) throw new Error('The local model does not match the Academy Qwen4 35B Q4_K_M base.');
}

export function checkedFile(dir: string, digest: string) {
  if (!/^[0-9a-f]{64}$/.test(digest)) throw new Error('Invalid checkpoint identity.');
  const file = path.join(dir, 'qwen4-' + digest + '.gguf');
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.size > 8 * 1024 ** 2 || createHash('sha256').update(fs.readFileSync(file)).digest('hex') !== digest)
    throw new Error('Checkpoint missing or changed. Your saved files have been left alone.');
  return file;
}

// Both answers share exactly the same prefix until this point. Later
// activations depend on which completion won and cannot be reused.
export function firstChoice(right: number[], wrong: number[], end: number) {
  const ys = [...right, end], other = [...wrong, end];
  const index = ys.findIndex((token, i) => token !== other[i]);
  if (index < 0 || !Number.isSafeInteger(other[index]) || other[index] < 0)
    throw new Error('A repair must have a distinct rejected answer.');
  return { index, rejected: other[index] };
}

export async function features(url: string, signal: AbortSignal, balanced = false, varied = false, contrast = false) {
  const post = async (route: string, body: object) => {
    const reply = await fetch(url + route, {
      method: 'POST',
      headers: { ...engineAuth(), 'Content-Type': 'application/json' },
      redirect: 'error',
      body: JSON.stringify(body),
      signal: AbortSignal.any([signal, AbortSignal.timeout(90000)]),
    });
    if (!reply.ok) throw new Error('Local Qwen4 feature request failed (' + route + ', ' + reply.status + ').');
    return (await reply.json()) as any;
  };
  const tokens = async (content: string): Promise<number[]> =>
    (await post('/tokenize', { content, add_special: false, parse_special: true })).tokens;
  const end = await tokens('<|im_end|>');
  if (end.length !== 1) throw new Error('Unsupported Qwen4 tokenizer.');
  return async (index: number, validation: boolean, fix = false, extra?: {prompt:string;answer:string;rejected?:string;baselineGap?:number}) => {
    let task = extra;
    if (!task && (balanced || varied)) {
      const original = varied ? diverse(index, validation) : curriculum(index, validation);
      task = fix && balanced && !validation ? repair(original, index) : original;
    }
    task ??= practice(index, validation);
    const { prompt } = await post('/apply-template', {
      messages: [{ role: 'user', content: task.prompt }],
      add_generation_prompt: true,
      chat_template_kwargs: { enable_thinking: false },
    });
    const prefix = await tokens(prompt),
      labels = await tokens(task.answer);
    const rejected = contrast && !validation ? task.rejected : undefined;
    const compare = async (answer:string) => {
      const wrong = await tokens(answer);
      const complete = await tokens(prompt + answer + '<|im_end|>');
      if (!wrong.length || wrong.includes(end[0]) || complete.join() !== [...prefix,...wrong,...end].join())
        throw new Error('Repair answer has an incompatible token boundary.');
      return firstChoice(labels,wrong,end[0]);
    };
    const choice = rejected ? await compare(rejected) : undefined;
    let second;
    if (rejected && task.answer.startsWith('["')) {
      const right = JSON.parse(task.answer), wrong = JSON.parse(rejected);
      // Score the other edit with the FIRST edit already fixed. The winning
      // hidden states are valid only along the winning prefix.
      if (right.length===2 && wrong.length===2 && right[0]!==wrong[0] && right[1]!==wrong[1]) {
        second = await compare(JSON.stringify([right[0],wrong[1]]));
        if (!choice || second.index<=choice.index) throw new Error('Repair decisions must be independent.');
      }
    }
    const ids = [...prefix, ...labels];
    const full = await tokens(prompt + task.answer + '<|im_end|>');
    if (!prefix.length || !labels.length || ids.length > 1024 || labels.includes(end[0]) || full.join() !== [...ids, ...end].join())
      throw new Error('Qwen4 token boundaries changed. No partial example was used.');
    const [r] = await post('/embeddings', { content: ids, embd_normalize: -1 });
    const rows = r.embedding;
    labels.push(end[0]);
    if (rows.length !== ids.length) throw new Error('Missing Qwen4 token features.');
    const flat = new Float32Array(labels.length * 2048);
    for (let i = 0; i < labels.length; i++) {
      const v = rows[prefix.length - 1 + i];
      if (v.length !== 2048 || !v.every(Number.isFinite)) throw new Error('Invalid Qwen4 token features.');
      flat.set(v, i * 2048);
    }
    const baselineGap = choice?.index===0 && labels.length===2 ? extra?.baselineGap : undefined;
    return { labels, choice, second, baselineGap, x: Buffer.from(flat.buffer, flat.byteOffset, flat.byteLength).toString('base64') };
  };
}

export function nightWorker(dir: string, model: string, offset: number, signal: AbortSignal) {
  signal.throwIfAborted();
  const temp = path.join(dir, randomUUID() + '.part');
  const py = spawn(
    interpreter(dir),
    ['-I', '-B', '-u', path.join(import.meta.dirname, 'overnight.py'), engine, model, String(offset), temp],
    {
      cwd: import.meta.dirname,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    },
  );
  const lines = createInterface({ input: py.stdout })[Symbol.asyncIterator]();
  let last = '';
  py.stderr.setEncoding('utf8');
  py.stderr.on('data', (s) => {
    last = (last + s).slice(-300);
  });
  const kill = () => {
    py.kill();
  };
  py.on('error', () => {
    last = 'Cannot start Python.';
  });
  py.stdin.on('error', kill);
  const closed = new Promise<void>((resolve) => py.once('close', () => resolve()));
  signal.addEventListener('abort', kill, { once: true });
  const next = async (msg?: object) => {
    signal.throwIfAborted();
    const timer = setTimeout(kill, 180000);
    try {
      if (msg) py.stdin.write(JSON.stringify(msg) + '\n');
      const line = await lines.next();
      signal.throwIfAborted();
      if (line.done) throw new Error('RTX trainer stopped. ' + (last.trim().split('\n').pop() || 'Check free GPU memory.'));
      return JSON.parse(line.value);
    } finally {
      clearTimeout(timer);
    }
  };
  return {
    next,
    temp,
    async close() {
      signal.removeEventListener('abort', kill);
      kill();
      await closed;
      fs.rmSync(temp, { force: true });
    },
  };
}
