import { createHash } from 'node:crypto';
import type { Topic } from './goals.ts';

export type WebTopic = Exclude<Topic, 'ai'>;
type Review = [issue: string, fix: string, bug: string];
type Question = { topic: WebTopic; prompt: string; label: 'A' | 'B' };

// Each shuffle uses its own seed so changing the input sample or the fitting
// order cannot change the validation answer positions. At most 16 items.
export function shuffled<T>(items: T[], key: string) {
  const bytes = createHash('sha256').update(key).digest();
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(bytes.readUInt16LE(2 * (i - 1)) * (i + 1) / 65536);
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

export function layerWeb(seed: number, held: boolean, topics: readonly WebTopic[]): Question[] {
  const key = `layers/${seed >>> 0}/web/${held ? 'validation' : 'fit'}`;
  const budget = held ? 16 : 8;
  const bank = held ? validation : fitting;
  const rows: Question[] = [];
  // Rotate the extra slots for three-topic goals. Carry the label parity
  // across odd-sized groups to balance both the topics and the whole split.
  const order = shuffled([...topics], key + '/topics');
  for (const [i, topic] of order.entries()) {
    const count = Math.floor(budget / order.length) + Number(i < budget % order.length);
    const prefix = key + '/' + topic;
    const cases = shuffled([...bank[topic]], prefix + '/cases');
    const sides: Question['label'][] = Array.from({length: count}, (_, j) => (rows.length + j) % 2 ? 'B' : 'A');
    for (const [j, label] of shuffled(sides, prefix + '/labels').entries()) {
      const [issue, fix, bug] = cases[j];
      const [a, b] = label === 'A' ? [fix, bug] : [bug, fix];
      rows.push({topic, label, prompt: issue + '\nWhich patch meets the requirement? Reply with only A or B.\nA: ' + a + '\nB: ' + b});
    }
  }
  return shuffled(rows, key + '/order');
}

// Independent, inert code reviews. The split is fixed across seeds and
// goals. Even a single-topic run samples each scenario at most once.
const fitting: Record<WebTopic, Review[]> = {
  design: [
    ['CSS: Center a short dialog horizontally inside a wider block. The dialog has a fixed width and normal block flow.',
      '.dialog { margin-inline: auto }', '.dialog { text-align: center }'],
    ['An ornamental image beside the page title conveys no information. Keep screen readers from announcing it.',
      '<img src="swirl.svg" alt="">', '<img src="swirl.svg" alt="Decorative swirl">'],
    ['The CSS overlay is purely visual. Let clicks reach the map underneath it without hiding the overlay.',
      '.overlay { pointer-events: none }', '.overlay { user-select: none }'],
    ['An HTML form has <input type="radio" name="speed" value="standard">. Make the express option mutually exclusive with it.',
      '<input type="radio" name="speed" value="express">', '<input type="radio" name="express" value="express">'],
    ['A flex row should spread three icons evenly with the outer icons flush to the edges. Pick the CSS declaration.',
      'justify-content: space-between', 'justify-content: space-around'],
    ['An image file may be smaller than its article. Scale down oversized images without enlarging smaller ones. Height is auto.',
      'article img { max-width: 100% }', 'article img { width: 100% }'],
    ['A link inherits black text. Use navy when the CSS variable --ink is missing, and honor a valid custom color.',
      'color: var(--ink, navy)', 'color: navy; color: var(--ink)'],
    ['In an HTML table with a single header row, associate the first cell of each body row with the cells to its right.',
      '<th scope="row">April</th>', '<th scope="col">April</th>'],
  ],
  react: [
    ['React: archive(id) writes immediately. Call it only when the user clicks the row action.',
      '<button onClick={() => archive(id)}>Archive</button>', '<button onClick={archive(id)}>Archive</button>'],
    ['A React unread badge renders a stray 0. Show nothing when the nonnegative count is zero.',
      '{count > 0 && <Badge n={count} />}', '{count && <Badge n={count} />}'],
    ['React: avoid parsing the initial draft on every render. parseDraft(raw) is pure and returns a string.',
      'useState(() => parseDraft(raw))', 'useState(parseDraft(raw))'],
    ['In a React handler, focus the mounted input using const field = useRef<HTMLInputElement>(null).',
      'field.current?.focus()', 'field?.focus()'],
    ['A TypeScript prop must accept exactly the literal strings "compact" and "large".',
      'type Size = "compact" | "large"', 'type Size = "compact" & "large"'],
    ['React: the component must allow its caller to override the default tone via props.tone. Pick the JSX.',
      '<Tag tone="info" {...props} />', '<Tag {...props} tone="info" />'],
    ['A React panel should keep its local draft when hidden and restore it when shown. visible is a boolean.',
      '<div hidden={!visible}><Panel /></div>', '<div>{visible && <Panel />}</div>'],
    ['React: a text input becomes controlled after the profile loads. Keep it controlled from the first render, including null names.',
      '<input value={profile?.name ?? ""} onChange={edit} />', '<input value={profile?.name} onChange={edit} />'],
  ],
  node: [
    ['Node: serialize one search term, including literal plus signs and ampersands, as a query string without the leading ?.',
      'new URLSearchParams({ q: term }).toString()', 'new URLSearchParams("q=" + term).toString()'],
    ['A Node API writes a UTF-8 JSON string body. Compute Content-Length for text including emoji.',
      'Buffer.byteLength(body, "utf8")', 'body.length'],
    ['An Express middleware finishes audit logging and must pass the request to the next ordinary handler. req is an object.',
      'return next()', 'return next(req)'],
    ['Node: create the nested output directory including missing parents. Repeated calls on the same directory should succeed.',
      'await fs.promises.mkdir(dir, { recursive: true })', 'await fs.promises.mkdir(dir, { recursive: false })'],
    ['A Node client must treat HTTP 503 as failure even when fetch resolves and the response has a JSON body.',
      'if (!response.ok) throw new Error("upstream")', 'if (!response.body) throw new Error("upstream")'],
    ['A Node worker should log once after five seconds and never schedule another log. log is a callback.',
      'setTimeout(log, 5000)', 'setInterval(log, 5000)'],
    ['An Express endpoint already set Vary: Origin. Add Accept-Language to Vary without erasing Origin.',
      'res.vary("Accept-Language")', 'res.set("Vary", "Accept-Language")'],
    ['Node: convert a Buffer to a base64 string for a JSON response. Preserve arbitrary binary bytes.',
      'buf.toString("base64")', 'Buffer.from(buf.toString("utf8")).toString("base64")'],
  ],
  data: [
    ['SQLite: show a nickname when present, otherwise the login. An empty nickname also needs the fallback.',
      "COALESCE(NULLIF(nick, ''), login)", "COALESCE(nick, login)"],
    ['SQLite: compute a fractional conversion rate from integer sales and visits. Visits is positive.',
      '1.0 * sales / visits', '1.0 * (sales / visits)'],
    ['SQLite: combine two logs with the same schema. Preserve every row even when two entries have identical text.',
      'SELECT msg FROM live UNION ALL SELECT msg FROM cold', 'SELECT msg FROM live UNION SELECT msg FROM cold'],
    ['SQLite: purge only archived rows that are also marked as synced. Both flags are integers 0 or 1.',
      'WHERE archived = 1 AND synced = 1', 'WHERE archived = 1 OR synced = 1'],
    ['SQLite: a report must show zero for the total revenue of an empty table. Pick the aggregate expression.',
      'COALESCE(SUM(cents), 0)', 'SUM(COALESCE(cents, 0))'],
    ['SQLite: filter for literal underscores anywhere in a file name.',
      "WHERE instr(name, '_') > 0", "WHERE name LIKE '%_%'"],
    ['SQLite: accounts have unique ids. Return each repeated non-null email address once.',
      'SELECT email FROM accounts GROUP BY email HAVING COUNT(email) > 1', 'SELECT email FROM accounts GROUP BY id, email HAVING COUNT(email) > 1'],
    ['SQLite: timestamps are integer Unix seconds. Convert sent to its UTC calendar date.',
      "date(sent, 'unixepoch')", 'date(sent)'],
  ],
};

const validation: Record<WebTopic, Review[]> = {
  design: [
    ['A badge uses position:absolute; top:0; left:0. Anchor it to its static .tile parent without taking the tile out of flow.',
      '.tile { position: relative }', '.tile { position: absolute }'],
    ['HTML: a French quotation on an English page is mispronounced. Mark the language switch for assistive technology.',
      '<q lang="fr">Bonjour</q>', '<q hreflang="fr">Bonjour</q>'],
    ['CSS: preserve the height of a temporarily hidden banner so the content below stays in place. Remove it from hit testing.',
      '.banner { visibility: hidden }', '.banner { opacity: 0 }'],
    ['An HTML page uses <details> for installation notes. Make the custom title the native disclosure control.',
      '<details><summary>Install</summary>…</details>', '<details><header>Install</header>…</details>'],
    ['The CSS background of a card should be 50% transparent black. Its text must remain fully opaque.',
      '.card { background: rgb(0 0 0 / 50%) }', '.card { background: black; opacity: .5 }'],
    ['An HTML video has a WebVTT file with dialogue and sound cues. Mark it explicitly as English captions.',
      '<track kind="captions" srclang="en" src="en.vtt">', '<track kind="descriptions" srclang="en" src="en.vtt">'],
    ['CSS: a print stylesheet must hide only links directly inside footer, leaving links nested inside its nav visible.',
      'footer > a { display: none }', 'footer a { display: none }'],
    ['HTML: the initial editable text of a multiline note is missing. Make it start with Draft even on form reset.',
      '<textarea>Draft</textarea>', '<textarea value="Draft"></textarea>'],
    ['CSS: a spinner jumps at the start of a transition. Define a 200ms transition on transform with no delay.',
      'transition: transform 200ms linear', 'transition: transform 0s linear 200ms'],
    ['An HTML checkout opens a native dialog. Block interaction with the rest of the page while the dialog is open.',
      'dialog.showModal()', 'dialog.show()'],
    ['CSS: a fixed-width alert cannot change its layout size on focus. Draw a visible 2px ring without consuming box space.',
      'outline: 2px solid blue', 'border: 2px solid blue'],
    ['HTML: use native semantics to give a set of address fields a shared title inside their fieldset.',
      '<legend>Billing address</legend>', '<label>Billing address</label>'],
    ['CSS: fix a low-priority reset that beats .link. The selector should still match all nav anchors but have zero specificity.',
      ':where(nav a) { color: black }', ':is(nav a) { color: black }'],
    ['An HTML progress indicator should convey that a file is uploading but the total size is unknown. Use an indeterminate bar.',
      '<progress>Uploading</progress>', '<progress value="0">Uploading</progress>'],
    ['CSS: a new line wraps underneath a floated thumbnail. Force the next section to start below floats on either side.',
      '.next { clear: both }', '.next { float: none }'],
    ['An HTML link to a report should offer the browser a suggested filename for a same-origin download.',
      '<a href="/report" download="report.csv">CSV</a>', '<a href="/report" target="report.csv">CSV</a>'],
  ],
  react: [
    ['React: ready changes across renders. Keep the Hook call order stable when the component returns early.',
      'const id = useId(); if (!ready) return null;', 'if (!ready) return null; const id = useId();'],
    ['TypeScript: EditProps must allow any subset of the keys in Form, including no keys. Form has required fields.',
      'type EditProps = Partial<Form>', 'type EditProps = Required<Form>'],
    ['React: a nested delete button also triggers its parent row click. Keep the button action and prevent bubbling.',
      'e => { e.stopPropagation(); remove(id) }', 'e => { e.preventDefault(); remove(id) }'],
    ['React: useState holds a function. Save the next function run as the state value without executing it.',
      'setHandler(() => run)', 'setHandler(run)'],
    ['React: a lazy module exports only a named Page component. Adapt it to the object shape expected by lazy.',
      'lazy(() => import("./page").then(m => ({ default: m.Page })))', 'lazy(() => import("./page").then(m => m.Page))'],
    ['React: the Tag child elements disappear in this map. Return JSX for every unique tag.',
      'tags.map(t => (<Tag key={t} text={t} />))', 'tags.map(t => { <Tag key={t} text={t} /> })'],
    ['TypeScript: a React component should accept only property names of the object type Profile, never its values.',
      'type Field = keyof Profile', 'type Field = Profile[keyof Profile]'],
    ['Set a left margin of 12 pixels on a React DOM element using its style prop.',
      '<div style={{ marginLeft: 12 }} />', '<div style="margin-left:12px" />'],
    ['A React <select multiple> has five options. Return only the selected values in DOM order, even if none are selected.',
      'Array.from(e.currentTarget.selectedOptions, o => o.value)', 'Array.from(e.currentTarget.options, o => o.value)'],
    ['A React child reads a color string with useContext(Color). Supply the current shade from its parent.',
      '<Color.Provider value={shade}><Icon /></Color.Provider>', '<Color.Provider color={shade}><Icon /></Color.Provider>'],
    ['React: memoized Child should receive the same callback identity while id is unchanged. save is a module function.',
      'const submit = useCallback(() => save(id), [id])', 'const submit = () => save(id)'],
    ['TypeScript: a loading state has no payload. Allow a payload read only in the ready branch of the discriminated union.',
      'state.kind === "ready" ? state.payload : null', 'state.kind === "loading" ? state.payload : null'],
    ['React: an overlay is clipped by its ancestors. Keep context but mount its DOM under document.body using ReactDOM.',
      'ReactDOM.createPortal(<Overlay />, document.body)', 'ReactDOM.createPortal(document.body, <Overlay />)'],
    ['React: show a loading indicator while the lazy Chart module is pending. Wrap Chart in the built-in Suspense boundary.',
      '<Suspense fallback={<Spinner />}><Chart /></Suspense>', '<Suspense pending={<Spinner />}><Chart /></Suspense>'],
    ['React: a component receives children as ordinary JSX. Include them inside a section without calling them.',
      'return <section>{children}</section>', 'return <section><children /></section>'],
    ['TypeScript: a React submit prop must be callable with a string and return a promise that resolves to a numeric id.',
      'type Submit = (title: string) => Promise<number>', 'type Submit = Promise<(title: string) => number>'],
  ],
  node: [
    ['A Node writable stream accepts a block but signals backpressure. Pause the producer until drain only when required.',
      'if (!out.write(block)) await once(out, "drain")', 'if (out.write(block)) await once(out, "drain")'],
    ['Node CommonJS: require("./calc") should return the calculate function directly. Replace the default export object.',
      'module.exports = calculate', 'exports = calculate'],
    ['Node: a service runs with DEBUG="false". Enable logging only for the exact string "true".',
      'const debug = process.env.DEBUG === "true"', 'const debug = Boolean(process.env.DEBUG)'],
    ['Express: register a four-argument error handler so err receives the thrown exception and res is the response.',
      'app.use((err, req, res, next) => report(err, res))', 'app.use((req, res, next, err) => report(err, res))'],
    ['Node: extract the file name including extension from a platform-native absolute path.',
      'path.basename(file)', 'path.dirname(file)'],
    ['Node: a packet stores an unsigned 16-bit field at byte offset 2 in network byte order. Decode it.',
      'buf.readUInt16BE(2)', 'buf.readUInt16LE(2)'],
    ['Node API: an async function must return cached data if load() rejects later. The call itself never throws synchronously.',
      'try { return await load() } catch { return cached }', 'try { return load() } catch { return cached }'],
    ['Express: mount the static public directory at /assets so /assets/logo.svg reads public/logo.svg.',
      'app.use("/assets", express.static("public"))', 'app.use("/assets", express.static("public/assets"))'],
    ['Node: fd is a FileHandle. Always close it once after processing, including when parse rejects.',
      'try { await parse(fd) } finally { await fd.close() }', 'try { await parse(fd) } catch { await fd.close() }'],
    ['A Node service must pass an array to its logger in JSON format with nested objects intact. rows is an array of objects.',
      'log(JSON.stringify(rows))', 'log(rows.join(","))'],
    ['Node: monitor the first connection on this EventEmitter. Never invoke record for later connections.',
      'server.once("connection", record)', 'server.on("connection", record)'],
    ['Express: serve a CSV string with the media type text/csv. Set the header before sending the body.',
      'res.type("text/csv").send(csv)', 'res.send(csv).type("text/csv")'],
    ['Node: ids must be processed strictly one at a time, in order. Continue only after the last save resolves.',
      'for (const id of ids) await save(id)', 'await ids.forEach(async id => await save(id))'],
    ['A Node API logs the URL path including its leading slash but excluding query and fragment. u is a URL object.',
      'log(u.pathname)', 'log(u.href)'],
    ['Node: a worker reads a UTF-8 text file using fs.promises. Return a string including any leading whitespace.',
      'return fs.promises.readFile(file, "utf8")', 'return fs.promises.readFile(file, null)'],
    ['A Node service measures elapsed time in milliseconds with process.hrtime.bigint(). delta is the bigint difference in nanoseconds.',
      'Number(delta) / 1e6', 'Number(delta) / 1e9'],
  ],
  data: [
    ['SQLite: the discount column must reject negative values and NULL. Zero is a valid discount.',
      'discount INTEGER NOT NULL CHECK (discount >= 0)', 'discount INTEGER CHECK (discount >= 0)'],
    ['SQLite: extract the nested postal code from {"ship":{"zip":"01234"}} as text, preserving leading zeros.',
      "json_extract(doc, '$.ship.zip')", "json_extract(doc, '$.zip')"],
    ['SQLite: sort mixed-case ASCII names alphabetically, ignoring letter case.',
      'ORDER BY name COLLATE NOCASE', 'ORDER BY name COLLATE BINARY'],
    ['SQLite: with foreign keys enabled, deleting a folder should automatically remove its documents.',
      'folder INTEGER REFERENCES folders(id) ON DELETE CASCADE', 'folder INTEGER REFERENCES folders(id) ON UPDATE CASCADE'],
    ['SQLite: display the last four characters of a reference of variable length. Each reference has at least four characters.',
      'substr(ref, -4)', 'substr(ref, 4)'],
    ['SQLite: enforce unique active handles but allow old inactive rows to repeat handles. active is 0 or 1.',
      'CREATE UNIQUE INDEX ux ON users(handle) WHERE active = 1', 'CREATE UNIQUE INDEX ux ON users(handle, active)'],
    ['SQLite: round a real price to two decimal places without truncating the fractional part first.',
      'round(price, 2)', 'round(CAST(price AS INTEGER), 2)'],
    ['SQLite: list tags present in both the draft and published tables. Each matching tag should appear once.',
      'SELECT tag FROM draft INTERSECT SELECT tag FROM published', 'SELECT tag FROM draft EXCEPT SELECT tag FROM published'],
    ['SQLite: a connection uses a temporary staging table. It must disappear automatically when this connection closes.',
      'CREATE TEMP TABLE stage(id INTEGER)', 'CREATE TABLE stage(id INTEGER)'],
    ['SQLite: display numeric text codes such as 2 and 10 in ascending numeric order. All codes fit signed integers.',
      'ORDER BY CAST(code AS INTEGER)', 'ORDER BY CAST(code AS TEXT)'],
    ['SQLite: a filter should match either status for the selected team only. Both statuses occur in many teams.',
      "WHERE team = ? AND (state = 'new' OR state = 'late')", "WHERE team = ? AND state = 'new' OR state = 'late'"],
    ['SQLite: each event has a unique seq. Show the previous event time by increasing seq and NULL on the first row.',
      'LAG(ts) OVER (ORDER BY seq)', 'LEAD(ts) OVER (ORDER BY seq)'],
    ['SQLite: flags is an integer bit field. Include rows with the permission mask 4 set, even when other bits are set too.',
      'WHERE (flags & 4) = 4', 'WHERE (flags | 4) = 4'],
    ['SQLite: normalize a padded city name by removing spaces on both ends while keeping internal spaces.',
      'trim(city)', "replace(city, ' ', '')"],
    ['SQLite: update the display label and return its new value from the same statement. id is a primary key.',
      'UPDATE labels SET title = ? WHERE id = ? RETURNING title', 'UPDATE labels SET title = ? WHERE id = ? RETURNING id'],
    ['SQLite: compare nullable old and new notes. Treat two NULLs as equal, but a NULL and a string as different.',
      'WHERE old_note IS NOT new_note', 'WHERE old_note <> new_note'],
  ],
};
