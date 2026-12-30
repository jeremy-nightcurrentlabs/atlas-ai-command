import type { Topic } from './goals.ts';

type WebTopic = Exclude<Topic, 'ai'>;
type Pair = [string | number, string | number];
type Example = [input: unknown[], observed: unknown, expected?: unknown];
type Family = (serial: number) => ReturnType<typeof repair>;
type Families = [Family, Family, Family, Family];

// A passing control has just one output. The failing cases must distinguish
// the full repair from either single edit as well as from the original.
function repair(task: string, code: string, broken: Pair, fixed: Pair, ...examples: Example[]) {
  const rejected = JSON.stringify(broken.map(String));
  const evidence = examples.map(([input, observed, expected]) => {
    const test = `${JSON.stringify(input)} got ${JSON.stringify(observed)}`;
    return expected === undefined ? `PASS ${test}` : `FAIL ${test} expected ${JSON.stringify(expected)}`;
  });
  const prompt = [
    task,
    code,
    `Broken tokens ${rejected}`,
    ...evidence,
    'Fill both blanks in order. Return only a JSON array of two strings, one code token per string. Omit surrounding code.',
  ].join('\n');
  return { prompt, answer: JSON.stringify(fixed.map(String)), rejected };
}

const design: Families = [
  s => {
    const left = 160 + 8 * (s % 13);
    const right = 220 + 10 * (s % 17);
    const divider = 4 + (s % 5);
    const width = left + divider + right + 100;
    return repair(
      `Split pane layout. Clamp the left width in px for [containerWidth, dragX]. Keep at least ${left}px left and ${right}px right plus a ${divider}px divider.`,
      '(width, x) => Math.max(__1__, Math.min(x, width - __2__))',
      [left - 20, right], [left, right + divider],
      [[width, 0], left - 20, left],
      [[width, width], width - right, left + 100],
      [[width, left + 30], left + 30],
    );
  },
  s => {
    const max = 6 + (s % 31);
    const full = 'a'.repeat(max);
    return repair(
      `Profile form. Accept a handle of 1 to ${max} UTF-16 code units after stripping whitespace from both ends. Use a String method.`,
      'raw => { const n = raw.__1__().length; return n > 0 && n <= __2__; }',
      ['trimStart', max - 1], ['trim', max],
      [[full], false, true],
      [['  ' + full.slice(1) + '  '], false, true],
      [['   '], false],
      [[full + 'b'], false],
    );
  },
  s => {
    const page = ['page', 'cursor', 'offset', 'after', 'start', 'skip', 'from', 'next', 'pg'][s % 9];
    const key = ['tag', 'view', 'team', 'region', 'author'][s % 5];
    const id = 12 + (s % 83);
    return repair(
      `Filter navigation. For [query, value], replace all ${key} values with one, reset the ${page} parameter and preserve other parameters.`,
      `(query, value) => { const p = new URLSearchParams(query); p.__1__("${key}", value); p.delete("__2__"); return p.toString(); }`,
      ['append', 'sort'], ['set', page],
      [[`${key}=old&sort=asc&${page}=${id}`, 'new'], `${key}=old&${page}=${id}&${key}=new`, `${key}=new&sort=asc`],
      [['', 'a b'], `${key}=a+b`],
    );
  },
  s => {
    const total = 27 + 2 * (s % 37);
    const attrs = (percent: number) => ({ 'aria-valuenow': percent });
    return repair(
      `Accessibility. Update a progressbar with range 0 to 100. Given completed files out of ${total}, expose only whole percentages, rounding down.`,
      'done => ({ "aria-valuenow": Math.min(100, Math.__1__(100 * done / __2__)) })',
      ['ceil', total - 1], ['floor', total],
      [[1], attrs(Math.ceil(100 / (total - 1))), attrs(Math.floor(100 / total))],
      [[total - 1], attrs(100), attrs(Math.floor((100 * (total - 1)) / total))],
      [[0], attrs(0)],
      [[total], attrs(100)],
    );
  },
];

const react: Families = [
  s => {
    const step = 2 + (s % 13);
    const cap = 150 + 5 * (s % 29);
    return repair(
      `React zoom updater. Tests give [initial zoom, steps] and read the new zoom. Each step adds ${step} percentage points up to ${cap}%.`,
      'steps => setZoom(prev => Math.min(__1__, prev + steps * __2__))',
      [cap + 20, step - 1], [cap, step],
      [[100, 2], 100 + 2 * (step - 1), 100 + 2 * step],
      [[cap, 1], cap + step - 1, cap],
      [[100, 0], 100],
    );
  },
  s => {
    const status = [202, 429, 503][s % 3];
    const seconds = 2 + (s % 41);
    const minimum = seconds * 1000;
    return repair(
      `React polling hook. poll() resolves to {status, retryMs} from each test pair. Retry only HTTP ${status}, using retryMs with a ${seconds}-second minimum. Set delay in ms or null to stop.`,
      'async () => { const r = await poll(); setDelay(r.status === __1__ ? Math.max(__2__, r.retryMs) : null); }',
      [200, seconds], [status, minimum],
      [[status, minimum - 500], null, minimum],
      [[status, minimum + 500], null, minimum + 500],
      [[200, 0], seconds, null],
      [[404, 0], null],
    );
  },
  s => {
    const count = 3 + (s % 29);
    const ids = Array.from({ length: count + 1 }, (_, i) => 11 + (s % 31) + i);
    const visible = ids.slice(0, count);
    return repair(
      `React list preview. Return the first ${count} IDs without changing props. Tests render twice with the same array and report both lists.`,
      'ids => ids.__1__(0, __2__)',
      ['splice', count - 1], ['slice', count],
      [[ids], [ids.slice(0, count - 1), ids.slice(count - 1)], [visible, visible]],
      [[[]], [[], []]],
    );
  },
  s => {
    const kind = ['room', 'desk', 'panel', 'layer', 'track', 'scene', 'file'][s % 7];
    const name = kind[0].toUpperCase() + kind.slice(1);
    const event = ['select', 'open', 'activate', 'choose', 'focus'][s % 5] + name;
    const field = kind + 'Id';
    const id = 71 + (s % 53);
    const action = { type: event, [field]: id, index: 2 };
    return repair(
      `React useReducer stores the active ${kind} ID. Tests give [state, action]. Only ${event} changes selection. Use the ID field, never the position.`,
      '(state, action) => action.type === "__1__" ? action.__2__ : state',
      ['hover' + name, 'index'], [event, field],
      [[9, action], 9, id],
      [[9, { ...action, type: 'hover' + name }], 2, 9],
      [[9, { type: 'blur' }], 9],
    );
  },
];

const node: Families = [
  s => {
    const min = 2 + (s % 43);
    return repair(
      `Node bulk order validation. Accept a nonempty array only when every quantity is a safe integer of at least ${min}.`,
      'qty => Array.isArray(qty) && qty.length > 0 && qty.__1__(n => Number.isSafeInteger(n) && n >= __2__)',
      ['some', min - 1], ['every', min],
      [[[min, 0]], true, false],
      [[[min - 1]], true, false],
      [[[min, min + 0.5]], true, false],
      [[[min, min + 1]], true],
      [[[]], false],
      [[null], false],
    );
  },
  s => {
    const seconds = 3 + (s % 47);
    const start = 1000 + (s % 89);
    const entry = { storedAt: start, lastRead: start + 500 };
    const expires = start + seconds * 1000;
    return repair(
      `Node cache. For [entry, now] in ms, reuse an entry for ${seconds} seconds from insertion. Reads never extend its lifetime. Miss at expiry.`,
      '(entry, now) => now - entry.__1__ < __2__',
      ['lastRead', seconds], ['storedAt', seconds * 1000],
      [[entry, expires - 1], false, true],
      [[entry, expires], false],
      [[entry, start + 500], true],
    );
  },
  s => {
    const slots = 2 + (s % 31);
    const a = 10 + (s % 67);
    return repair(
      `Node worker pool with ${slots} slots. For [busy workers, FIFO queue], remove and return only the jobs that can start now. Clamp free slots at zero.`,
      '(busy, queue) => queue.splice(0, Math.__1__(0, __2__ - busy))',
      ['min', slots + 1], ['max', slots],
      [[slots - 1, [a, a + 1]], [], [a]],
      [[0, [a, a + 1]], [], [a, a + 1]],
      [[slots, [a]], []],
    );
  },
  s => {
    const size = 3 + (s % 23);
    const ids = Array.from({ length: size + 1 }, (_, i) => 20 + (s % 37) + i);
    const page = ids.slice(0, size);
    return repair(
      `Node pagination. The store fetches up to ${size + 1} IDs. Return [first ${size} IDs or fewer, hasMore]. A full page alone does not prove another exists.`,
      'ids => { const size = __1__; return [ids.slice(0, size), ids.length __2__ size]; }',
      [size - 1, '>='], [size, '>'],
      [[page], [page.slice(0, -1), true], [page, false]],
      [[ids], [page.slice(0, -1), true], [page, true]],
      [[[ids[0]]], [[ids[0]], false]],
    );
  },
];

const data: Families = [
  s => {
    const page = 2 + (s % 5);
    const size = 2 + (s % 6);
    const offset = (page - 1) * size;
    const ids = Array.from({ length: offset + 2 * size + 1 }, (_, i) => 40 + (s % 43) + i);
    const newest = ids.toReversed();
    return repair(
      `SQLite alerts(id INTEGER PRIMARY KEY). Input is the ID list. Return IDs newest first (largest first), page ${page} of size ${size}. Pages start at 1.`,
      'SELECT id FROM alerts ORDER BY id DESC LIMIT __1__ OFFSET __2__;',
      [size + 1, page * size], [size, offset],
      [ids, newest.slice(offset + size), newest.slice(offset, offset + size)],
      [[ids[0]], []],
    );
  },
  s => {
    const station = 11 + (s % 67);
    const low = 2 + (s % 23);
    const high = low + 8;
    const peak = s % 2 === 0;
    const [record, sample] = peak ? [low, high] : [high, low];
    return repair(
      `SQLite readings(station PRIMARY KEY, record, sample). Update only station ${station}, keeping the ${peak ? 'larger' : 'smaller'} value. Use an uppercase function. Return [station, record] pairs.`,
      'UPDATE readings SET record = __1__(record, sample) WHERE station = __2__ RETURNING station, record;',
      [peak ? 'MIN' : 'MAX', station + 1], [peak ? 'MAX' : 'MIN', station],
      [[[station, record, sample], [station + 1, sample, record]], [[station + 1, record]], [[station, sample]]],
      [[[station + 2, record, sample]], []],
    );
  },
  s => {
    const min = 6 + (s % 53);
    return repair(
      `SQLite parcels(aisle, kg). Given these rows, report [aisle, total kg] for aisles with at least ${min} kg in all. Use an uppercase aggregate.`,
      'SELECT aisle, __1__(kg) AS total FROM parcels GROUP BY aisle HAVING total >= __2__ ORDER BY aisle;',
      ['MAX', min + 1], ['SUM', min],
      [[[1, 2], [1, min - 2], [2, min], [3, min + 1]], [[3, min + 1]], [[1, min], [2, min], [3, min + 1]]],
      [[[4, min - 1]], []],
    );
  },
  s => {
    const currency = ['EUR', 'GBP', 'CAD', 'CHF', 'AUD', 'NZD', 'HKD', 'SGD', 'MXN', 'BRL', 'ZAR'][s % 11];
    const [plan, other] = s % 2 ? ['retail', 'trade'] : ['trade', 'retail'];
    const price = 140 + (s % 71);
    const prices = [[1, currency, price], [2, currency, price + 20], [1, 'USD', 300], [2, 'USD', 330]];
    return repair(
      `SQLite input [products(id,retail,trade), prices(plan,currency,cents)]. Return [id,cents] for each product's ${plan} plan in ${currency}. Match both plan and currency.`,
      "SELECT p.id, r.cents FROM products p JOIN prices r ON r.plan = p.__1__ AND r.currency = '__2__' ORDER BY p.id;",
      [other, 'USD'], [plan, currency],
      [[[[7, 1, 2]], prices], [[7, plan === 'retail' ? 330 : 300]], [[7, plan === 'retail' ? price : price + 20]]],
      [[[[8, 3, 4]], prices], []],
    );
  },
];

const families: Record<WebTopic, Families> = { design, react, node, data };

export function decisionLab(topic: WebTopic, serial: number, variant: number) {
  const make = families[topic][(variant >>> 0) % 4];
  return { topic, ...make(serial >>> 0) };
}
