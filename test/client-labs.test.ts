import assert from 'node:assert/strict';
import { stripTypeScriptTypes } from 'node:module';
import test from 'node:test';
import { clientLab } from '../src/core/academy/client-labs.ts';

const families = 11;
const design = (slot: number, round = 0) => clientLab('design', slot + round * families).answer;
const react = (slot: number, round = 0) => clientLab('react', slot + round * families).answer;

for (const topic of ['design', 'react'] as const) {
  test(`${topic} labs are deterministic, compact and varied within each family`, () => {
    const prompts = new Set<string>();
    const answers = new Set<string>();
    for (let serial = 0; serial < 1024; serial++) {
      const lab = clientLab(topic, serial);
      const { prompt, answer } = lab;
      assert.deepEqual(clientLab(topic, serial), { prompt, answer });
      assert.ok(prompt.trim() && answer.trim());
      assert.doesNotMatch(prompt + answer, /<\||\|>|\x60{3}|\$\{|\[object Object\]/);
      // A stricter byte ceiling leaves headroom for the prompt/answer separator.
      assert.ok(Buffer.byteLength(prompt + answer) < 1000, `serial ${serial}`);
      assert.ok(answer.length < 450, `serial ${serial}`);
      prompts.add(prompt);
      answers.add(answer);
    }
    assert.ok(prompts.size >= 900);
    assert.ok(answers.size >= 900);
    for (let slot = 0; slot < families; slot++) {
      const variants = Array.from({ length: 20 }, (_, round) => clientLab(topic, slot + round * families).answer);
      assert.equal(new Set(variants).size, variants.length, `slot ${slot}`);
    }
  });
}

test('serials must be non-negative safe integers', () => {
  for (const serial of [-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => clientLab('react', serial), RangeError);
  }
  assert.ok(clientLab('design', Number.MAX_SAFE_INTEGER).answer);
});

test('Node parses the TypeScript answers without executing any generated code', () => {
  for (let round = 0; round < 26; round++) {
    // JSX and CSS have separate checks below. Node only parses plain TypeScript.
    for (const slot of [3, 9]) stripTypeScriptTypes(design(slot, round));
    for (const slot of [0, 1, 2, 3, 4, 5, 7, 8, 10]) stripTypeScriptTypes(react(slot, round));
  }
});

// Check the order of relevant code fragments without running the snippets.
function assertInOrder(code: string, ...parts: string[]) {
  let start = 0;
  for (const part of parts) {
    const index = code.indexOf(part, start);
    assert.ok(index >= 0, `Expected ${part} after position ${start} in:\n${code}`);
    start = index + part.length;
  }
}

test('controls have native keyboard behavior, names, state and associated errors', () => {
  assertInOrder(design(0), '<button type="button"', 'run(row.id)', 'aria-label=', 'row.title', 'aria-hidden="true"');
  assertInOrder(design(0, 1), '<a href=', 'encodeURIComponent(row.id)', 'aria-label=', 'aria-hidden="true"');
  assertInOrder(design(0, 2), 'aria-pressed={row.verified}');
  for (const round of [0, 1]) {
    assertInOrder(
      design(2, round),
      'const id = useId()',
      'htmlFor={id}',
      round === 0 ? '<input id={id}' : '<textarea id={id}',
      'required maxLength=',
      'aria-invalid={!!error}',
      "aria-describedby={id + '-error'}",
      `<span id={id + '-error'} role="alert">{error}</span>`,
    );
  }
  assertInOrder(design(8), '<th scope="col" aria-sort=', "'ascending' : 'descending') : undefined");
  assertInOrder(design(8, 1), '!descending', '<button type="button"', "sort('createdAt')");
});

test('toolbar handles boundaries in both reading directions and leaves Tab alone', () => {
  assertInOrder(design(3), "'ArrowLeft': next = (index + 2) % 3");
  assertInOrder(design(3, 1), "'ArrowDown': next = Math.min(3, index + 1)");
  assertInOrder(design(3, 2), "'ArrowLeft': next = (index + 1) % 5");
  for (const round of [0, 1, 2]) {
    const handler = design(3, round);
    assert.doesNotMatch(handler, /Tab/);
    assertInOrder(handler, "case 'Home':", "case 'End':", 'default: return;', 'e.preventDefault()', '(next)');
  }
  const panel = design(6);
  assertInOrder(panel, 'aria-expanded={open}', 'aria-controls={panelId}', 'id={panelId}', 'hidden={!open}');
  assertInOrder(panel, "'Escape'", 'stopPropagation()', 'setOpen(false)', 'trigger.current?.focus()');
});

test('responsive CSS and image examples honor the requested breakpoints and motion settings', () => {
  assertInOrder(design(1), 'repeat(auto-fit, minmax(min(100%, 14rem), 1fr))');
  assertInOrder(design(1, 1), '@media (min-width: 45rem)', 'repeat(3, minmax(0, 1fr))');
  assertInOrder(design(4), 'min-width: 0;', 'text-overflow: ellipsis;', 'flex-direction: row');
  assertInOrder(design(4, 1), 'overflow-wrap: anywhere');
  assertInOrder(design(7), ':focus-visible', 'prefers-reduced-motion: no-preference', 'transition: transform 120ms');
  assertInOrder(design(10), 'width={240} height={180}', '240w,', '480w"', 'loading="eager" alt={description}');
  assertInOrder(design(10, 1), 'loading="lazy" alt=""');
});

test('status, error and retry UI pair with guarded success and failure paths', () => {
  assertInOrder(design(5), 'role="status"', "phase === 'done' && (count === 0", 'role="alert"');
  assertInOrder(design(5), `phase === 'error' && <button type="button" onClick={retry}>`);
  for (const round of [0, 1]) {
    const guard = round === 0 ? 'if (!request.signal.aborted)' : 'if (active)';
    assertInOrder(
      react(1, round),
      "setView({ status: 'loading' })",
      round === 0 ? 'loadTickets(query, request.signal)' : 'loadTasks(teamId)',
      `${guard} setView({ status: 'ready', rows })`,
      `${guard} setView({ status: 'error' })`,
      round === 0 ? 'request.abort()' : 'active = false;',
      round === 0 ? '[query]' : '[teamId]',
    );
  }
  assertInOrder(react(5), 'if (!next)', 'setTimeout(', '150);', 'return () => clearTimeout(timer)', '[raw]');
  assert.doesNotMatch(react(5, 1), /if \(!next\)/);
});

test('React updates preserve identity, sort a copy and keep controlled fields attached to the right id', () => {
  assertInOrder(react(0), 'setProjects(prev => prev.map(', 'row.id === id ? { ...row, archived: !row.archived } : row');
  assertInOrder(react(0, 1), 'prev.filter(row => row.id !== id)');
  assertInOrder(react(4), 'useMemo(', '.filter(', '.sort(', '.slice(0, 5)', '[reports, query]');
  assertInOrder(react(6), 'key={row.id}', 'checked={row.read}', 'disabled={row.locked}', 'update(row.id, e.currentTarget.checked)');
  assertInOrder(react(6, 1), 'value={row.title}', 'disabled={savingId === row.id}', 'update(row.id, e.currentTarget.value)');
  assertInOrder(react(8), 'preventDefault()', 'if (busy) return;', 'await createDocument', 'catch', 'finally', 'setBusy(false)', 'onSaved()');
});

test('wire contracts validate fields, encode parameters and avoid parsing a 204 response', () => {
  const guard = react(2);
  assertInOrder(guard, 'x: unknown): x is Product', 'x !== null && !Array.isArray(x)', "typeof x.id === 'string'");
  assertInOrder(guard, "x.name.length <= 40 && x.name.trim() !== ''", "typeof x.featured === 'boolean'");
  assertInOrder(react(2, 1), 'Number.isSafeInteger(x.id) && x.id > 0');
  assertInOrder(react(3), "URLSearchParams({ q, cursor, limit: '10' })");
  assertInOrder(react(3, 1), 'offset: String(offset)', "fetch('/api/tickets?' + params, { signal })", 'if (!res.ok) throw', 'parseTickets(await res.json())');
  assertInOrder(react(7), 'encodeURIComponent(id)', "'PATCH'", 'application/json', 'JSON.stringify({ shipped })');
  assertInOrder(react(7, 1), "'DELETE'", 'res.status === 409', '!res.ok');
  assert.doesNotMatch(react(7) + react(7, 1), /res\.json\(/);
});

test('generated regression tests assert observable keyboard, layout and request outcomes', () => {
  assertInOrder(design(9), 'width: 320', "press('Space')", "'aria-expanded', 'true'", 'scrollWidth', 'toBeLessThanOrEqual(320)');
  assertInOrder(react(9), 'user.tab()', "getByRole('button'", 'toHaveFocus()', "user.keyboard('[Space]')");
  assertInOrder(react(9), 'toHaveBeenCalledTimes(1)', 'toHaveBeenCalledWith(10)');
  assertInOrder(react(10), "rerender('ab')", 'second.resolve(freshRows)', 'first.reject(', 'rows: freshRows, error: null');
  assertInOrder(react(10, 1), 'second.resolve(freshRows)', 'first.resolve(staleRows)', 'expect(result.current)');
});
