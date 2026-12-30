type Lab = { prompt: string; answer: string };

const tasksPerTopic = 11;
const resources = [
  ['tickets', 'title'],
  ['projects', 'name'],
  ['assets', 'label'],
  ['reports', 'summary'],
  ['invoices', 'memo'],
] as const;

function nodeLab(task: number, variant: number): Lab {
  const [resource, field] = resources[variant % resources.length];
  const scope = ['teamId', 'orgId', 'workspaceId'][variant % 3];
  const role = ['admin', 'editor', 'manager', 'owner'][variant % 4];
  const limit = 10 + (variant % 41);
  const alternate = variant % 2 === 1;

  switch (task) {
    case 0: {
      const fields = alternate ? `id, ${field}, updatedAt` : `id, ${field}`;
      return {
        prompt: `Patch this Express 4 GET /${resource}/:id handler. It leaks private columns, misses rejections and ignores tenant scope.
function get(req,res,next) { read(req.params.id).then(row => res.json(row)) }
Replace it with an async JS function. Await read(req.auth.${scope}, req.params.id). End with 404 for null, otherwise send JSON with only ${fields}. Forward errors once.`,
        answer: `async function get(req, res, next) {
  try {
    const row = await read(req.auth.${scope}, req.params.id);
    if (!row) return res.status(404).end();
    const { ${fields} } = row;
    return res.json({ ${fields} });
  } catch (err) {
    return next(err);
  }
}`,
      };
    }

    case 1: {
      const start = alternate ? 0 : 1;
      const last = start + 999;
      return {
        prompt: `An Express list route uses parseInt(query.page) || 1 and accepts '3x'. Write JS page(query) returning {limit, offset} for ${limit} rows per page. Pages run from ${start} through ${last}. Default to ${start} only for undefined. Otherwise require a decimal string without signs, padding or leading zeros (except '0' itself). Return null on invalid input, including repeated query parameters parsed as arrays.`,
        answer: `function page(query) {
  const raw = query.page === undefined ? '${start}' : query.page;
  if (typeof raw !== 'string' || !/^(0|[1-9][0-9]*)$/.test(raw)) return null;
  const n = Number(raw);
  if (n < ${start} || n > ${last}) return null;
  return { limit: ${limit}, offset: ${alternate ? 'n' : '(n - 1)'} * ${limit} };
}`,
      };
    }

    case 2:
      return {
        prompt: `Write Express 5 JS remove(req,res) for DELETE /${resource}/:id. req.auth is absent (401) or a verified {${scope}, role}. Require role '${role}' (403 otherwise). Never trust the tenant in the request body. Await deleteOne(tenant, id) which returns false for missing and foreign rows (404). Send 204 on success. All responses are empty. Let Express handle rejections.`,
        answer: `async function remove(req, res) {
  const user = req.auth;
  if (!user) return res.status(401).end();
  if (user.role !== '${role}') return res.status(403).end();
  const removed = await deleteOne(user.${scope}, req.params.id);
  return res.status(removed ? 204 : 404).end();
}`,
      };

    case 3: {
      const max = limit * 4;
      return {
        prompt: `Fix mass assignment in an authenticated Express 5 PATCH /${resource}/:id route that passes req.body straight to update(). Write JS patch(req,res). Accept only a string ${field}, trim it and require 1–${max} UTF-16 units. End with 422 on invalid or absent input. Ignore extra fields. Await update(req.auth.${scope}, req.params.id, changes). Send the returned public object as JSON or end with 404 for null.`,
        answer: `async function patch(req, res) {
  const value = req.body?.${field};
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text || text.length > ${max}) return res.status(422).end();
  const row = await update(req.auth.${scope}, req.params.id, { ${field}: text });
  if (!row) return res.status(404).end();
  return res.json(row);
}`,
      };
    }

    case 4: {
      const buffer = variant % 31;
      return {
        prompt: `A failed hold leaves stock depleted. Write JS reserve(db,id,n) for an idle node:sqlite DatabaseSync. stock(id PRIMARY KEY, available) and holds(item,qty) use integers. n is validated positive. In one immediate transaction subtract n only if at least ${buffer} units would remain. Throw Error('unavailable') if no row changed. Insert the hold and commit. Roll back any active transaction on failure and rethrow.`,
        answer: `function reserve(db, id, n) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const sql = 'UPDATE stock SET available=available-? WHERE id=? AND available>=?';
    if (!db.prepare(sql).run(n, id, n + ${buffer}).changes) throw Error('unavailable');
    db.prepare('INSERT INTO holds(item,qty) VALUES(?,?)').run(id, n);
    db.exec('COMMIT');
  } catch (err) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw err;
  }
}`,
      };
    }

    case 5:
      return {
        prompt: `The JS client assumes every HTTP response is an array. Write async list(request,cursor) using the supplied fetch-like request. GET /${resource}?limit=${limit}&after= followed by the encodeURIComponent-escaped cursor string. On !ok throw Error('HTTP ' + status) before parsing. Return the JSON object only if items is an array and next is a string or null. Throw TypeError on a bad shape.`,
        answer: `async function list(request, cursor) {
  const res = await request('/${resource}?limit=${limit}&after=' + encodeURIComponent(cursor));
  if (!res.ok) throw Error('HTTP ' + res.status);
  const data = await res.json();
  if (!Array.isArray(data?.items) || !(data.next === null || typeof data.next === 'string')) {
    throw new TypeError('Invalid page');
  }
  return data;
}`,
      };

    case 6:
      return {
        prompt: `GET /${resource} sets next on every full page, causing a phantom last page. Write an Express 5 JS handler list(req,res). Await scan(req.auth.${scope}, req.query.after, count) for ordered public rows strictly after the validated cursor. Return JSON {items,next} with at most ${limit} rows. Fetch one extra to detect more. Only then set next to the last returned id as a string, otherwise null.`,
        answer: `async function list(req, res) {
  const rows = await scan(req.auth.${scope}, req.query.after, ${limit + 1});
  const items = rows.slice(0, ${limit});
  const next = rows.length > ${limit} ? String(items.at(-1).id) : null;
  return res.json({ items, next });
}`,
      };

    case 7: {
      const batch = 2 + (variant % 9);
      const load = alternate
        ? `const out = [];
  for (const id of selected) out.push(await load(tenant, id));
  return out;`
        : 'return Promise.all(selected.map(id => load(tenant, id)));';
      return {
        prompt: `Fix this Node JS ${resource} batch reader. forEach returns too soon and drops errors.
async function batch(tenant,ids) { const out=[]; ids.forEach(async id=>out.push(await load(tenant,id))); return out }
Process the first ${batch} distinct string IDs in first-seen order. ${alternate ? 'Load sequentially and stop on first failure.' : 'Start all selected loads in parallel.'} Return results in input order and propagate rejection.`,
        answer: `async function batch(tenant, ids) {
  const selected = [...new Set(ids)].slice(0, ${batch});
  ${load}
}`,
      };
    }

    case 8: {
      const owner = 20 + (variant % 97);
      const id = 3 * owner;
      return {
        prompt: `Write one Node JS regression test with supplied test and strict assert for DELETE /${resource}/:id. The fixture has row ${id} in tenant ${owner}. api.remove(id, auth, body) resolves to an HTTP status. With role '${role}', try from tenant ${owner + 1} spoofing ${scope} in the body (expect 404), then delete as the rightful tenant to prove the row survived (204). auth contains ${scope} and role.`,
        answer: `test('a body cannot override tenant scope', async () => {
  const role = '${role}';
  const status = await api.remove(${id}, { ${scope}: ${owner + 1}, role }, { ${scope}: ${owner} });
  assert.equal(status, 404);
  assert.equal(await api.remove(${id}, { ${scope}: ${owner}, role }, {}), 204);
});`,
      };
    }

    case 9: {
      const base = 100 + (variant % 137);
      const [first, last] = alternate ? [base, base + 2] : [base + 2, base];
      return {
        prompt: `Write a Node JS regression test for a cursor skipping tied rows. api.list(after) returns a promise of {items,next} for /${resource}, page size 2. Omit after initially, then pass the returned cursor. Only IDs ${base}, ${base + 1}, ${base + 2} exist, all tied on time. Expect numeric IDs ${alternate ? 'ascending' : 'descending'}, next as the last visible ID string or null at the end. Use supplied test and strict assert to check both pages. Each item has only id.`,
        answer: `test('tied timestamps span both pages', async () => {
  const page = await api.list();
  assert.deepEqual(page, { items: [{ id: ${first} }, { id: ${base + 1} }], next: '${base + 1}' });
  assert.deepEqual(await api.list(page.next), { items: [{ id: ${last} }], next: null });
});`,
      };
    }

    default: {
      const [code, status] = ([['DUPLICATE', 409], ['INVALID', 422], ['GONE', 410], ['BUSY', 503]] as const)[variant % 4];
      return {
        prompt: `Patch this Express error middleware for /${resource}. It leaks internals and sometimes writes twice.
function onError(err,req,res,next) { res.status(500).json(err) }
Return next(err) if headers were sent. Otherwise map err.code '${code}' to ${status} with JSON {error:'${resource}_${code.toLowerCase()}'}. Use 500 and {error:'internal'} for all other errors. Give the complete JS function.`,
        answer: `function onError(err, req, res, next) {
  if (res.headersSent) return next(err);
  if (err.code === '${code}') return res.status(${status}).json({ error: '${resource}_${code.toLowerCase()}' });
  return res.status(500).json({ error: 'internal' });
}`,
      };
    }
  }
}

function dataLab(task: number, variant: number): Lab {
  const direction = variant % 2 ? 'ASC' : 'DESC';
  const limit = 10 + (variant % 41);
  const threshold = 1 + (variant % 5);
  const state = ['open', 'blocked', 'pending', 'closed'][variant % 4];

  switch (task) {
    case 0:
      return {
        prompt: `Fix a SQLite dashboard. Filtering tickets in WHERE loses empty projects, and project IDs repeat across teams. projects(team,id) has a composite key. tickets(team,project,state,priority) has one row per ticket. For team ? return every project id and count n of '${state}' tickets with priority >= ${threshold}, including zero. Sort by id ascending. Give one query.`,
        answer: `SELECT p.id, COUNT(t.project) AS n
FROM projects p LEFT JOIN tickets t
  ON t.team=p.team AND t.project=p.id
  AND t.state='${state}' AND t.priority>=${threshold}
WHERE p.team=?
GROUP BY p.id ORDER BY p.id;`,
      };

    case 1:
      return {
        prompt: `SQLite feed(team,id,ts,title) has integer timestamps and unique integer IDs. A timestamp-only cursor skips ties. Return id, ts, title for one team strictly after the cursor in (ts ${direction}, id ${direction}) order, at most ${limit} rows. Bind team, cursor timestamp, cursor id in that order. Write the keyset query without OFFSET.`,
        answer: `SELECT id, ts, title FROM feed
WHERE team=? AND (ts,id) ${direction === 'ASC' ? '>' : '<'} (?,?)
ORDER BY ts ${direction}, id ${direction} LIMIT ${limit};`,
      };

    case 2: {
      const count = 1 + (variant % 3);
      return {
        prompt: `SQLite readings(device,ts,id,value,quality) has integer ts and unique integer id. Write a query for the most recent usable readings per device, at most ${count} per device. Require a non-NULL value and quality >= ${threshold} before ranking. Return device, ts, id, value. Order by device ascending, then newest first with higher id winning ties.`,
        answer: `WITH ranked AS (
  SELECT *, ROW_NUMBER() OVER (PARTITION BY device ORDER BY ts DESC, id DESC) AS rn
  FROM readings WHERE value IS NOT NULL AND quality>=${threshold}
)
SELECT device, ts, id, value FROM ranked WHERE rn<=${count}
ORDER BY device, ts DESC, id DESC;`,
      };
    }

    case 3: {
      const column = ['email', 'handle', 'alias', 'badge'][variant % 4];
      return {
        prompt: `Write a SQLite import audit for contacts(team,${column},deleted). All text is ASCII. Within each team, find ${column} values repeated at least ${threshold + 1} times among deleted=0 rows. Ignore NULL and space-only strings. Strip outer spaces and fold to lowercase before grouping. Return team, normalized value k, count n. Order by n descending, then team and k ascending.`,
        answer: `SELECT team, lower(trim(${column})) AS k, COUNT(*) AS n
FROM contacts
WHERE deleted=0 AND trim(${column})<>''
GROUP BY team, lower(trim(${column}))
HAVING COUNT(*)>=${threshold + 1}
ORDER BY n DESC, team, k;`,
      };
    }

    case 4: {
      const channel = ['email', 'sms', 'push'][variant % 3];
      return {
        prompt: `Patch a SQLite reminder job. NOT IN stops returning users when deliveries.user_id contains NULL. users(id PRIMARY KEY,active) and deliveries(user_id,channel,ts,ok) use Unix seconds. Return active=1 user ids with no successful (ok=1) ${channel} delivery in the last ${limit} hours. Bind current time once as ?. Include the exact cutoff as recent. No future deliveries exist. Sort by id.`,
        answer: `SELECT u.id FROM users u
WHERE u.active=1 AND NOT EXISTS (
  SELECT 1 FROM deliveries d
  WHERE d.user_id=u.id AND d.channel='${channel}' AND d.ok=1
    AND d.ts>=? - ${limit}*3600
)
ORDER BY u.id;`,
      };
    }

    case 5:
      return {
        prompt: `A SQLite report joins payments and refunds, multiplying rows. SUM(DISTINCT cents) also loses equal payments. orders(id PRIMARY KEY,team), payments(order_id,cents), refunds(order_id,cents) use integer cents. For team ? return every order id and net (all payments minus all refunds, missing sums count as zero). Sort by net ${direction}, then id ascending, first ${limit} rows. Rewrite as one query.`,
        answer: `SELECT o.id,
  COALESCE((SELECT SUM(cents) FROM payments WHERE order_id=o.id),0)
  - COALESCE((SELECT SUM(cents) FROM refunds WHERE order_id=o.id),0) AS net
FROM orders o WHERE o.team=?
ORDER BY net ${direction}, o.id LIMIT ${limit};`,
      };

    case 6: {
      const column = variant % 2 ? 'summary' : 'title';
      return {
        prompt: `Replace a racy read then write with one SQLite statement. docs(team,id,rev,${column},archived) is keyed by (team,id). For an unarchived row (archived=0) with the expected revision, set ${column} to a validated string and increment rev. Reject strings longer than ${limit} characters. Bind new text, team, id, expected rev in that order, each once. Return id, rev on success and no rows otherwise.`,
        answer: `WITH input(value) AS (VALUES (?))
UPDATE docs SET ${column}=(SELECT value FROM input), rev=rev+1
WHERE team=? AND id=? AND rev=? AND archived=0
  AND length((SELECT value FROM input))<=${limit}
RETURNING id, rev;`,
      };
    }

    case 7: {
      const field = ['price', 'stock', 'rating'][variant % 3];
      return {
        prompt: `Write one SQLite upsert for catalog(team,sku,rev,${field},pinned DEFAULT 0) keyed by (team,sku). Bind team, sku, rev, ${field} in order. Insert new rows. On conflict only a strictly newer revision may replace rev and ${field}, and pinned rows must never change. The import is limited to integer ${field} values from 0 to ${limit * 100} inclusive. Ignore out-of-range inputs, including on insert.`,
        answer: `WITH batch(t,s,r,v) AS (VALUES (?,?,?,?))
INSERT INTO catalog(team,sku,rev,${field})
SELECT t,s,r,v FROM batch WHERE v BETWEEN 0 AND ${limit * 100} AND v=CAST(v AS INTEGER)
ON CONFLICT(team,sku) DO UPDATE SET rev=excluded.rev, ${field}=excluded.${field}
WHERE catalog.pinned=0 AND excluded.rev>catalog.rev;`,
      };
    }

    case 8: {
      const team = 5 + (variant % 71);
      return {
        prompt: `Write a SQLite regression assertion for a dashboard view totals(team,project,n). Fixture team ${team} has projects 7 and 8 with respectively ${threshold} and zero '${state}' tickets. Return one integer column ok, 1 only for exactly those two rows in that team, 0 otherwise. Catch a missing empty project, NULL or wrong counts, duplicates and extra rows. Other teams must not affect the test.`,
        answer: `SELECT COUNT(*)=2
  AND COUNT(*) FILTER (WHERE project=7 AND n=${threshold})=1
  AND COUNT(*) FILTER (WHERE project=8 AND n=0)=1 AS ok
FROM totals WHERE team=${team};`,
      };
    }

    case 9: {
      const column = ['slug', 'code', 'alias'][variant % 3];
      const scope = ['team', 'site', 'account', 'region'][variant % 4];
      return {
        prompt: `Two concurrent SQLite inserts bypass an application uniqueness check on pages(${scope} NOT NULL,${column} TEXT,archived INTEGER). Add a unique index to enforce one active ${column} per ${scope}, ignoring ASCII case and outer spaces. Active means archived=0. Allow any number of NULL, empty or space-only values and reuse after archival. Give only the index statement.`,
        answer: `CREATE UNIQUE INDEX active_${column}
ON pages(${scope}, lower(trim(${column})))
WHERE archived=0 AND trim(${column})<>'';`,
      };
    }

    default: {
      const tier = ['trial', 'basic', 'pro'][variant % 3];
      return {
        prompt: `Write a one-time SQLite migration for quotas(id PRIMARY KEY,tier,units INTEGER NOT NULL CHECK(units>=0)) and adjustments(id PRIMARY KEY,delta INTEGER). In one immediate transaction log a delta of -${limit} per '${tier}' row using its id, then deduct ${limit} units from those rows. Any duplicate log id or negative quota must roll back the whole transaction. The script runner stops at the first error.`,
        answer: `BEGIN IMMEDIATE;
INSERT OR ROLLBACK INTO adjustments(id,delta)
SELECT id,-${limit} FROM quotas WHERE tier='${tier}';
UPDATE OR ROLLBACK quotas SET units=units-${limit} WHERE tier='${tier}';
COMMIT;`,
      };
    }
  }
}

// Visit every task before repeating, then change the contract or fixture for the next pass.
export function serverLab(topic: 'node' | 'data', serial: number): Lab {
  const index = Number.isFinite(serial) ? Math.abs(Math.trunc(serial)) : 0;
  const task = index % tasksPerTopic;
  const variant = Math.floor(index / tasksPerTopic);
  return topic === 'node' ? nodeLab(task, variant) : dataLab(task, variant);
}
