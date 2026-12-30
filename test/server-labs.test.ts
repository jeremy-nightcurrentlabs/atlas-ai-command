import assert from 'node:assert/strict';
import { DatabaseSync, type SQLInputValue, type StatementSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { compileFunction } from 'node:vm';
import { serverLab } from '../src/core/academy/server-labs.ts';

const cycle = 11;

// Compile only the JS references authored in server-labs.ts. No external source or model responses.
function reference(serial: number, bindings: Record<string, unknown> = {}) {
  const { answer } = serverLab('node', serial);
  const factory = compileFunction(`"use strict"; return ${answer}`, Object.keys(bindings));
  return factory(...Object.values(bindings));
}

function database(t: TestContext, schema: string) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(schema);
  return db;
}

function sql(serial: number) {
  return serverLab('data', serial).answer;
}

function rows(statement: StatementSync, ...params: SQLInputValue[]) {
  return statement.all(...params).map(row => ({ ...row }));
}

function response(sent: unknown[] = []) {
  const initial = sent.length;
  let status = 200;
  return {
    sent,
    get headersSent() { return sent.length > initial; },
    status(code: number) { status = code; return this; },
    json(body: unknown) { sent.push([status, body]); },
    end() { sent.push([status]); },
  };
}

test('both rotations are deterministic, compact and change the requested work and answers', () => {
  for (const topic of ['node', 'data'] as const) {
    const prompts = new Set<string>();
    const answers = new Set<string>();
    for (let serial = 0; serial < cycle * 50; serial++) {
      const lab = serverLab(topic, serial);
      const { prompt, answer } = lab;
      const pair = prompt + answer;
      assert.deepEqual(lab, serverLab(topic, serial));
      assert.ok(prompt.trim() && answer.trim());
      assert.ok(pair.length < 1500 && Buffer.byteLength(pair) < 1024);
      assert.doesNotMatch(pair, /<\||\|>|<\/?s>|\[\/?INST\]/i);
      if (serial < cycle * 12) {
        prompts.add(prompt);
        answers.add(answer);
      }
      if (topic === 'node') compileFunction(`"use strict"; return ${answer}`);
    }
    assert.equal(prompts.size, cycle * 12);
    assert.equal(answers.size, cycle * 12);
  }
});

test('GET scopes reads, projects public fields and forwards rejected lookups once', async () => {
  const req = { auth: { teamId: 8 }, params: { id: '5' }, query: { teamId: 1 } };
  const failure = new Error('database offline');
  const forwarded: unknown[] = [];
  const next = (err: unknown) => forwarded.push(err);
  const sent: unknown[] = [];
  const get = reference(0, {
    async read(...args: unknown[]) {
      assert.deepEqual(args, [8, '5']);
      return { id: 5, title: 'Delay', privateNote: 'omit', updatedAt: 2 };
    },
  });
  await get(req, response(sent), next);
  await reference(0, { read: async () => null })(req, response(sent), next);
  await reference(0, { read: async () => { throw failure; } })(req, response(sent), next);
  assert.deepEqual(sent, [[200, { id: 5, title: 'Delay' }], [404]]);
  assert.deepEqual(forwarded, [failure]);
});

test('page parsing distinguishes an omitted page from a malformed or out-of-range page', () => {
  for (const [serial, start, limit] of [[1, 1, 10], [cycle + 1, 0, 11]]) {
    const page = reference(serial);
    assert.deepEqual(page({}), { limit, offset: 0 });
    assert.deepEqual(page({ page: String(start) }), { limit, offset: 0 });
    assert.deepEqual(page({ page: String(start + 999) }), { limit, offset: 999 * limit });
    for (const value of [null, 1, ['1'], '', '01', ' 1', '1\n', '1.2', '1e2', '3x', '+1', String(start - 1), String(start + 1000)]) {
      assert.equal(page({ page: value }), null);
    }
  }
});

test('DELETE denies before storage, hides foreign rows and propagates storage errors', async () => {
  const calls: unknown[] = [];
  const remove = reference(2, {
    async deleteOne(team: number, id: string) {
      calls.push([team, id]);
      return team === 5;
    },
  });
  const sent: unknown[] = [];
  const req = { params: { id: '7' }, body: { teamId: 5, role: 'admin' } };
  await remove(req, response(sent));
  await remove({ ...req, auth: { teamId: 5, role: 'reader' } }, response(sent));
  await remove({ ...req, auth: { teamId: 6, role: 'admin' } }, response(sent));
  await remove({ ...req, auth: req.body }, response(sent));
  const fail = reference(2, { deleteOne: async () => { throw new Error('offline'); } });
  await assert.rejects(fail({ ...req, auth: req.body }, response(sent)), /offline/);
  assert.deepEqual(calls, [[6, '7'], [5, '7']]);
  assert.deepEqual(sent, [[401], [403], [404], [204]]);
});

test('PATCH trims before checking length, ignores extra fields and never writes invalid input', async () => {
  const calls: unknown[] = [];
  const patch = reference(cycle + 3, {
    async update(...args: unknown[]) {
      calls.push(args);
      return calls.length === 1 ? { id: 1 } : null;
    },
  });
  const sent: unknown[] = [];
  const req = { auth: { orgId: 3 }, params: { id: '1' } };
  const name = 'x'.repeat(44);
  for (const body of [undefined, { name: 5 }, { name: '  ' }, { name: name + 'x' }]) await patch({ ...req, body }, response(sent));
  await patch({ ...req, body: { name: ' ' + name, orgId: 8, admin: true } }, response(sent));
  await patch({ ...req, body: { name: ' last ' } }, response(sent));
  assert.deepEqual(calls, [[3, '1', { name }], [3, '1', { name: 'last' }]]);
  assert.deepEqual(sent, [[422], [422], [422], [422], [200, { id: 1 }], [404]]);
});

test('reserve is atomic even if the hold insert fails after a successful decrement', t => {
  const db = database(t, `
    CREATE TABLE stock(id INTEGER PRIMARY KEY, available INTEGER);
    CREATE TABLE holds(item INTEGER UNIQUE, qty INTEGER);
    INSERT INTO stock VALUES(1,8),(2,5);`);
  const reserve = reference(cycle + 4);
  reserve(db, 1, 3);
  assert.throws(() => reserve(db, 1, 1), /UNIQUE/);
  assert.throws(() => reserve(db, 2, 5), /unavailable/);
  assert.throws(() => reserve(db, 9, 2), /unavailable/);
  assert.equal(db.isTransaction, false);
  reserve(db, 2, 4);
  assert.deepEqual(rows(db.prepare('SELECT * FROM stock ORDER BY id')), [{ id: 1, available: 5 }, { id: 2, available: 1 }]);
  assert.deepEqual(rows(db.prepare('SELECT * FROM holds ORDER BY item')), [{ item: 1, qty: 3 }, { item: 2, qty: 4 }]);
});

test('client and Express list handler agree on escaped cursors, overfetch and the last full page', async () => {
  const list = reference(5);
  const cursor = 'a+/&= ?';
  for (const count of [0, 9, 10, 11]) {
    const items = Array.from({ length: count }, (_, i) => ({ id: i + 1 }));
    const route = reference(6, {
      async scan(...args: unknown[]) {
        assert.deepEqual(args, [4, cursor, 11]);
        return items;
      },
    });
    const result = await list(async (path: string) => {
      assert.equal(path, '/tickets?limit=10&after=a%2B%2F%26%3D%20%3F');
      const res = response();
      await route({ auth: { teamId: 4 }, query: { after: new URLSearchParams(path.split('?')[1]).get('after') } }, res);
      assert.equal(res.sent.length, 1);
      const [status, body] = res.sent[0] as [number, unknown];
      return { ok: status === 200, status, json: async () => body };
    }, cursor);
    assert.deepEqual(result, { items: items.slice(0, 10), next: count > 10 ? '10' : null });
  }
  await assert.rejects(list(async () => ({ ok: false, status: 503, json: () => assert.fail('parsed error') }), ''), /HTTP 503/);
  for (const body of [null, [], { items: [] }, { items: {}, next: null }, { items: [], next: 3 }]) {
    await assert.rejects(list(async () => ({ ok: true, json: async () => body }), ''), TypeError);
  }
});

test('batch reads cap distinct inputs, preserve order and respect parallel or fail-fast sequential execution', async () => {
  const started: string[] = [];
  const gate = Promise.withResolvers<string>();
  const parallel = reference(7, {
    async load(team: number, id: string) {
      assert.equal(team, 2);
      started.push(id);
      return id === 'a' ? gate.promise : id;
    },
  });
  const pending = parallel(2, ['a', 'a', 'b', 'c']);
  assert.deepEqual(started, ['a', 'b']);
  gate.resolve('first');
  assert.deepEqual(await pending, ['first', 'b']);
  const calls: string[] = [];
  const sequential = reference(cycle + 7, {
    async load(_team: number, id: string) {
      calls.push(id);
      if (id === 'b') throw new Error('failed');
      return id;
    },
  });
  await assert.rejects(sequential(2, ['a', 'a', 'b', 'c']), /failed/);
  assert.deepEqual(calls, ['a', 'b']);
});

test('authored regression tests pass fixed APIs and fail for spoofed scope or a skipped tie', async () => {
  const run = (serial: number, api: object) => reference(serial, {
    test: (_name: string, body: () => Promise<void>) => body(), assert, api,
  });
  function deletion(trustBody: boolean) {
    let exists = true;
    return {
      async remove(id: number, auth: { teamId: number; role: string }, body: { teamId?: number }) {
        const tenant = trustBody ? body.teamId ?? auth.teamId : auth.teamId;
        if (tenant !== 20 || auth.role !== 'admin' || id !== 60 || !exists) return 404;
        exists = false;
        return 204;
      },
    };
  }
  await run(8, deletion(false));
  await assert.rejects(run(8, deletion(true)), assert.AssertionError);
  function pages(skip: boolean) {
    return {
      async list(after?: string) {
        if (after === undefined) return { items: [{ id: 102 }, { id: 101 }], next: '101' };
        assert.equal(after, '101');
        return { items: skip ? [] : [{ id: 100 }], next: null };
      },
    };
  }
  await run(9, pages(false));
  await assert.rejects(run(9, pages(true)), assert.AssertionError);
});

test('Express error middleware redacts internal details and delegates after headers', () => {
  const onError = reference(10);
  assert.equal(onError.length, 4);
  const duplicate = Object.assign(new Error('private'), { code: 'DUPLICATE' });
  const res = response();
  const forwarded: unknown[] = [];
  const next = (error: unknown) => forwarded.push(error);
  onError(duplicate, {}, res, next);
  onError(duplicate, {}, res, next);
  const unknown = response();
  onError(new Error('private'), {}, unknown, next);
  assert.deepEqual(res.sent, [[409, { error: 'tickets_duplicate' }]]);
  assert.deepEqual(forwarded, [duplicate]);
  assert.deepEqual(unknown.sent, [[500, { error: 'internal' }]]);
});

test('LEFT JOIN counts only matching tickets and preserves empty projects in the selected tenant', t => {
  const db = database(t, `
    CREATE TABLE projects(team,id,PRIMARY KEY(team,id));
    CREATE TABLE tickets(team,project,state,priority);
    INSERT INTO projects VALUES(2,1),(2,2),(2,3),(1,1);
    INSERT INTO tickets VALUES(2,1,'open',1),(2,1,'open',2),(1,1,'open',2),
      (2,2,'closed',3),(2,2,'open',0),(2,2,'blocked',2);`);
  assert.deepEqual(rows(db.prepare(sql(0)), 2), [{ id: 1, n: 2 }, { id: 2, n: 0 }, { id: 3, n: 0 }]);
  assert.deepEqual(rows(db.prepare(sql(cycle)), 2), [{ id: 1, n: 0 }, { id: 2, n: 1 }, { id: 3, n: 0 }]);
});

test('keyset pagination walks ties in either direction, excluding the cursor and other teams', t => {
  const db = database(t, `
    CREATE TABLE feed(team,id,ts,title);
    INSERT INTO feed VALUES(1,100,4,'other'),(1,101,6,'other');`);
  const feed = Array.from({ length: 31 }, (_, id) => ({ id, ts: Math.floor(id / 3), title: String(id) }));
  for (const row of feed) db.prepare('INSERT INTO feed VALUES(2,?,?,?)').run(row.id, row.ts, row.title);
  assert.deepEqual(rows(db.prepare(sql(1)), 2, 5, 16), feed.slice(6, 16).reverse());
  assert.deepEqual(rows(db.prepare(sql(cycle + 1)), 2, 5, 16), feed.slice(17, 28));
});

test('per-device rank discards bad readings first and breaks time ties by id', t => {
  const db = database(t, `
    CREATE TABLE readings(device,ts,id,value,quality);
    INSERT INTO readings VALUES('a',8,1,9,2),('a',8,2,0,3),('a',9,3,NULL,5),('a',10,4,7,0),
      ('b',1,5,12,2),('b',2,6,14,1);`);
  const a = { device: 'a', ts: 8, id: 2, value: 0 };
  assert.deepEqual(rows(db.prepare(sql(2))), [a, { device: 'b', ts: 2, id: 6, value: 14 }]);
  assert.deepEqual(rows(db.prepare(sql(cycle + 2))), [
    a, { device: 'a', ts: 8, id: 1, value: 9 }, { device: 'b', ts: 1, id: 5, value: 12 },
  ]);
});

test('duplicate audit normalizes live contacts inside each team and drops empty keys', t => {
  const db = database(t, `
    CREATE TABLE contacts(team,email,deleted);
    INSERT INTO contacts VALUES(1,' A@X ',0),(1,'a@x',0),(1,'a@x',1),(2,'a@x',0),
      (1,'',0),(1,' ',0),(1,NULL,0),(1,NULL,0),(2,'B',0),(2,'b',0),(2,' b',0);`);
  assert.deepEqual(rows(db.prepare(sql(3))), [{ team: 2, k: 'b', n: 3 }, { team: 1, k: 'a@x', n: 2 }]);
});

test('anti-join handles NULL ids, unsuccessful attempts and the exact time boundary', t => {
  const db = database(t, `
    CREATE TABLE users(id PRIMARY KEY,active);
    CREATE TABLE deliveries(user_id,channel,ts,ok);
    INSERT INTO users VALUES(1,1),(2,1),(3,1),(4,1),(5,0),(6,1);
    INSERT INTO deliveries VALUES(NULL,'email',50000,1),(1,'email',14000,1),(2,'email',13999,1),
      (3,'email',50000,0),(4,'sms',50000,1);`);
  assert.deepEqual(rows(db.prepare(sql(4)), 50000), [{ id: 2 }, { id: 3 }, { id: 4 }, { id: 6 }]);
});

test('independent payment and refund totals retain equal amounts and orders with missing children', t => {
  const db = database(t, `
    CREATE TABLE orders(id PRIMARY KEY,team);
    CREATE TABLE payments(order_id,cents);
    CREATE TABLE refunds(order_id,cents);
    INSERT INTO orders VALUES(1,10),(2,10),(3,10),(4,10),(5,11);
    INSERT INTO payments VALUES(1,50),(1,50),(4,75),(5,300);
    INSERT INTO refunds VALUES(1,10),(1,15),(3,20);`);
  assert.deepEqual(rows(db.prepare(sql(5)), 10), [{ id: 1, net: 75 }, { id: 4, net: 75 }, { id: 2, net: 0 }, { id: 3, net: -20 }]);
});

test('optimistic update guards length, tenant, archive flag and revision in one statement', t => {
  const db = database(t, `
    CREATE TABLE docs(team,id,rev,title,archived,PRIMARY KEY(team,id));
    INSERT INTO docs VALUES(1,2,3,'one',0),(2,2,3,'two',0),(1,3,3,'hidden',1);`);
  const patch = db.prepare(sql(6));
  assert.deepEqual(rows(patch, '12345678901', 1, 2, 3), []);
  assert.deepEqual(rows(patch, 'no', 1, 3, 3), []);
  assert.deepEqual(rows(patch, '1234567890', 1, 2, 3), [{ id: 2, rev: 4 }]);
  assert.deepEqual(rows(patch, 'stale', 1, 2, 3), []);
  assert.deepEqual(rows(db.prepare('SELECT title FROM docs ORDER BY team,id')), [{ title: '1234567890' }, { title: 'hidden' }, { title: 'two' }]);
});

test('catalog import rejects invalid data and protects equal revisions, newer rows and pinned rows', t => {
  const db = database(t, `
    CREATE TABLE catalog(team,sku,rev,price,pinned DEFAULT 0,PRIMARY KEY(team,sku));
    INSERT INTO catalog VALUES(2,'x',1,90,1);`);
  const upsert = db.prepare(sql(7));
  for (const value of [-1, 1.5, 1001, null]) assert.equal(upsert.run(1, 'x', 1, value).changes, 0);
  assert.equal(upsert.run(1, 'x', 1, 0).changes, 1);
  assert.equal(upsert.run(1, 'x', 3, 1000).changes, 1);
  for (const [team, rev, price] of [[1, 2, 20], [1, 3, 10], [1, 4, -1], [2, 4, 50]]) {
    assert.equal(upsert.run(team, 'x', rev, price).changes, 0);
  }
  assert.deepEqual(rows(db.prepare('SELECT rev,price FROM catalog ORDER BY team')), [{ rev: 3, price: 1000 }, { rev: 1, price: 90 }]);
});

test('dashboard assertion rejects empty, missing, duplicate, extra and incorrect result rows', t => {
  const db = database(t, 'CREATE TABLE totals(team,project,n); INSERT INTO totals VALUES(6,7,2);');
  const check = db.prepare(sql(8));
  assert.deepEqual(rows(check), [{ ok: 0 }]);
  db.exec('INSERT INTO totals VALUES(5,7,1);');
  assert.deepEqual(rows(check), [{ ok: 0 }]);
  for (const [project, n, ok] of [[7, 1, 0], [8, null, 0], [8, 1, 0], [8, 0, 1]]) {
    db.exec('DELETE FROM totals WHERE team=5; INSERT INTO totals VALUES(5,7,1);');
    db.prepare('INSERT INTO totals VALUES(5,?,?)').run(project, n);
    assert.deepEqual(rows(check), [{ ok }]);
  }
  db.exec('INSERT INTO totals VALUES(5,9,0);');
  assert.deepEqual(rows(check), [{ ok: 0 }]);
});

test('partial unique index allows other tenants, blanks and reuse after archival', t => {
  const db = database(t, 'CREATE TABLE pages(team NOT NULL,slug TEXT,archived INTEGER);');
  db.exec(sql(9));
  db.exec(`INSERT INTO pages VALUES(1,' Home ',0),(2,'home',0),(1,'Home',1),
    (1,'',0),(1,'   ',0),(1,NULL,0),(1,NULL,0);`);
  assert.throws(() => db.exec("INSERT INTO pages VALUES(1,'home',0)"), /UNIQUE/);
  db.exec("UPDATE pages SET archived=1 WHERE team=1; INSERT INTO pages VALUES(1,'home',0);");
});

test('quota migration rolls back both writes on either constraint violation and commits eligible rows together', t => {
  const db = database(t, `
    CREATE TABLE quotas(id PRIMARY KEY,tier,units INTEGER NOT NULL CHECK(units>=0));
    CREATE TABLE adjustments(id PRIMARY KEY,delta INTEGER);
    INSERT INTO quotas VALUES(1,'trial',11),(2,'trial',9),(3,'basic',5);`);
  const migrate = () => db.exec(sql(10));
  const balances = db.prepare('SELECT units FROM quotas ORDER BY id');
  const log = db.prepare('SELECT * FROM adjustments ORDER BY id');
  assert.throws(migrate, /CHECK/);
  assert.equal(db.isTransaction, false);
  assert.deepEqual(rows(balances), [{ units: 11 }, { units: 9 }, { units: 5 }]);
  assert.deepEqual(rows(log), []);
  db.exec('UPDATE quotas SET units=10 WHERE id=2; INSERT INTO adjustments VALUES(2,7);');
  assert.throws(migrate, /UNIQUE/);
  assert.equal(db.isTransaction, false);
  assert.deepEqual(rows(log), [{ id: 2, delta: 7 }]);
  db.exec('DELETE FROM adjustments;');
  migrate();
  assert.equal(db.isTransaction, false);
  assert.deepEqual(rows(balances), [{ units: 1 }, { units: 0 }, { units: 5 }]);
  assert.deepEqual(rows(log), [{ id: 1, delta: -10 }, { id: 2, delta: -10 }]);
});
