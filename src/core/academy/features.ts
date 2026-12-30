import type {Topic} from './goals.ts';

// Four independent targets share the same public contract in a round.
// Identifiers come only from the bundled schema, never from a user's project.
export function featureLab(topic: Exclude<Topic,'ai'>, round:number) {
  const tables = ['tickets','projects','tasks','deliveries','orders','invoices','requests','reports'];
  const table = tables[Math.floor(round/4)%tables.length];
  const route = '/api/'+table;
  const limit = 10 + (round*7)%41;
  const schema = table+'(id INTEGER PRIMARY KEY, owner INTEGER NOT NULL, title TEXT NOT NULL, archived INTEGER NOT NULL DEFAULT 0, version INTEGER NOT NULL DEFAULT 1)';
  const task = (context:string,prompt:string,answer:string)=>({
    topic, prompt:context+' '+prompt+' Return only the requested code.',answer,
  });
  const api = (context:string,prompt:string,answer:string)=>task(context,
    'Express 5, authenticated req.user.id. '+prompt,answer);
  const query = (context:string,prompt:string,answer:string)=>task(context,
    'SQLite schema '+schema+'. '+prompt,answer);
  switch (round%4) {
    case 0: {
      const context = 'Inbox. GET '+route+'?before=ID returns {items:[{id,title}]} for active '+table+
        ' owned by the caller, descending id, at most '+limit+' items strictly below a positive cursor.';
      if (topic==='data') return query(context,'Write the page query with :owner and :before.',
        'SELECT id, title FROM '+table+' WHERE owner = :owner AND archived = 0 AND id < :before ORDER BY id DESC LIMIT '+limit+';');
      if (topic==='node') return api(context,'Write the GET route. Validate a required canonical positive safe integer cursor. Call await list(owner,before) or respond with 400.',
        "app.get('"+route+"', async (req, res) => {\n  const s = req.query.before;\n  if (typeof s !== 'string' || !/^[1-9][0-9]*$/.test(s) || !Number.isSafeInteger(Number(s))) return res.sendStatus(400);\n  res.json({items: await list(req.user.id, Number(s))});\n});");
      if (topic==='react') return task(context,'In React, write async function more() using the last id of rows, returning early if empty. Use setRows to append the page immutably and throw on HTTP errors. Requests are serialized.',
        "async function more() {\n  if (!rows.length) return;\n  const response = await fetch('"+route+"?before=' + rows[rows.length-1].id);\n  if (!response.ok) throw new Error('Could not load "+table+"');\n  const {items} = await response.json();\n  setRows(prev => [...prev, ...items]);\n}");
      return task(context,'Write JSX for the load-more button calling more and a polite live count of rows. Disable the button when busy or when hasNext is false.',
        '<><button type="button" onClick={more} disabled={busy || !hasNext}>Load more '+table+'</button><span role="status">{rows.length} '+table+' loaded</span></>');
    }
    case 1: {
      const context = 'New entry. POST '+route+' accepts JSON {title}, a trimmed string of 1 to '+limit+' UTF-16 code units. Success returns 201 with {id,title}.';
      if (topic==='data') return query(context,'Write the INSERT with bound :owner and :title. Return the public fields only.',
        'INSERT INTO '+table+' (owner, title) VALUES (:owner, :title) RETURNING id, title;');
      if (topic==='node') return api(context,'Write the POST route with await create(owner,title), returning 400 for invalid data. Ignore any supplied owner.',
        "app.post('"+route+"', async (req, res) => {\n  const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';\n  if (!title || title.length > "+limit+") return res.sendStatus(400);\n  res.status(201).json(await create(req.user.id, title));\n});");
      if (topic==='react') return task(context,'Write a TypeScript function save(title:string) using fetch, rejecting unexpected status and returning parsed JSON.',
        "async function save(title: string) {\n  const res = await fetch('"+route+"', {method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({title:title.trim()})});\n  if (res.status !== 201) throw new Error('Save failed');\n  return res.json();\n}");
      return task(context,'Implement the controlled title field in JSX, with a visible label, required, maxLength and a live remaining character count using title and setTitle.',
        '<><label>Title<input required maxLength={'+limit+'} value={title} onChange={e=>setTitle(e.target.value)} aria-describedby="'+table+'-left" /></label><small id="'+table+'-left" role="status">{'+limit+' - title.length} characters left</small></>');
    }
    case 2: {
      const context = 'Concurrent archive. PATCH '+route+'/:id/archive accepts JSON {version}. Return 204 only when the active row belongs to the caller and the version matches. Otherwise return 409 for stale or unavailable rows.';
      if (topic==='data') return query(context,'Atomically archive and increment version with :id, :version and :owner. Return the updated id so the caller can detect conflicts.',
        'UPDATE '+table+' SET archived = 1, version = version + 1 WHERE id = :id AND owner = :owner AND archived = 0 AND version = :version RETURNING id;');
      if (topic==='node') return api(context,'Middleware has validated id and version. Write the PATCH route using await archive(owner, numericId, version) returning a boolean.',
        "app.patch('"+route+"/:id/archive', async (req, res) => {\n  const ok = await archive(req.user.id, Number(req.params.id), req.body.version);\n  res.status(ok ? 204 : 409).end();\n});");
      if (topic==='react') return task(context,'Write async function archive(row) in JS. Await reload() on conflict. Remove the row via setRows only on success. Throw otherwise.',
        "async function archive(row) {\n  const res = await fetch('"+route+"/' + row.id + '/archive', {method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({version:row.version})});\n  if (res.status===409) return reload();\n  if (res.status!==204) throw new Error('Archive failed');\n  setRows(prev=>prev.filter(r=>r.id!==row.id));\n}");
      return task(context,'Write JSX for a conflict alert explaining that the list changed. Offer a non-submit button calling reload.',
        '<div role="alert">These '+table+' changed. Refresh before trying again. <button type="button" onClick={reload}>Refresh list</button></div>');
    }
    default: {
      const context = 'Dashboard. GET '+route+'/summary returns {active,archived}, numeric counts for the signed-in owner, including zeros.';
      if (topic==='data') return query(context,'Return both counts in one row even for no matches, binding :owner. archived is 0 or 1.',
        'SELECT COUNT(*) FILTER (WHERE archived = 0) AS active, COUNT(*) FILTER (WHERE archived = 1) AS archived FROM '+table+' WHERE owner = :owner;');
      if (topic==='node') return api(context,'Write the route using await summary(owner). Exclude any internal fields and prevent caching of this private response.',
        "app.get('"+route+"/summary', async (req, res) => {\n  const {active, archived} = await summary(req.user.id);\n  res.set('Cache-Control','no-store').json({active, archived});\n});");
      if (topic==='react') return task(context,'Write a React effect that fetches once, calls stable setCounts on success and setError on errors. Ignore all late responses after cleanup.',
        "useEffect(() => {\n  const c = new AbortController();\n  fetch('"+route+"/summary', {signal:c.signal}).then(r=>{if (!r.ok) throw new Error('Load failed'); return r.json();})\n    .then(body=>{if (!c.signal.aborted) setCounts(body);})\n    .catch(err=>{if (!c.signal.aborted) setError(err.message);});\n  return () => c.abort();\n}, []);");
      return task(context,'Write a JSX definition list with a meaningful accessible name. Bind counts.active and counts.archived directly, preserving zero values.',
        '<dl aria-label="'+table+' summary"><dt>Active</dt><dd>{counts.active}</dd><dt>Archived</dt><dd>{counts.archived}</dd></dl>');
    }
  }
}
