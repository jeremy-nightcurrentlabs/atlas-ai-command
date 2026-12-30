import assert from 'node:assert/strict';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import test from 'node:test';
import { compileFunction } from 'node:vm';
import { decisionLab } from '../src/core/academy/decision-labs.ts';

type Lab = ReturnType<typeof decisionLab>;
const topics = ['design', 'react', 'node', 'data'] as const;

function pair(raw: string): [string, string] {
  const tokens = JSON.parse(raw);
  assert.equal(raw, JSON.stringify(tokens));
  assert.ok(Array.isArray(tokens) && tokens.length === 2);
  for (const token of tokens) {
    assert.equal(typeof token, 'string');
    assert.match(token, /^(?:[a-zA-Z_]\w*|\d+|>=?)$/);
  }
  return [tokens[0], tokens[1]];
}

test('all 16 families vary their examples and supply compact, deterministic preference pairs', () => {
  for (const topic of topics) {
    for (let variant = 0; variant < 4; variant++) {
      const answers = new Set<string>(), inputs = new Set<string>();
      for (let serial = 0; serial < 256; serial++) {
        const lab = decisionLab(topic, serial, variant);
        assert.deepEqual(lab, decisionLab(topic, serial, variant));
        assert.equal(lab.topic, topic);
        const { prompt, answer, rejected } = lab;
        assert.ok(prompt.length + answer.length < 1100);
        assert.deepEqual(prompt.match(/__\d+__/g), ['__1__', '__2__']);
        assert.ok(prompt.includes(`Broken tokens ${rejected}\n`));
        assert.match(prompt, /^PASS /m);
        assert.match(prompt, /^FAIL /m);
        const [first, second] = pair(answer), [wrongFirst, wrongSecond] = pair(rejected);
        assert.notEqual(answer, rejected);
        assert.notEqual(first, wrongFirst);
        assert.notEqual(second, wrongSecond);
        answers.add(answer);
        inputs.add(Array.from(prompt.matchAll(/^FAIL (.+) got /gm), match => match[1]).join('\n'));
      }
      assert.ok(answers.size >= 8 && inputs.size >= 8, `${topic} family ${variant}`);
    }
  }
});

// Only the local exercise templates and their authored tokens are executed.
function javascript(source: string, bindings: Record<string, unknown> = {}) {
  const factory = compileFunction(`"use strict"; return (${source});`, Object.keys(bindings));
  return factory(...Object.values(bindings));
}

async function react(variant: number, source: string, args: unknown[]) {
  if (variant === 0) {
    let [zoom, steps] = args;
    const setZoom = (update: (prev: unknown) => unknown) => { zoom = update(zoom); };
    javascript(source, { setZoom })(steps);
    return zoom;
  }
  if (variant === 1) {
    let delay: number | null | undefined;
    const poll = async () => ({ status: args[0], retryMs: args[1] });
    const setDelay = (value: number | null) => { delay = value; };
    await javascript(source, { poll, setDelay })();
    return delay;
  }
  const render = javascript(source);
  if (variant === 2) return [render(args[0]), render(args[0])];
  return render(...args);
}

function sqlite(variant: number, sql: string, input: unknown[]) {
  const db = new DatabaseSync(':memory:');
  const insert = (statement: string, rows: unknown) => {
    const query = db.prepare(statement);
    for (const row of rows as SQLInputValue[][]) query.run(...row);
  };
  try {
    switch (variant) {
      case 0:
        db.exec('CREATE TABLE alerts(id INTEGER PRIMARY KEY)');
        insert('INSERT INTO alerts VALUES (?)', input.map(id => [id]));
        return db.prepare(sql).all().map(row => row.id);
      case 1:
        db.exec('CREATE TABLE readings(station PRIMARY KEY, record, sample)');
        insert('INSERT INTO readings VALUES (?,?,?)', input);
        break;
      case 2:
        db.exec('CREATE TABLE parcels(aisle, kg)');
        insert('INSERT INTO parcels VALUES (?,?)', input);
        break;
      case 3:
        db.exec('CREATE TABLE products(id, retail, trade); CREATE TABLE prices(plan, currency, cents)');
        insert('INSERT INTO products VALUES (?,?,?)', input[0]);
        insert('INSERT INTO prices VALUES (?,?,?)', input[1]);
        break;
    }
    return db.prepare(sql).all().map(row => Object.values(row));
  } finally {
    db.close();
  }
}

async function verify({ topic, prompt, answer, rejected }: Lab, variant: number) {
  const [, code, , ...lines] = prompt.split('\n');
  const cases = lines.slice(0, -1).map(line => {
    const [input, output] = line.slice(5).split(' got ');
    const [observed, expected] = output.split(' expected ');
    assert.equal(line.slice(0, 5), expected === undefined ? 'PASS ' : 'FAIL ');
    if (expected !== undefined) assert.notDeepEqual(JSON.parse(observed), JSON.parse(expected));
    return { input, observed: JSON.parse(observed), expected: JSON.parse(expected ?? observed) };
  });
  const run = async (first: string, second: string) => {
    const source = code.replace('__1__', first).replace('__2__', second);
    return Promise.all(cases.map(({ input }) => {
      // Recreate props, queues and database rows for each patch.
      const args = JSON.parse(input);
      if (topic === 'data') return sqlite(variant, source, args);
      if (topic === 'react') return react(variant, source, args);
      return javascript(source)(...args);
    }));
  };
  const [first, second] = pair(answer), [wrongFirst, wrongSecond] = pair(rejected);
  const expected = cases.map(c => c.expected);
  assert.deepEqual(await run(wrongFirst, wrongSecond), cases.map(c => c.observed), prompt);
  assert.deepEqual(await run(first, second), expected, prompt);
  assert.notDeepEqual(await run(first, wrongSecond), expected, prompt);
  assert.notDeepEqual(await run(wrongFirst, second), expected, prompt);
}

for (const topic of topics) {
  test(`${topic} evidence replays exactly and both edits are necessary`, async () => {
    for (let variant = 0; variant < 4; variant++) {
      for (let serial = 0; serial < 72; serial++) await verify(decisionLab(topic, serial, variant), variant);
    }
  });
}
