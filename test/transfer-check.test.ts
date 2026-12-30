import assert from 'node:assert/strict';
import { stripTypeScriptTypes } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { compileFunction } from 'node:vm';
import { labPlan, labValidation } from '../src/core/academy/labs.ts';
import { transferCheck } from '../src/core/academy/transfer-check.ts';
import { webExam } from '../src/core/academy/web-exam.ts';
import { webRepairs } from '../src/core/academy/web-repairs.ts';
import { webWorkflows } from '../src/core/academy/web-workflows.ts';

const topics = ['design', 'react', 'node', 'data'] as const;
const seeds = [...Array.from({ length: 64 }, (_, i) => i), 0x80000000, 0xffffffff];

function check(topic: (typeof topics)[number], seed: number, variant: number) {
  const { prompt, expected } = transferCheck(topic, seed, variant);
  const [, code, question] = prompt.split('\n\n');
  return { code, question: question.split(' Return only')[0], expected };
}

test('all 16 families are deterministic, varied in every position and fit the four-integer probe grammar', () => {
  for (const topic of topics) {
    for (let variant = 0; variant < 4; variant++) {
      const keys = new Set<string>();
      const columns = Array.from({ length: 4 }, () => new Set<number>());
      for (let seed = 0; seed < 128; seed++) {
        const task = transferCheck(topic, seed, variant);
        assert.deepEqual(transferCheck(topic, seed, variant), task);
        assert.match(task.prompt, /Return only \{"answers":\[\.\.\.\]\} with four integers/);
        assert.doesNotMatch(task.prompt, /separately|for x in|__1__|<\|/i);
        assert.equal(task.expected.length, 4);
        assert.ok(task.expected.every(n => Number.isSafeInteger(n) && Math.abs(n) <= 999_999_999));
        task.expected.forEach((n, i) => columns[i].add(n));
        keys.add(JSON.stringify(task.expected));
      }
      assert.ok(keys.size >= 120);
      assert.ok(columns.every(values => values.size >= 16));
    }
    for (const variant of [-1, 0.5, 4]) assert.throws(() => transferCheck(topic, 0, variant), RangeError);
  }
});

test('checkpoint questions are distinct from practice, validation and final assessments', () => {
  for (const seed of seeds.slice(0, 8)) {
    const others = [...labPlan('fullstack', seed * 64), ...labValidation('fullstack', seed),
      ...webWorkflows(seed), ...webExam(seed), ...webRepairs(seed)];
    const seen = new Set(others.map(row => row.prompt));
    for (const topic of topics) {
      for (let i = 0; i < 4; i++) {
        const { prompt } = transferCheck(topic, seed, i);
        assert.ok(!seen.has(prompt));
        seen.add(prompt);
      }
    }
  }
});

// Run only the snippets authored in transfer-check.ts, never model output.
function run(code: string, bindings: Record<string, unknown>) {
  return compileFunction('"use strict";\n' + code, Object.keys(bindings))(...Object.values(bindings));
}

const script = (html: string) => /<script>([^]*?)<\/script>/.exec(html)![1];

test('grid tracks and valid quantity steps agree with the layout and form keys', () => {
  for (const seed of seeds) {
    const grid = check('design', seed, 0);
    const [width, padding, gap, rail, inset] = grid.code.match(/\d+(?=px)/g)!.map(Number);
    const weights = grid.code.match(/\d+(?=fr)/g)!.map(Number);
    const inside = width - 2 * padding;
    const free = inside - rail - 2 * gap;
    const panel = free - free * weights[0] / (weights[0] + weights[1]);
    const preview = panel - 2 * inset;
    assert.match(grid.code, /aspect-ratio:2 \/ 1/);
    assert.deepEqual(grid.expected, [inside, panel, preview, preview / 2]);

    const form = check('design', seed, 1);
    const [min, step, value] = form.code.match(/\d+(?=")/g)!.map(Number);
    const valid = Array.from({ length: 32 }, (_, i) => min + i * step);
    const qty = {
      valueAsNumber: value,
      get validity() { return { stepMismatch: !valid.includes(this.valueAsNumber) }; },
      stepUp(n = 1) { this.valueAsNumber = valid.filter(v => v > this.valueAsNumber)[n - 1]; },
      stepDown(n: number) { this.valueAsNumber = valid.filter(v => v < this.valueAsNumber).at(-n)!; },
    };
    const document = { forms: [{ elements: { qty } }] };
    assert.deepEqual(run(script(form.code) + '\nreturn [ordered, packed, q.valueAsNumber, total];', { document }), form.expected);
  }
});

test('reader history and keyboard changes follow the actual button and slider handlers', () => {
  for (const seed of seeds) {
    const nav = check('design', seed, 2);
    const stack: { page: number }[] = [];
    const history = {
      get state() { return stack.at(-1)!; },
      replaceState(s: { page: number }) { stack.pop(); stack.push(s); },
      pushState(s: { page: number }) { stack.push(s); },
    };
    const turn = run(script(nav.code) + '\nreturn turn;', { history });
    const pages = [...nav.code.matchAll(/onclick="([^"]+)"/g)].map(([, click], i) => {
      if (i === 3) stack.pop();
      run(click, { turn });
      return history.state.page;
    });
    assert.deepEqual(pages, nav.expected);

    const slider = check('design', seed, 3);
    const attrs = new Map([...slider.code.matchAll(/(aria-\w+)="(\d+)"/g)].map(([, k, v]) => [k, v]));
    const bar = {
      getAttribute: (key: string) => attrs.get(key),
      setAttribute: (key: string, value: number) => attrs.set(key, String(value)),
      onkeydown: (_event: { key: string; preventDefault(): void }) => assert.fail('missing key handler'),
    };
    run(script(slider.code), { document: { querySelector: () => bar } });
    const groups = [['ArrowRight', 'ArrowRight'], ['PageUp', 'ArrowLeft'], ['PageDown'], ['ArrowLeft', 'ArrowLeft']];
    const positions = groups.map(keys => {
      for (const key of keys) bar.onkeydown({ key, preventDefault() {} });
      return Number(attrs.get('aria-valuenow'));
    });
    assert.deepEqual(positions, slider.expected);
  }
});

// Each hook owns one state slot. A render drains pending actions in dispatch order.
function hook(seed: number, variant: number) {
  const { code, question, expected } = check('react', seed, variant);
  let state: unknown;
  const queue: unknown[] = [];
  function useReducer(reduce: (state: unknown, action: unknown) => unknown, initial: unknown) {
    state = queue.splice(0).reduce(reduce, state ?? initial);
    return [state, (action: unknown) => queue.push(action)];
  }
  const useState = (initial: unknown) => useReducer((s, update) => typeof update === 'function' ? update(s) : update, initial);
  const name = /function (use\w+)\(/.exec(code)![1];
  const render = run(stripTypeScriptTypes(code) + '\nreturn ' + name + ';', { useState, useReducer });
  return { render, question, expected };
}

test('React updater queues, out-of-order promises, current list indices and reducer batches match each commit', async () => {
  for (const seed of seeds) {
    const zoom = hook(seed, 0);
    const bounds = zoom.question.match(/\d+/g)!.flatMap(d => {
      zoom.render().narrow(Number(d));
      const { lo, hi } = zoom.render();
      return [lo, hi];
    });
    assert.deepEqual(bounds, zoom.expected);

    const quota = hook(seed, 1);
    const [a, b, usedB, usedA] = quota.question.match(/\d+/g)!.map(Number);
    const A = Promise.withResolvers<number>(), B = Promise.withResolvers<number>();
    const first = quota.render().upload(a, A.promise);
    const left = [quota.render().left];
    const second = quota.render().upload(b, B.promise);
    left.push(quota.render().left);
    B.resolve(usedB);
    await second;
    left.push(quota.render().left);
    A.resolve(usedA);
    await first;
    left.push(quota.render().left);
    assert.deepEqual(left, quota.expected);

    const list = hook(seed, 2);
    const durations = list.question.match(/\d+/g)!.map(Number).map(i => {
      list.render().join(i);
      return list.render().clips[i];
    });
    assert.deepEqual(durations, list.expected);

    const canvas = hook(seed, 3);
    const widths = canvas.question.match(/\[[^\]]+\]/g)!.map(batch => {
      const { dispatch } = canvas.render();
      for (const action of JSON.parse(batch)) dispatch(action);
      return canvas.render().width;
    });
    assert.deepEqual(widths, canvas.expected);
  }
});

test('Express responses, retry timing and cursor advancement match the Node.js snippets', async () => {
  for (const seed of seeds) {
    const stock = check('node', seed, 0);
    const replies: number[][] = [];
    run(stock.code + '\nimportStock({body}, res);', { res: { json: (rows: number[]) => replies.push(rows) } });
    assert.deepEqual(replies, [stock.expected]);

    const retry = check('node', seed, 1);
    const log: number[] = [];
    await run('return (async () => {\n' + retry.code + '\n})();', { console: { log: (t: number) => log.push(t) } });
    assert.deepEqual(log, retry.expected);

    const pages = check('node', seed, 3);
    const page = run(pages.code + '\nreturn page;', {});
    let cursor = '0', total = 0;
    const received: number[] = [];
    const res = {
      json({ bytes, next }: { bytes: number; next: number }) {
        cursor = String(next);
        received.push(total += bytes);
      },
    };
    for (let i = 0; i < 4; i++) page({ query: { cursor } }, res);
    assert.deepEqual(received, pages.expected);
  }
});

test('worker dependencies determine completion times on a virtual clock', async () => {
  for (const seed of seeds) {
    const workers = check('node', seed, 2);
    const jobs: { at: number; finish: () => void }[] = [];
    const writes: number[] = [];
    let now = 0;
    const schedule = (ms: number) => new Promise<void>(finish => {
      jobs.push({ at: now + ms, finish });
    });
    const done = run('return (async () => {\n' + workers.code + '\n})();', {
      parse: schedule,
      async write(ms: number) {
        await schedule(ms);
        writes.push(now);
      },
    });
    // Drain promise continuations between completions without sleeping for job durations.
    for (let i = 0; i < 8; i++) {
      await setImmediate();
      const job = jobs.sort((a, b) => a.at - b.at).shift();
      assert.ok(job);
      now = job.at;
      job.finish();
    }
    await done;
    assert.deepEqual(writes, workers.expected);
  }
});

test('SQLite returns the keyed cells for pages, consecutive updates, grouped packing and joined receipts', () => {
  for (const seed of seeds) {
    const db = new DatabaseSync(':memory:');
    try {
      for (let variant = 0; variant < 4; variant++) {
        const { code, expected } = check('data', seed, variant);
        const statements = code.split(';').filter(sql => sql.trim());
        const cells = statements.flatMap(sql => db.prepare(sql).all().flatMap(row => Object.values(row)));
        assert.deepEqual(cells, expected, code);
      }
    } finally {
      db.close();
    }
  }
});
