// Held-out code completion. The two strings fill explicit holes in source
// fragments. No candidate text is inserted into an interpreter or a database.
export type WebTopic = 'design' | 'react' | 'node' | 'data';
export type WebRepair = {
  id: string;
  topic: WebTopic;
  prompt: string;
  correct: [string, string];
  ignoreCase: boolean;
};

export function webRepairs(seed: number): WebRepair[] {
  const domain = ['invoice','shipment','booking','ticket','payment','delivery'][(seed >>> 2) % 6];
  const id = domain + 'Id';
  const slug = domain + '-' + (11 + seed % 89);
  const value = ['amount','units','quantity','points'][(seed >>> 7) % 4];
  const order = seed % 2 ? 'DESC' : 'ASC';
  const after = seed % 2 ? '<' : '>';
  const jobs: WebRepair[] = [];
  function add(topic: WebTopic, name: string, code: string, first: string, second: string, ignoreCase = false) {
    jobs.push({
      id: 'fill-' + name, topic, ignoreCase, correct: [first, second],
      prompt: code + '\nReplace __1__ and __2__ with one token each. Return only a JSON array of two strings in that order. No quotes or punctuation from outside the holes.',
    });
  }

  add('design','skip-link',
    'Complete this skip link to move keyboard focus to main using a fragment identifier. Make main programmatically focusable without adding a tab stop.\n' +
    '<a href="#__1__">Skip to content</a><main id="'+slug+'" tabindex="__2__">...</main>',
    slug,'-1');
  add('design','sort-header',
    'Expose the current '+(order==='DESC'?'descending':'ascending')+' sort on this column header to assistive technology.\n' +
    '<th __1__="__2__"><button>Updated</button></th>',
    'aria-sort',order==='DESC'?'descending':'ascending',true);
  add('design','inline-ellipsis',
    'Long text in a single line should clip and show an ellipsis. Use the overflow shorthand with hidden overflow and the CSS text-overflow property.\n' +
    '.name { white-space: nowrap; overflow: __1__; text-overflow: __2__; }',
    'hidden','ellipsis',true);
  add('design','named-landmark',
    'Name this navigation landmark by referencing its visible heading.\n' +
    '<nav __1__="__2__"><h2 id="'+slug+'-links">Related links</h2>...</nav>',
    'aria-labelledby',slug+'-links');

  add('react','fetch-contract',
    'The endpoint returns {entries: Array<{'+id+': string, label: string}>}. Use the array and stable database key.\n' +
    'return body.__1__.map((row, i) => <Card key={row.__2__} item={row} />);','entries',id);
  add('react','form-submission',
    'Use a React form event to handle Enter as well as the submit button. Stop the browser navigation without stopping propagation.\n' +
    '<form __1__={e => { e.__2__(); save(); }}><input/><button type="submit">Save</button></form>',
    'onSubmit','preventDefault');
  add('react','state-update',
    'Update only the matching row, replacing its numeric '+value+' without mutating any object. Use the named id field and the named numeric field.\n' +
    'setRows(old => old.map(r => r.__1__ === key ? {...r, __2__: next} : r)); // key is the '+id,
    id,value);
  add('react','effect-cleanup',
    'Cancel this fetch on effect cleanup with the standard AbortController API.\n' +
    'const c = new AbortController(); load({signal:c.__1__}); return () => c.__2__();',
    'signal','abort');

  add('node','route-contract',
    'Use the URL parameter for the resource ID and the parsed JSON body for the numeric '+value+'. req is an Express request.\n' +
    'app.patch("/'+domain+'s/:'+id+'", handler); // in handler:\nawait update(req.__1__.'+id+', req.__2__.'+value+');',
    'params','body');
  add('node','created-response',
    'For an Express handler returning a newly created resource, use the HTTP Created status code and the Express method that serializes a JSON object explicitly.\n' +
    'return res.status(__1__).__2__(saved);','201','json');
  add('node','retry-header',
    'Respond to rate limiting with the HTTP Too Many Requests code and standard header telling clients how many seconds to wait.\n' +
    'res.set("__1__", "30").sendStatus(__2__);','Retry-After','429',true);
  add('node','promise-results',
    'Keep partial successes. Use the Promise static method that waits for all inputs and filter records whose status means success.\n' +
    'const results = await Promise.__1__(tasks); return results.filter(r => r.status === "__2__");',
    'allSettled','fulfilled');

  add('data','page-cursor',
    'SQLite IDs are unique integers. Fetch the next page strictly after the previous final ID in '+order+' order. Use < or >, plus ASC or DESC.\n' +
    'SELECT id FROM '+domain+'s WHERE id __1__ ? ORDER BY id __2__ LIMIT ?;',after,order,true);
  add('data','missing-relations',
    'Keep all owners, even with zero matching rows. Count the non-null primary key named id in the joined table. Use a single join keyword before JOIN.\n' +
    'SELECT o.id, COUNT(t.__1__) FROM owners o __2__ JOIN '+domain+'s t ON t.owner=o.id GROUP BY o.id;',
    'id','LEFT',true);
  add('data','upsert',
    'SQLite sync('+id+' TEXT PRIMARY KEY, '+value+' INTEGER). On a key conflict write the proposed value rather than the existing value. Use the primary key column and the SQLite row alias for proposed values.\n' +
    'INSERT INTO sync VALUES (?, ?) ON CONFLICT(__1__) DO UPDATE SET '+value+' = __2__.'+value+';',
    id,'excluded',true);
  add('data','deduplicate',
    'SQLite events('+id+' INTEGER, logged_at TEXT). Count unique non-null '+id+' values. Supply the SQL keyword and column name.\n' +
    'SELECT COUNT(__1__ __2__) FROM events;', 'DISTINCT',id,true);
  return jobs;
}
