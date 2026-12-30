import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { EventEmitter } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { Writable } from 'node:stream';
import test from 'node:test';
import { statePractice } from '../src/core/academy/state-practice.ts';

const topics = ['design', 'react', 'node', 'data'] as const;
type Subject = typeof topics[number];

test('state practice is reproducible, bounded and varied even when families rotate', () => {
  const prompts = new Set<string>();
  for (const topic of topics) {
    for (let family = 0; family < 4; family++) {
      const answers = new Set<string>();
      const columns = Array.from({length: 4}, () => new Set<number>());
      for (let i = 0; i < 256; i++) {
        const serial = 17 * (4 * i + family);
        const row = statePractice(topic, serial, family);
        assert.equal(row.topic, topic);
        assert.ok(row.prompt.length + row.answer.length < 1200);
        assert.doesNotMatch(row.prompt, /<\||\r|undefined|NaN/);
        assert.match(row.prompt, /"answers".*four integers in order/);
        const {answers: values} = JSON.parse(row.answer);
        assert.equal(row.answer, JSON.stringify({answers: values}));
        assert.ok(Array.isArray(values) && values.length === 4 && values.every(Number.isSafeInteger));
        values.forEach((n, index) => columns[index].add(n));
        prompts.add(row.prompt);
        answers.add(row.answer);
        assert.deepEqual(statePractice(topic, serial, family), row);
      }
      assert.ok(answers.size > 240);
      for (const column of columns) assert.ok(column.size >= 10);
    }
  }
  assert.ok(prompts.size > 4000);
});

// Reconstruct the task from the public prompt, without access to generator inputs.
function verify(topic: Subject, family: number, name: string, solve: (prompt: string) => number[]) {
  test(name, () => {
    for (let serial = 0; serial < 96; serial++) {
      const {prompt, answer} = statePractice(topic, serial, family);
      const expected = solve(prompt);
      assert.equal(expected.length, 4, prompt);
      assert.deepEqual(JSON.parse(answer).answers, expected, prompt);
    }
  });
}

function capture(prompt: string, pattern: RegExp) {
  const match = pattern.exec(prompt);
  assert.ok(match, prompt);
  return match[1];
}

function numbers(prompt: string, pattern: RegExp) {
  return Array.from(prompt.matchAll(pattern), match => Number(match[1]));
}

verify('design', 0, 'flex growth redistributes space when the tree hits its cap', prompt => {
  const [initial, gap, tree, cap, editor, wide, gutter, open] = numbers(prompt, /(\d+)px/g);
  const [a, b] = numbers(prompt, /flex:(\d+)/g);
  function grow(width: number, space: number, limit: number) {
    let left = tree, right = editor;
    const available = width - space;
    while (left + right < available) {
      if (left >= limit) {
        right += available - left - right;
      } else {
        left += a;
        right += b;
      }
    }
    assert.equal(left + right, available);
    return right;
  }
  return [grow(initial, gap, cap), grow(wide, gap, cap), grow(wide, gutter, cap), grow(open, gutter, Infinity)];
});

verify('design', 1, 'stepping uses the live duration until form reset restores the new default', prompt => {
  const at = Number(capture(prompt, /starts (\d+)/));
  const [min, max, step, initial, reset] = numbers(prompt, /"(\d+)"/g);
  const choices: number[] = [];
  for (let n = min; n <= max; n += step) choices.push(n);
  let index = choices.indexOf(initial);
  return prompt.split('\n').filter(line => line.includes('q.step')).map(line => {
    if (line.includes('booking.reset()')) index = choices.indexOf(reset);
    const count = Number(capture(line, /\((\d+)\)/));
    for (let i = 0; i < count; i++) {
      const next = index + (line.includes('stepUp') ? 1 : -1);
      if (choices[next] !== undefined) index = next;
    }
    return at + choices[index];
  });
});

verify('design', 2, 'map pin coordinates apply local scaling before translation and viewport offset', prompt => {
  const [offset, pin] = numbers(prompt, /(\d+)px/g);
  let x = Number(capture(prompt, /let x = (-?\d+)/)), scale = 1;
  return prompt.split('\n').filter(line => line.endsWith('paint();')).map(line => {
    const [delta, factor] = numbers(line, /(\d+)/g);
    if (line.startsWith('zoom')) {
      x += (delta - x) * (1 - factor);
      scale *= factor;
    } else {
      x += line.startsWith('x +=') ? delta : -delta;
    }
    return offset + pin * scale + x;
  });
});

verify('design', 3, 'notice height follows inherited unitless or computed line height', prompt => {
  const [lines, more] = numbers(prompt, /(\d+)(?: text)? lines/g);
  const [root, font, padding, large] = numbers(prompt, /(\d+)px/g);
  const factor = Number(capture(prompt, /line-height:([\d.]+)/));
  function height(size: number, visible: boolean, pad: number) {
    const inherited = prompt.includes('1.5em') ? size * factor : root * factor;
    return 2 * pad + lines * size * factor + (visible ? more * inherited : 0);
  }
  return [height(font, false, padding), height(font, true, padding), height(large, true, padding), height(large, false, root / 2)];
});

verify('react', 0, 'interval deadlines survive unchanged dependencies and restart on effect cleanup', prompt => {
  let frame = Number(capture(prompt, /useState\((\d+)\)/));
  const count = Number(capture(prompt, /% (\d+)/));
  const phases: number[][] = JSON.parse(capture(prompt, /are (\[\[.+]])\./));
  let time = 0, due = 0, interval = 0, step = 0;
  return phases.map(([ms, stride, elapsed]) => {
    if (ms !== interval || stride !== step) {
      interval = ms;
      step = stride;
      due = time + ms;
    }
    time += elapsed;
    while (due <= time) {
      frame = (frame + step) % count;
      due += interval;
    }
    return frame;
  });
});

verify('react', 1, 'the history cursor discards undone edits when a new edit is made', prompt => {
  const log = [Number(capture(prompt, /log:\[(\d+)]/))];
  const batches: Array<Array<number | string>> = JSON.parse(capture(prompt, /from (\[\[.+]]) in order/));
  let i = 0;
  return batches.map(batch => {
    for (const action of batch) {
      if (action === 'undo') i = Math.max(0, i - 1);
      else if (action === 'redo') i = Math.min(i + 1, log.length - 1);
      else {
        log.splice(i + 1, log.length, log[i] + Number(action));
        i++;
      }
    }
    return log[i];
  });
});

verify('react', 2, 'meter posts use the current render rate, live ref and queued bill updates', prompt => {
  let [rate, bill] = numbers(prompt, /useState\((\d+)\)/g);
  let pending = 0;
  return prompt.split('\n').filter(line => line.includes('post();')).map(line => {
    const snapshot = rate;
    const charges: number[] = [];
    for (const call of line.split('; ')) {
      const n = Number(/\d+/.exec(call)?.[0]);
      if (call.startsWith('log(')) pending += n;
      else if (call.startsWith('setRate(')) rate = call.includes('=>') ? rate + n : n;
      else {
        assert.ok(call.startsWith('post()'));
        charges.push(snapshot * pending);
        pending = 0;
      }
    }
    for (const amount of charges) bill += amount;
    return bill;
  });
});

verify('react', 3, 'track state follows mounted keys through moves, drops and insertions', prompt => {
  const initial = JSON.parse(capture(prompt, /const initial = (.+);/));
  const key = (id: string, index: number) => prompt.includes('key={id}') ? id : String(index);
  let keys: string[] = [], state = new Map<string, number>();
  function render(order: string) {
    keys = [...order].map(key);
    state = new Map(keys.map((k, i) => [k, state.get(k) ?? initial[order[i]]]));
  }
  let rows = 'ABC';
  render(rows);
  return prompt.split('\n').filter(line => /^\d\./.test(line)).map(line => {
    for (const op of line.matchAll(/(?:to |leaving |make )([ABC]{2,3})|([ABC]) by ([+-]\d+)/g)) {
      if (op[1]) {
        rows = op[1];
        render(rows);
      } else {
        const k = keys[rows.indexOf(op[2])];
        state.set(k, state.get(k)! + Number(op[3]));
      }
    }
    return state.get(keys[0])! + state.get(keys[1])!;
  });
});

verify('node', 0, 'the asset cache reads disk only for misses and promotes hits', prompt => {
  const sizes: number[] = JSON.parse(capture(prompt, /id are (\[.+])\./));
  const capacity = Number(capture(prompt, /cache.size > (\d+)/));
  const batches: number[][] = JSON.parse(capture(prompt, /grouped as (\[\[.+]])\./));
  const files = new Map<number, number>();
  let bytes = 0;
  return batches.map(batch => {
    for (const id of batch) {
      if (!files.delete(id)) bytes += sizes[id];
      files.set(id, sizes[id]);
      if (files.size > capacity) files.delete(files.keys().next().value!);
    }
    return bytes;
  });
});

verify('node', 1, 'finished and aborted responses release their memory exactly once', prompt => {
  const responses = new Map<string, EventEmitter>(), live = new Map<string, number>();
  return prompt.split('\n').filter(line => /^[A-G][+.]/.test(line)).map(line => {
    for (const event of line.split(' ')) {
      const id = event[0];
      if (event[1] === '+') {
        const res = new EventEmitter();
        responses.set(id, res);
        live.set(id, Number(event.slice(2)));
        for (const name of ['finish', 'close']) res.once(name, () => live.delete(id));
      } else {
        assert.ok(responses.get(id)!.emit(event.slice(2)));
      }
    }
    return [...live.values()].reduce((sum, n) => sum + n, 0);
  });
});

verify('node', 2, 'an actual Writable agrees on outstanding bytes across drain cycles', prompt => {
  const sizes: number[] = JSON.parse(capture(prompt, /const sizes = (\[.+]);/));
  const checkpoints: number[] = JSON.parse(capture(prompt, /counts (\[.+])\./));
  const highWaterMark = Number(capture(prompt, /highWaterMark: (\d+)/));
  let complete: () => void;
  const sink = new Writable({
    highWaterMark,
    write(chunk, encoding, done) { complete = done; },
  });
  function pump() {
    while (sizes.length) {
      if (!sink.write(Buffer.alloc(sizes.shift()!))) break;
    }
  }
  sink.on('drain', pump);
  pump();
  let done = 0;
  try {
    return checkpoints.map(n => {
      while (done < n) {
        complete();
        done++;
      }
      return sink.writableLength;
    });
  } finally {
    sink.destroy();
  }
});

verify('node', 3, 'bound callbacks restore actual AsyncLocalStorage contexts after nested work', prompt => {
  const [a, b] = numbers(prompt, /open\((\d+)\)/g);
  const store = new AsyncLocalStorage<{ticks: number}>();
  function work(n: number, child?: () => void) {
    store.getStore()!.ticks += n;
    child?.();
    return store.getStore()!.ticks;
  }
  const bind = (ticks: number) => store.run({ticks}, () => AsyncLocalStorage.bind(work));
  const calls: Record<string, typeof work> = {a: bind(a), b: bind(b), work};
  try {
    return Array.from(prompt.matchAll(/^([ab])\((\d+), \(\) => (\w+)\((\d+)\)\);/gm),
      ([, outer, n, inner, m]) => calls[outer](Number(n), () => calls[inner](Number(m))));
  } finally {
    store.disable();
  }
});

for (const [family, name] of ['trigger settlements', 'meter windows', 'recursive kits', 'cascading changes'].entries()) {
  verify('data', family, 'SQLite executes the printed SQL for ' + name, prompt => {
    const db = new DatabaseSync(':memory:');
    try {
      const sql = prompt.split('\n').slice(1, -1).join('\n');
      // Keep trigger bodies and multi-line CTEs together.
      const statements = sql.split(/(?<=;)\n(?=[A-Z])(?!END;)/);
      const results: number[] = [];
      for (const statement of statements) {
        if (/^(SELECT|WITH) /.test(statement)) {
          for (const row of db.prepare(statement).all()) {
            const [value] = Object.values(row);
            assert.ok(typeof value === 'number');
            results.push(value);
          }
        } else {
          db.exec(statement);
        }
      }
      return results;
    } finally {
      db.close();
    }
  });
}
