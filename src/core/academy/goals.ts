// Training content is bundled, deterministic and never executed by the trainer.
// Only known goal IDs or a subset of the topic IDs may cross the owner API.
export const topics = {
  design: 'HTML, CSS & accessibility',
  react: 'React & TypeScript',
  node: 'Node.js & APIs',
  data: 'SQL & data access',
  ai: 'AI applications',
};
export type Topic = keyof typeof topics;
export const goals = [
  {id:'fullstack', name:'Full-stack developer', topics:['design','react','node','data']},
  {id:'frontend', name:'Frontend & UI/UX', topics:['design','react']},
  {id:'backend', name:'Backend developer', topics:['node','data']},
  {id:'ai', name:'AI engineering', topics:['ai','node']},
  {id:'general', name:'General coding', topics:[]},
] as const;
export type Goal = typeof goals[number]['id'] | Topic[];
export function isGoal(value: unknown): value is Goal {
  return goals.some(g=>g.id===value) || (Array.isArray(value) && value.length>0 &&
    value.length<=Object.keys(topics).length && new Set(value).size===value.length &&
    value.every(t=>typeof t==='string' && Object.hasOwn(topics,t)));
}
export function subjectsFor(goal?: Goal): readonly Topic[] {
  return Array.isArray(goal) ? goal : goals.find(g=>g.id===goal)?.topics ?? [];
}

// Half of a specialist round is dedicated to its goal. Interleave topics
// and advance the serial across runs, including custom sets of 3 or 5.
export function plan(goal: Goal | undefined, cursor: number) {
  const ids = subjectsFor(goal);
  return Array.from({length:ids.length ? 32 : 0}, (_,i) => {
    const offset = Math.floor(cursor / 64) * 32 + i;
    const topic = ids[offset % ids.length];
    return {topic, ...lesson(topic,Math.floor(offset / ids.length))};
  });
}

// Held-out, deterministic code-behavior questions. No model output runs.
export function topicCheck(topic:Topic, seed:number) {
  const n = 3 + (seed >>> 5) % 7, gap = 4 + seed%9;
  const cases = [n-1,n,n+1,2*n+gap];
  const table: Record<Topic,[string, (x:number)=>number]> = {
    design: [`CSS grid with fixed ${n}rem tracks, ${gap}rem gaps and repeat(auto-fill, ${n}rem). For each content width x rem, how many tracks are created? Count the minimum one even if it overflows.`,
      x=>Math.max(1,Math.floor((x+gap)/(n+gap)))],
    react: [`A React click handler runs setCount(count + ${n}); setCount(v => v + 1); setCount(v => v * 2); in one event. For each initial count x, give the final count.`,
      x=>(x+n+1)*2],
    node: [`Node.js Express handler: if (limit > ${n}) return res.sendStatus(400); if (limit === ${n}) return res.status(206).json(rows); return res.json(rows); For each numeric limit x give the HTTP status.`,
      x=>x>n ? 400 : x===n ? 206 : 200],
    data: [`SQLite table has one row per id from 1 through x. How many rows are returned by SELECT id FROM items ORDER BY id LIMIT ${n} OFFSET ${n-1}?`,
      x=>Math.min(n,Math.max(0,x-n+1))],
    ai: [`An embedding service packs up to ${n} texts per batch, including a final partial batch. For x texts how many batches are needed?`,
      x=>Math.ceil(x/n)],
  };
  const [question,solve] = table[topic];
  const offset = seed%4;
  const xs = [...cases.slice(offset),...cases.slice(0,offset)];
  return {prompt:question+' Inputs in order: '+JSON.stringify(xs)+'. Return only a JSON object with key "answers" containing four integers in input order.',expected:xs.map(solve)};
}

const resources = ['projects','invoices','tickets','orders','articles','tasks','bookings','messages','events','products','teams','reports'];
const title = (s:string) => s[0].toUpperCase()+s.slice(1);

export function lesson(topic: Topic, serial: number) {
  if (!Number.isSafeInteger(serial) || serial<0) throw new Error('Invalid lesson number.');
  const group = Math.floor(serial/8);
  const resource = resources[group % resources.length];
  const item = resource.slice(0,-1);
  const name = title(item);
  const size = 6 + (group * 7) % 29;
  const n = 2 + group % 5, gap = 8 + 4*(group%6);
  const route = '/api/'+resource;
  const done = (prompt:string,answer:string) => ({prompt:prompt+' Return only code.', answer});
  const variant = serial % 8;
  if (topic==='design') switch(variant) {
    case 0: return done(`Write CSS for .${resource}, a responsive grid with as many equal columns as fit, minimum ${size}rem, shrinking on narrow screens. Use a ${gap}px gap.`,
      `.${resource} { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, ${size}rem), 1fr)); gap: ${gap}px; }`);
    case 1: return done(`Write accessible HTML for a required ${item} title input with a visible label and a linked hint. Maximum ${size} characters.`,
      `<label for="${item}-title">${name} title</label>\n<input id="${item}-title" name="title" required maxlength="${size}" aria-describedby="${item}-hint">\n<small id="${item}-hint">Up to ${size} characters</small>`);
    case 2: return done(`Use CSS to make .${item}-actions wrap, with a ${gap}px gap. Buttons must be at least 44px square and have a visible keyboard focus ring.`,
      `.${item}-actions { display: flex; flex-wrap: wrap; gap: ${gap}px; }\n.${item}-actions button { min-width: 44px; min-height: 44px; }\n.${item}-actions button:focus-visible { outline: 3px solid currentColor; outline-offset: 3px; }`);
    case 3: return done(`Write semantic HTML for a ${resource} list's empty state with a heading, guidance and a link to /${resource}/new.`,
      `<section aria-labelledby="empty-${resource}">\n  <h2 id="empty-${resource}">No ${resource} yet</h2>\n  <p>Create your first ${item} to see it here.</p>\n  <a href="/${resource}/new">Create ${item}</a>\n</section>`);
    case 4: return done(`Write mobile-first CSS for .${resource} with one column below ${size+36}rem and ${n} equal columns above or at that width. Prevent long text from forcing overflow.`,
      `.${resource} { display: grid; grid-template-columns: minmax(0, 1fr); overflow-wrap: anywhere; }\n@media (min-width: ${size+36}rem) { .${resource} { grid-template-columns: repeat(${n}, minmax(0, 1fr)); } }`);
    case 5: return done(`Write HTML for a ${resource} breadcrumb linking Home and /${resource}. Mark "${name} ${size}" as the current page.`,
      `<nav aria-label="Breadcrumb"><ol><li><a href="/">Home</a></li><li><a href="/${resource}">${title(resource)}</a></li><li aria-current="page">${name} ${size}</li></ol></nav>`);
    case 6: return done(`Show an invalid ${item} title field in HTML. Link a specific error explaining a minimum of ${n} characters and make the invalid state accessible without color.`,
      `<label for="${item}">${name} title</label>\n<input id="${item}" name="title" aria-invalid="true" aria-describedby="${item}-error" minlength="${n}" required>\n<p id="${item}-error" role="alert">Enter at least ${n} characters.</p>`);
    default: return done(`Write CSS for .${item}-panel with ${gap}px padding. Fade it in over ${size*10}ms only when the user allows motion.`,
      `.${item}-panel { padding: ${gap}px; }\n@media (prefers-reduced-motion: no-preference) {\n  .${item}-panel { animation: show-${item} ${size*10}ms ease-out; }\n  @keyframes show-${item} { from { opacity: 0; } to { opacity: 1; } }\n}`);
  }
  if (topic==='react') {
    const props = `type ${name} = { id: number; title: string };\n`;
    switch(variant) {
      case 0: return done(`Write a React TypeScript ${name}List accepting rows with numeric id and string title. Show up to ${size} titles with stable keys and an empty state.`,
        props+`function ${name}List({ rows }: { rows: ${name}[] }) {\n  if (!rows.length) return <p>No ${resource} yet.</p>;\n  return <ul>{rows.slice(0, ${size}).map(row => <li key={row.id}>{row.title}</li>)}</ul>;\n}`);
      case 1: return done(`Implement an async TypeScript list${title(resource)} client for GET ${route}?limit=${size} with a supplied AbortSignal. Check HTTP status and array shape before returning JSON.`,
        `async function list${title(resource)}(signal: AbortSignal): Promise<unknown[]> {\n  const res = await fetch('${route}?limit=${size}', { signal });\n  if (!res.ok) throw new Error('Could not load ${resource}');\n  const rows: unknown = await res.json();\n  if (!Array.isArray(rows)) throw new Error('Expected a list');\n  return rows;\n}`);
      case 2: return done(`In React TypeScript, write a controlled ${name}Search input with a visible label and a clear button. Use React.useState and a ${size} character limit.`,
        `function ${name}Search() {\n  const [query, setQuery] = React.useState('');\n  return <div><label>Search ${resource}<input type="search" maxLength={${size}} value={query} onChange={e => setQuery(e.target.value)} /></label><button type="button" disabled={!query} onClick={() => setQuery('')}>Clear</button></div>;\n}`);
      case 3: return done(`Implement remove${name}(rows, id) in TypeScript without mutating the array. Rows have numeric id and string title.`,
        props+`function remove${name}(rows: readonly ${name}[], id: number) {\n  return rows.filter(row => row.id !== id);\n}`);
      case 4: return done(`Build a React TypeScript ${name}Status component with loading, failed and empty states, given loading, failed booleans and a count. Prioritize loading then error.`,
        `function ${name}Status({ loading, failed, count }: { loading: boolean; failed: boolean; count: number }) {\n  if (loading) return <p role="status">Loading ${resource}…</p>;\n  if (failed) return <p role="alert">Could not load ${resource}. Try again.</p>;\n  return <p role="status">{count ? count + ' ${resource}' : 'No ${resource} found.'}</p>;\n}`);
      case 5: return done(`Write a React TypeScript ${name}Details disclosure using React.useId and React.useState. Start closed and expose the expanded state and controlled region.`,
        `function ${name}Details({ children }: { children: React.ReactNode }) {\n  const id = React.useId();\n  const [open, setOpen] = React.useState(false);\n  return <div><button type="button" aria-controls={id} aria-expanded={open} onClick={() => setOpen(v => !v)}>${name} details</button><div id={id} hidden={!open}>{children}</div></div>;\n}`);
      case 6: return done(`In a React TypeScript component, fetch ${route} using the existing list${title(resource)}(signal) helper when mounted. Ignore stale results on cleanup and use stable setRows and setError setters.`,
        `React.useEffect(() => {\n  const request = new AbortController();\n  list${title(resource)}(request.signal).then(rows => {\n    if (!request.signal.aborted) setRows(rows);\n  }).catch(() => {\n    if (!request.signal.aborted) setError('Could not load ${resource}');\n  });\n  return () => request.abort();\n}, []);`);
      default: return done(`Write a TypeScript type guard is${name} for API rows with a positive safe integer id and nonempty string title up to ${size} characters.`,
        props+`function is${name}(v: unknown): v is ${name} {\n  return typeof v === 'object' && v !== null && 'id' in v && typeof v.id === 'number' && Number.isSafeInteger(v.id) && v.id > 0 && 'title' in v && typeof v.title === 'string' && v.title.trim().length > 0 && v.title.length <= ${size};\n}`);
    }
  }
  return serverLesson(topic,variant,resource,size,n);
}

function serverLesson(topic:'node'|'data'|'ai', variant:number, table:string, size:number, n:number) {
  const name = title(table);
  const route = '/api/'+table;
  const task = (prompt:string,answer:string) => ({ prompt:prompt+' Return only code.',answer });
  if (topic==='node') {
    const express = (method:string,suffix:string,body:string) =>
      `app.${method}('${route}${suffix}', async (req, res, next) => {\n  try {\n    ${body.split('\n').join('\n    ')}\n  } catch (error) { next(error); }\n});`;
    switch(variant) {
      case 0: return task(`Implement Node.js Express GET ${route}. Parse limit as a positive integer up to ${size}, default ${n}. Return 400 if invalid. Send the JSON array from store.list(limit).`,
        express('get','',`const value = req.query.limit ?? '${n}';\nif (typeof value !== 'string' || !/^[1-9][0-9]*$/.test(value) || Number(value) > ${size}) return res.sendStatus(400);\nres.json(await store.list(Number(value)));`));
      case 1: return task(`Implement Node.js Express POST ${route}. Require a trimmed nonempty title up to ${size} characters. Send only that field to store.create. Return 400 or 201 with JSON.`,
        express('post','',`const title = req.body?.title;\nif (typeof title !== 'string' || !title.trim() || title.trim().length > ${size}) return res.sendStatus(400);\nconst row = await store.create({ title: title.trim() });\nres.status(201).json(row);`));
      case 2: return task(`Implement Node.js Express GET ${route}/:id. Use store.getForOwner(req.user.id, req.params.id) with an authenticated user. Send JSON or 404 for a missing row.`,
        express('get','/:id',`const row = await store.getForOwner(req.user.id, req.params.id);\nif (!row) return res.sendStatus(404);\nres.json(row);`));
      case 3: return task(`Implement Node.js Express DELETE ${route}/:id using the authenticated user. store.removeForOwner(ownerId,id) returns a boolean. Respond with 204 or 404.`,
        express('delete','/:id',`const removed = await store.removeForOwner(req.user.id, req.params.id);\nres.status(removed ? 204 : 404).end();`));
      case 4: return task(`Write a Node.js ES module exporting read${name}(). Read ${table}.json next to the module asynchronously. Reject non-array data.`,
        `import { readFile } from 'node:fs/promises';\nexport async function read${name}() {\n  const file = new URL('./${table}.json', import.meta.url);\n  const rows = JSON.parse(await readFile(file, 'utf8'));\n  if (!Array.isArray(rows)) throw new TypeError('Expected an array');\n  return rows;\n}`);
      case 5: return task(`Write a Node.js function page${name}(rows, page) returning a one-based page of ${size} items. Reject nonpositive or noninteger pages with RangeError.`,
        `function page${name}(rows, page) {\n  if (!Number.isSafeInteger(page) || page < 1) throw new RangeError('Invalid page');\n  const start = (page - 1) * ${size};\n  return rows.slice(start, start + ${size});\n}`);
      case 6: return task(`Create a Node.js test for the imported page${name}(rows,page) with page size ${size}. Check the last partial page and that page zero throws RangeError.`,
        `import test from 'node:test';\nimport assert from 'node:assert/strict';\ntest('page ${table}', () => {\n  const rows = Array.from({ length: ${size+1} }, (_, i) => i);\n  assert.deepEqual(page${name}(rows, 2), [${size}]);\n  assert.throws(() => page${name}(rows, 0), RangeError);\n});`);
      default: return task(`Write an async Node.js function fetch${name}(base) that requests ${route}, times out after ${size} seconds and rejects HTTP errors before reading JSON.`,
        `async function fetch${name}(base) {\n  const response = await fetch(new URL('${route}', base), { signal: AbortSignal.timeout(${size*1000}) });\n  if (!response.ok) throw new Error('HTTP ' + response.status);\n  return response.json();\n}`);
    }
  }
  if (topic==='data') {
    const sql = [
      ['Get the newest active rows for one owner, newest ID first, limited to '+size, `SELECT id, title FROM ${table} WHERE owner_id = ? AND archived = 0 ORDER BY id DESC LIMIT ${size}`],
      ['Find owners with at least '+n+' active rows, sorted by count descending then owner ID', `SELECT owner_id, COUNT(*) AS total FROM ${table} WHERE archived = 0 GROUP BY owner_id HAVING COUNT(*) >= ${n} ORDER BY total DESC, owner_id`],
      ['Archive one row by owner and ID only if still active', `UPDATE ${table} SET archived = 1 WHERE owner_id = ? AND id = ? AND archived = 0`],
      ['Create a partial index supporting active rows by owner, newest ID first', `CREATE INDEX IF NOT EXISTS idx_${table}_active ON ${table}(owner_id, id DESC) WHERE archived = 0`],
      ['Add a row with bound owner and title. Return ID and title', `INSERT INTO ${table}(owner_id, title, archived) VALUES (?, ?, 0) RETURNING id, title`],
      ['Fetch the next '+size+' rows for an owner below a bound ID cursor, newest first', `SELECT id, title FROM ${table} WHERE owner_id = ? AND id < ? ORDER BY id DESC LIMIT ${size}`],
      ['Return each owner and newest row ID, sorted by owner', `SELECT owner_id, MAX(id) AS newest FROM ${table} GROUP BY owner_id ORDER BY owner_id`],
      ['Rename one active row given title, owner and ID, in that parameter order', `UPDATE ${table} SET title = ? WHERE owner_id = ? AND id = ? AND archived = 0`],
    ][variant];
    return task(`SQLite table ${table}(id INTEGER PRIMARY KEY, owner_id INTEGER, title TEXT, archived INTEGER). ${sql[0]}. Use ? placeholders for user values.`,sql[1]+';');
  }
  const py = [
    ['return the top '+n+' by descending score, preserving ties in input order',`return sorted(rows, key=lambda r: r["score"], reverse=True)[:${n}]`],
    ['deduplicate by document ID keeping the first result in input order', 'seen = set()\nout = []\nfor row in rows:\n    if row["id"] not in seen:\n        seen.add(row["id"])\n        out.append(row)\nreturn out'],
    ['split the list into embedding batches of '+size+' and keep a partial last batch',`return [rows[i:i+${size}] for i in range(0, len(rows), ${size})]`],
    ['return the fraction with matching predicted and expected labels, or 0 if empty', 'return sum(r["predicted"] == r["expected"] for r in rows) / len(rows) if rows else 0'],
    ['return the longest prefix costing at most '+size*100+' tokens using nonnegative token counts',`left = ${size*100}\nout = []\nfor row in rows:\n    if row["tokens"] > left:\n        break\n    left -= row["tokens"]\n    out.append(row)\nreturn out`],
    ['list nonblank text strings, trimmed, ignoring missing or invalid text', 'return [r["text"].strip() for r in rows if isinstance(r.get("text"), str) and r["text"].strip()]'],
    ['return total input and output tokens as a tuple using zero for missing counts', 'return sum(r.get("input", 0) for r in rows), sum(r.get("output", 0) for r in rows)'],
    ['return only the id and score of each result, excluding all other metadata', 'return [{"id": r["id"], "score": r["score"]} for r in rows]'],
  ][variant];
  return task(`Write a Python retrieval helper prepare_${table}(rows) for a list of dictionaries. Without mutating the list, ${py[0]}.`,
    `def prepare_${table}(rows):\n    ${py[1].replaceAll('\n','\n    ')}`);
}
