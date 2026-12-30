import { createHash } from 'node:crypto';

const topics = ['design', 'react', 'node', 'data'] as const;
type Topic = (typeof topics)[number];
type Question = { id: string; topic: Topic; prompt: string; correct: number };
type Scenario = {
  name: string;
  issue: string;
  fix: string;
  distractors: [string, string, string];
};

// Held out from the lesson bank. All patches are inert review text.
const scenarios: Record<Topic, Scenario[]> = {
  design: [
    {
      name: 'toolbar',
      issue:
        'A 320px flex row has a .title wrapper (flex:1) and an 80px fixed button. Inside .title a block has nowrap, hidden overflow ' +
        'and text-overflow:ellipsis. A 500px filename pushes the button offscreen. Which rule lets the wrapper shrink to 240px?',
      fix: '.title { min-width: 0 }',
      distractors: ['.title { max-width: 100% }', '.title { flex-shrink: 2 }', '.title { flex-basis: 0px }'],
    },
    {
      name: 'gallery',
      issue:
        'A gapless 900px CSS grid leaves empty tracks beside two photos. Replace grid-template-columns so two photos each get 450px, ' +
        'but five photos wrap after four. Each track needs at least 200px.',
      fix: 'repeat(auto-fit, minmax(200px, 1fr))',
      distractors: ['repeat(auto-fill, minmax(200px, 1fr))', 'repeat(auto-fit, 200px)', 'repeat(4, minmax(200px, 1fr))'],
    },
    {
      name: 'field-hint',
      issue:
        '<label for="zip">ZIP code</label><input id="zip"><small id="hint">Five digits</small>. ' +
        'The hint is missing from the accessible description. Which input attribute adds it while keeping the name "ZIP code"?',
      fix: 'aria-describedby="hint"',
      distractors: ['aria-labelledby="hint"', 'aria-controls="hint"', 'aria-label="Five digits"'],
    },
    {
      name: 'thumbnails',
      issue:
        'Portrait and landscape photos stretch in fixed 96px square img boxes. Centered subjects must keep their proportions ' +
        'and fill the square edge to edge, cropping excess even for small source images.',
      fix: 'img { object-fit: cover }',
      distractors: ['img { object-fit: contain }', 'img { object-fit: scale-down }', 'img { object-fit: fill }'],
    },
    {
      name: 'chapter-links',
      issue:
        'Following #chapter links aligns each h2 behind a 64px fixed header. The document scrolls vertically with room below each target. ' +
        'Which rule offsets start alignment by 64px without changing normal layout?',
      fix: 'h2 { scroll-margin-top: 64px }',
      distractors: ['h2 { scroll-padding-top: 64px }', 'h2 { margin-top: 64px }', 'h2 { scroll-margin-bottom: 64px }'],
    },
    {
      name: 'preview',
      issue:
        'Inside a form, <button onclick="preview()">Preview</button> submits a draft. preview() returns undefined. ' +
        'Which attribute keeps keyboard and pointer activation, preserves edits and prevents submission by this button?',
      fix: 'type="button"',
      distractors: ['type="reset"', 'formnovalidate', 'role="button"'],
    },
    {
      name: 'localization',
      issue:
        'An absolutely positioned clear icon overlaps Arabic text. Replace right:12px so it sits 12px from the right in LTR ' +
        'and from the left in RTL. Both layouts use horizontal writing and inherit direction.',
      fix: 'inset-inline-end: 12px',
      distractors: ['inset-inline-start: 12px', 'inset-block-end: 12px', 'inset: auto 12px auto auto'],
    },
    {
      name: 'sidebar',
      issue:
        'On a 1200px screen, .card renders wide in both a 300px sidebar and a 700px main pane. Both parents have container: pane / inline-size. ' +
        'Which condition should wrap the compact .card rule so it applies only below 480px of pane width?',
      fix: '@container pane (width < 480px)',
      distractors: ['@media (width < 480px)', '@container pane (width <= 480px)', '@container pane (width > 480px)'],
    },
  ],
  react: [
    {
      name: 'search',
      issue:
        'Stale results overwrite newer ones. The [query] effect runs let live = true; search(query).then(r => { if (live) setRows(r) }). ' +
        'Which final line invalidates only that request on cleanup, including unmount?',
      fix: 'return () => { live = false }',
      distractors: ['return () => { const live = false }', 'return () => { setRows([]) }', 'live = false'],
    },
    {
      name: 'basket',
      issue:
        'A bundle handler calls add(2) then add(3) in one React event. add(n) uses setQty(qty + n), so a basket starting at 4 ends at 7. ' +
        'Replace the setter call to accumulate both deltas for any initial quantity.',
      fix: 'setQty(q => q + n)',
      distractors: ['setQty(() => qty + n)', 'setQty(q => q + 1)', 'setQty(q => q + qty + n)'],
    },
    {
      name: 'drafts',
      issue:
        'Rows in one list keep unsaved notes in local state. After sorting or renaming, notes move to other rows. ' +
        'Numeric ticket numbers repeat across projects. Only the pair of numeric projectId and number is unique and immutable. Pick the row prop.',
      fix: 'key={t.projectId + "/" + t.number}',
      distractors: ['key={t.number}', 'key={t.projectId + t.number}', 'key={t.projectId + "/" + index}'],
    },
    {
      name: 'room',
      issue:
        'A [room] effect runs const onPost = p => append(p); room.on("post", onPost). Revisiting rooms duplicates posts. ' +
        'off matches listeners by reference. Which cleanup removes only this subscription?',
      fix: 'return () => { room.off("post", onPost) }',
      distractors: [
        'return () => { room.off("post", append) }',
        'return () => { room.off("post", p => append(p)) }',
        'return () => { room.removeAllListeners("post") }',
      ],
    },
    {
      name: 'invoice',
      issue:
        'useMemo(() => total(lines, rate), [lines.length]) shows stale totals after price edits and rate changes. ' +
        'total is a pure module function. Edits replace lines and can affect any row. Which dependency list covers both inputs?',
      fix: '[lines, rate]',
      distractors: ['[lines.length, rate]', '[lines, total]', '[lines[0], rate]'],
    },
    {
      name: 'opt-in',
      issue:
        '<input type="checkbox" checked={enabled} value="weekly" onChange={change} /> gets stuck on. ' +
        'Which change handler stores the new boolean state for both checking and unchecking?',
      fix: 'e => setEnabled(e.target.checked)',
      distractors: ['e => setEnabled(Boolean(e.target.value))', 'e => setEnabled(e.target.defaultChecked)', 'e => setEnabled(!e.target.checked)'],
    },
    {
      name: 'preferences',
      issue:
        'A memoized Theme receives prefs.ui. Changing color leaves it stale. In setPrefs(p => ...), update p.ui.color to next ' +
        'without mutating the old state or losing sibling fields at either level.',
      fix: '({ ...p, ui: { ...p.ui, color: next } })',
      distractors: [
        '({ ...p, ui: { color: next } })',
        '({ ...p, ui: Object.assign(p.ui, { color: next }) })',
        '({ ...p, ui: { color: next, ...p.ui } })',
      ],
    },
    {
      name: 'popover',
      issue:
        'A client-only popover flashes at y=0 on mount. measure reads its mounted DOM ref and sets y from the measured height. ' +
        'Which hook guarantees measure runs after the DOM commit but before the first paint? measure returns nothing.',
      fix: 'useLayoutEffect(measure, [])',
      distractors: ['useEffect(measure, [])', 'useMemo(measure, [])', 'useCallback(measure, [])'],
    },
  ],
  node: [
    {
      name: 'upload',
      issue:
        'A Node request reader appends each Buffer to a string. UTF-8 characters split across chunks turn into replacement characters. ' +
        'Starting with body = "", which data listener preserves the text through end?',
      fix: 'req.setEncoding("utf8").on("data", c => body += c)',
      distractors: [
        'req.on("data", c => body += c.toString("utf8"))',
        'req.setEncoding("latin1").on("data", c => body += c)',
        'req.on("data", c => body += decodeURIComponent(c.toString()))',
      ],
    },
    {
      name: 'exports',
      issue:
        'An async export route returns before PDFs finish. render(id) returns a promise for a filename. ' +
        'Start all renders concurrently, return filenames in input order and reject if any render fails.',
      fix: 'return Promise.all(ids.map(id => render(id)))',
      distractors: [
        'return Promise.allSettled(ids.map(id => render(id)))',
        'return await ids.map(id => render(id))',
        'return Promise.any(ids.map(id => render(id)))',
      ],
    },
    {
      name: 'template',
      issue:
        'A Node ES module reads email.html beside itself with fs.promises.readFile(path, "utf8"). Launching from a different directory ' +
        'breaks it. Which path argument also works under /opt/mail app/ on Linux?',
      fix: 'new URL("./email.html", import.meta.url)',
      distractors: ['new URL("/email.html", import.meta.url)', 'new URL("./email.html", import.meta.url).pathname', 'path.resolve("email.html")'],
    },
    {
      name: 'missing-order',
      issue:
        'An Express route runs if (!order) { PATCH } res.json(order). Missing orders trigger a second send. ' +
        'For that branch, send exactly one 404 JSON body {"error":"missing"} and stop the handler.',
      fix: 'return res.status(404).json({ error: "missing" })',
      distractors: [
        'res.status(404).json({ error: "missing" })',
        'return res.json({ error: "missing" }).status(404)',
        'return res.sendStatus(404)',
      ],
    },
    {
      name: 'frames',
      issue:
        'A TCP parser queues the first n bytes of a larger Node Buffer buf, then immediately overwrites buf. ' +
        'Queued frames get corrupted. Which expression gives the queue an independent Buffer of exactly those n bytes?',
      fix: 'Buffer.from(buf.subarray(0, n))',
      distractors: ['buf.slice(0, n)', 'Buffer.from(buf.buffer, buf.byteOffset, n)', 'Buffer.from(buf)'],
    },
    {
      name: 'startup',
      issue:
        'A Node EventEmitter emits "open" then "ready" synchronously in one nextTick callback. Using once from node:events, ' +
        'which expression started before that tick waits for both events and yields both argument arrays in that order?',
      fix: 'await Promise.all([once(bus, "open"), once(bus, "ready")])',
      distractors: [
        'await Promise.all([await once(bus, "open"), once(bus, "ready")])',
        'await Promise.race([once(bus, "open"), once(bus, "ready")])',
        'await Promise.all([once(bus, "ready"), once(bus, "open")])',
      ],
    },
    {
      name: 'filters',
      issue:
        'A Node endpoint loses repeated filters. Given URLSearchParams p for ?tag=a%2Cb&page=2&tag=c, return ["a,b","c"] ' +
        'in request order and [] when tag is absent. Commas are literal data.',
      fix: 'p.getAll("tag")',
      distractors: ['p.get("tag")?.split(",") ?? []', '[...p.values()]', '[...p].filter(([k]) => k === "tag")'],
    },
    {
      name: 'receipts',
      issue:
        'Two workers race to create a receipt on a local filesystem. Both call await writeFile(file, text, { flag }). ' +
        'Create a missing file but reject with EEXIST if another worker created it first. Never change an existing receipt.',
      fix: 'flag = "wx"',
      distractors: ['flag = "w"', 'flag = "a"', 'flag = "r+"'],
    },
  ],
  data: [
    {
      name: 'open-tickets',
      issue:
        'SELECT a.id, COUNT(t.id) FROM agents a PATCH GROUP BY a.id. Both ids are primary keys. ' +
        'The report drops agents with only closed tickets. Show every agent once and count only open tickets, including zero.',
      fix: "LEFT JOIN tickets t ON t.agent = a.id AND t.state = 'open'",
      distractors: [
        "LEFT JOIN tickets t ON t.agent = a.id WHERE t.state = 'open'",
        "JOIN tickets t ON t.agent = a.id AND t.state = 'open'",
        "LEFT JOIN tickets t ON t.agent = a.id WHERE t.state = 'open' OR t.id IS NULL",
      ],
    },
    {
      name: 'feed',
      issue:
        'The feed orders by score DESC, id ASC. Scores tie and pages skip posts. Both columns are non-null and id is unique. ' +
        'With (:s, :i) from the last row, which predicate starts the next page on unchanged data?',
      fix: 'score < :s OR (score = :s AND id > :i)',
      distractors: ['score < :s OR (score = :s AND id < :i)', 'score <= :s AND id > :i', 'score < :s OR (score = :s AND id >= :i)'],
    },
    {
      name: 'mailing-list',
      issue:
        'After a NULL entered opt_out.user_id, a mailing query returned nobody. For users u with non-null id, exclude exactly ' +
        'those with a matching opt_out row. The table can be empty or contain many different ids.',
      fix: 'WHERE NOT EXISTS (SELECT 1 FROM opt_out o WHERE o.user_id = u.id)',
      distractors: [
        'WHERE u.id NOT IN (SELECT user_id FROM opt_out)',
        'WHERE EXISTS (SELECT 1 FROM opt_out o WHERE o.user_id <> u.id)',
        'WHERE NOT EXISTS (SELECT 1 FROM opt_out o WHERE o.user_id IS NULL)',
      ],
    },
    {
      name: 'stock',
      issue:
        'Reservations oversell stock. In UPDATE stock SET PATCH RETURNING qty (PostgreSQL, named bindings), subtract positive :n ' +
        'from the unique :sku row only if enough is available, including exact sellout. Return no row on failure.',
      fix: 'qty = qty - :n WHERE sku = :sku AND qty >= :n',
      distractors: [
        'qty = qty - :n WHERE sku = :sku AND qty > :n',
        'qty = GREATEST(qty - :n, 0) WHERE sku = :sku',
        'qty = qty - :n WHERE sku = :sku AND qty > 0',
      ],
    },
    {
      name: 'bookings',
      issue:
        'Meeting rooms reject back-to-back bookings but miss an existing meeting enclosing the new one. ' +
        'Both intervals have positive length and exclude their end times. Find every existing [a,b) overlapping [:start,:end).',
      fix: 'WHERE a < :end AND b > :start',
      distractors: ['WHERE a <= :end AND b >= :start', 'WHERE a BETWEEN :start AND :end', 'WHERE a >= :start AND b <= :end'],
    },
    {
      name: 'leaderboard',
      issue:
        'The weekly leaderboard skips places after ties. Within each league, scores 50, 50, 40 must get places 1, 1, 2. ' +
        'Leagues share the same table. Replace the SQL expression for place.',
      fix: 'DENSE_RANK() OVER (PARTITION BY league ORDER BY score DESC)',
      distractors: [
        'RANK() OVER (PARTITION BY league ORDER BY score DESC)',
        'ROW_NUMBER() OVER (PARTITION BY league ORDER BY score DESC)',
        'DENSE_RANK() OVER (ORDER BY score DESC)',
      ],
    },
    {
      name: 'order-totals',
      issue:
        'A report joins orders o to lines l and payments p by order_id, grouping by o.id. Two $5 payments total $20 with two lines. ' +
        'Which expression returns $10 with one, two or three lines and sums each payment once in general?',
      fix: '(SELECT SUM(x.amount) FROM payments x WHERE x.order_id = o.id)',
      distractors: ['SUM(DISTINCT p.amount)', 'SUM(p.amount) / COUNT(*)', 'SUM(p.amount) / COUNT(DISTINCT p.id)'],
    },
    {
      name: 'external-id',
      issue:
        'An API receives the decimal string id = "9007199254740993" from a database. JS clients see a rounded value. ' +
        'Which response body round-trips all signed 64-bit ids as exact decimal strings through standard JSON.parse?',
      fix: 'JSON.stringify({ id })',
      distractors: ['JSON.stringify({ id: String(Number(id)) })', 'JSON.stringify({ id: BigInt(id) })', 'JSON.stringify({ id: parseInt(id, 10) })'],
    },
  ],
};

// Sort by seeded ranks so each topic and each set of distractors has its own
// reproducible permutation, independent of the order of calls.
function shuffled<T>(values: readonly T[], key: string): T[] {
  return values
    .map((value, index) => ({ value, rank: createHash('sha256').update(`${key}/${index}`).digest() }))
    .sort((a, b) => a.rank.compare(b.rank))
    .map(({ value }) => value);
}

export function webExam(seed: number): Question[] {
  return topics.flatMap((topic) => {
    // Assign two of the eight shuffled scenarios to each digit, keeping the
    // original question order stable for comparisons between seeds.
    const order = shuffled(scenarios[topic], `${seed}/${topic}`);
    return scenarios[topic].map((scenario) => {
      const { name, issue, fix, distractors } = scenario;
      const id = `web-${topic}-${name}`;
      const correct = order.indexOf(scenario) % 4;
      const choices = shuffled(distractors, `${seed}/${id}`);
      choices.splice(correct, 0, fix);
      const prompt = [
        issue,
        ...choices.map((choice, digit) => `${digit}) ${choice}`),
        'Which patch fixes the bug? Reply with a single digit (0-3) only.',
      ].join('\n');
      return { id, topic, prompt, correct };
    });
  });
}
