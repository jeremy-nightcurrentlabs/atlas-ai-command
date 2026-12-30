type Lab = { prompt: string; answer: string };
type Scenario = { name: string; item: string; list: string; label: string; flag: string; round: number };
type Family = (scenario: Scenario) => Lab;

// Singular type, display field and boolean field. All plural routes add "s".
const resources = [
  ['Project', 'title', 'archived'],
  ['Ticket', 'subject', 'resolved'],
  ['Product', 'name', 'featured'],
  ['Invoice', 'reference', 'paid'],
  ['Report', 'title', 'published'],
  ['Workspace', 'name', 'starred'],
  ['Message', 'subject', 'read'],
  ['Order', 'reference', 'shipped'],
  ['Document', 'title', 'pinned'],
  ['Contact', 'name', 'verified'],
  ['Event', 'title', 'cancelled'],
  ['Shipment', 'reference', 'delivered'],
  ['Task', 'summary', 'completed'],
] as const;

const design: Family[] = [
  ({ item, list, label, flag, round }) => {
    const bug = `In a form, <div onClick={run}><Icon /></div> is unreachable by keyboard. Replace it with native JSX. Hide Icon from assistive tech.`;
    if (round % 3 === 1) {
      return {
        prompt: `${bug} Link to /${list}/{id} using row.id as one encoded path segment. Name the link "View ${item} " followed by row.${label}.`,
        answer: `<a href={'/${list}/' + encodeURIComponent(row.id)} aria-label={'View ${item} ' + row.${label}}>
  <Icon aria-hidden="true" />
</a>`,
      };
    }
    const toggle = round % 3 === 2;
    const action = toggle ? `Toggle ${flag} for` : ['Edit', 'Copy', 'Remove', 'Preview'][round % 4];
    return {
      prompt: `${bug} Call run(row.id) without submitting. Use the stable name "${action} ${item} " plus row.${label}.${toggle ? ` Expose row.${flag} as pressed state.` : ''}`,
      answer: `<button type="button" onClick={() => run(row.id)}
  aria-label={'${action} ${item} ' + row.${label}}${toggle ? ` aria-pressed={row.${flag}}` : ''}>
  <Icon aria-hidden="true" />
</button>`,
    };
  },
  ({ list, round }) => {
    const width = 14 + round % 9;
    const gap = 8 + 4 * (round % 5);
    const columns = 2 + round % 4;
    const fluid = round % 2 === 0;
    return {
      prompt: `Replace .${list} { display: grid; grid-template-columns: repeat(4, 300px); } in CSS. Use ${gap}px gaps and wrap long IDs. ${fluid ? `Auto-fit equal cards with a ${width}rem minimum that shrinks to fit narrower containers.` : `Start at one column, then show ${columns} equal columns from ${width * columns}rem viewport width. Allow tracks to shrink below content width.`}`,
      answer: `.${list} {
  display: grid;
  gap: ${gap}px;
  grid-template-columns: ${fluid ? `repeat(auto-fit, minmax(min(100%, ${width}rem), 1fr))` : 'minmax(0, 1fr)'};
  overflow-wrap: anywhere;
}${fluid ? '' : `
@media (min-width: ${width * columns}rem) {
  .${list} { grid-template-columns: repeat(${columns}, minmax(0, 1fr)); }
}`}`,
    };
  },
  ({ name, label, round }) => {
    const limit = 40 + 10 * (round % 9);
    const multiline = round % 2 === 1;
    return {
      prompt: `Repeated ${name}Editor instances share id="field". Write the React component body using imported useId. Return a required ${multiline ? 'textarea' : 'text input'} named ${label}, initially row.${label}, max ${limit} characters. Associate a visible label and a persistent alert for the error string. Mark invalid only on error.`,
      answer: `const id = useId();
return <>
  <label htmlFor={id}>${name} ${label}</label>
  <${multiline ? 'textarea' : 'input'} id={id} name="${label}" required maxLength={${limit}}
    defaultValue={row.${label}} aria-invalid={!!error} aria-describedby={id + '-error'} />
  <span id={id + '-error'} role="alert">{error}</span>
</>;`,
    };
  },
  ({ item, round }) => {
    const [keys, back, forward] = [
      ['Left/Right (LTR)', 'Left', 'Right'],
      ['Up/Down', 'Up', 'Down'],
      ['Left/Right (RTL, Right moves to the preceding index)', 'Right', 'Left'],
    ][round % 3];
    const wrap = round % 2 === 0;
    const count = 3 + round % 7;
    const focus = ['focusAt', 'focusTool', 'focusAction', 'focusButton'][round % 4];
    return {
      prompt: `The ${item} toolbar traps Tab. Replace its TypeScript onKeyDown(e: React.KeyboardEvent, index: number). For ${count} enabled buttons, call ${focus}(zeroBasedIndex) on Home, End and ${keys} arrows. ${wrap ? 'Wrap' : 'Clamp'} at the ends. Prevent default only for handled keys.`,
      answer: `function onKeyDown(e: React.KeyboardEvent, index: number) {
  let next: number;
  switch (e.key) {
    case 'Home': next = 0; break;
    case 'End': next = ${count - 1}; break;
    case 'Arrow${back}': next = ${wrap ? `(index + ${count - 1}) % ${count}` : 'Math.max(0, index - 1)'}; break;
    case 'Arrow${forward}': next = ${wrap ? `(index + 1) % ${count}` : `Math.min(${count - 1}, index + 1)`}; break;
    default: return;
  }
  e.preventDefault();
  ${focus}(next);
}`,
    };
  },
  ({ item, round }) => {
    const bar = `.${item}-bar`;
    const width = 32 + 2 * (round % 9);
    const truncate = round % 2 === 0;
    return {
      prompt: `Write CSS for ${bar} with .title and .actions children. Long titles push the actions off screen. Stack on small screens, use a flex row from ${width}rem, keep a 1rem gap and never shrink actions. Let the title take remaining space and ${truncate ? 'truncate on one line with an ellipsis' : 'wrap even unbroken text'}.`,
      answer: `${bar} { display: flex; flex-direction: column; gap: 1rem; }
${bar} .title {
  flex: 1 1 auto;
  min-width: 0;
  ${truncate ? 'white-space: nowrap; overflow: hidden; text-overflow: ellipsis;' : 'overflow-wrap: anywhere;'}
}
${bar} .actions { flex: none; }
@media (min-width: ${width}rem) {
  ${bar} { flex-direction: row; }
}`,
    };
  },
  ({ list, round }) => {
    const [verb, pending] = [['load', 'Loading'], ['save', 'Saving'], ['sync', 'Syncing'], ['export', 'Exporting']][round % 4];
    const progress = `${pending} ${list}...`;
    const failed = `Could not ${verb} ${list}`;
    const empty = round % 3 === 0;
    return {
      prompt: `Write JSX feedback for ${list} using phase ('pending', 'error' or 'done'), count and retry(). Keep a polite status mounted for "${progress}" while pending or "Processed: {count}" on success, blank on failure.${empty ? ` For zero on success say "No ${list}".` : ''} Announce "${failed}" urgently on failure and show a non-submit Retry button only then.`,
      answer: `<>
  <p role="status">
    {phase === 'pending' && '${progress}'}
    {phase === 'done' && ${empty ? `(count === 0 ? 'No ${list}' : 'Processed: ' + count)` : "'Processed: ' + count"}}
  </p>
  <p role="alert">{phase === 'error' && '${failed}'}</p>
  {phase === 'error' && <button type="button" onClick={retry}>Retry</button>}
</>`,
    };
  },
  ({ name, round }) => {
    const panel = ['filters', 'details', 'history', 'options', 'notes'][round % 5];
    const nested = round % 2 === 0;
    return {
      prompt: `The ${name} disclosure hides children visually but leaves them tabbable. Return JSX using existing open, setOpen, unique panelId and button ref trigger. Label the native toggle "${name} ${panel}", expose expansion and the controlled panel. Escape inside the panel must close it and restore trigger focus.${nested ? ' Stop Escape bubbling to the parent dialog.' : ''}`,
      answer: `<>
  <button type="button" ref={trigger} aria-expanded={open} aria-controls={panelId}
    onClick={() => setOpen(value => !value)}>${name} ${panel}</button>
  <div id={panelId} hidden={!open} onKeyDown={e => {
    if (e.key === 'Escape') {${nested ? '\n      e.stopPropagation();' : ''}
      setOpen(false);
      trigger.current?.focus();
    }
  }}>{children}</div>
</>`,
    };
  },
  ({ item, round }) => {
    const selector = `.${item}-link`;
    const offset = 2 + round % 4;
    const duration = 120 + 20 * (round % 7);
    const transform = round % 2 ? 'scale(1.03)' : 'translateY(-2px)';
    return {
      prompt: `Replace ${selector} { outline: none; transition: all 1s; } in CSS. Give this block link a 3px currentColor keyboard focus outline offset ${offset}px. Only when motion is allowed, animate hover to ${transform} over ${duration}ms. Transition only transform.`,
      answer: `${selector}:focus-visible { outline: 3px solid currentColor; outline-offset: ${offset}px; }
@media (prefers-reduced-motion: no-preference) {
  ${selector} { transition: transform ${duration}ms; }
  ${selector}:hover { transform: ${transform}; }
}`,
    };
  },
  ({ name, label, round }) => {
    const [field, title] = [[label, label], ['createdAt', 'created date'], ['updatedAt', 'last update'], ['id', 'ID']][round % 4];
    const [state, ascending] = [
      ["direction ('asc' or 'desc')", "direction === 'asc'"],
      ['boolean descending', '!descending'],
      ['numeric order (1 ascending or -1 descending)', 'order === 1'],
    ][round % 3];
    return {
      prompt: `Fix <td onClick={sort}>${name} ${title}</td> in a table header row. Write keyboard-accessible JSX calling sort('${field}'). Set aria-sort on the column header from ${state} only when sortKey is '${field}'. Avoid form submission.`,
      answer: `<th scope="col" aria-sort={sortKey === '${field}' ? (${ascending} ? 'ascending' : 'descending') : undefined}>
  <button type="button" onClick={() => sort('${field}')}>${name} ${title}</button>
</th>`,
    };
  },
  ({ list, round }) => {
    const width = 320 + 8 * (round % 11);
    const key = round % 2 ? 'Enter' : 'Space';
    return {
      prompt: `Write a Playwright test with test and expect imported. At ${width}x720 visit /${list}, focus the "${list} filters" button by role and open it with ${key}. Assert expanded state and that the document fits the viewport without horizontal scrolling.`,
      answer: `test('${list} keyboard filters at ${width}px', async ({ page }) => {
  await page.setViewportSize({ width: ${width}, height: 720 });
  await page.goto('/${list}');
  const toggle = page.getByRole('button', { name: '${list} filters' });
  await toggle.press('${key}');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(${width});
});`,
    };
  },
  ({ item, round }) => {
    const width = 240 + 40 * (round % 7);
    const height = width * (round % 2 === 0 ? 0.75 : 0.5);
    const lazy = round % 3 !== 0;
    return {
      prompt: `The ${item} preview shifts the page while loading. Write a responsive JSX img with intrinsic ${width}x${height}, fluid up to ${width}px. Its slot is min(100vw, ${width}px). Use /${item}-${width}.webp as fallback and offer it and /${item}-${2 * width}.webp via width descriptors. ${lazy ? 'Lazy-load this decorative thumbnail.' : 'Eagerly load this hero with supplied description as alt text.'}`,
      answer: `<img src="/${item}-${width}.webp" width={${width}} height={${height}}
  srcSet="/${item}-${width}.webp ${width}w, /${item}-${2 * width}.webp ${2 * width}w"
  sizes="(max-width: ${width}px) 100vw, ${width}px"
  style={{ maxWidth: '100%', height: 'auto' }}
  loading="${lazy ? 'lazy' : 'eager'}" alt=${lazy ? '""' : '{description}'} />`,
    };
  },
];

const react: Family[] = [
  ({ name, list, label, flag, round }) => {
    const setter = `set${name}s`;
    const [task, update] = [
      [`invert ${flag} only on the matching row`, `prev.map(row => row.id === id ? { ...row, ${flag}: !row.${flag} } : row)`],
      ['remove the matching row', 'prev.filter(row => row.id !== id)'],
      [`set only its ${label} to trimmed draft`, `prev.map(row => row.id === id ? { ...row, ${label}: draft.trim() } : row)`],
      ['prepend incoming only if id is absent (incoming.id equals id)', 'prev.some(row => row.id === id) ? prev : [incoming, ...prev]'],
    ][round % 4];
    return {
      prompt: `The ${name}List handler mutates ${list} then calls ${setter}(${list}), losing batched changes. Given id, replace both steps with one immutable React setter call using latest state. Preserve other row references and ${task}.`,
      answer: `${setter}(prev => ${update});`,
    };
  },
  ({ name, round }) => {
    const key = ['query', 'teamId', 'page'][round % 3];
    const abort = round % 2 === 0;
    const load = `load${name}s`;
    const live = abort ? '!request.signal.aborted' : 'active';
    return {
      prompt: `Fix useEffect(() => { ${load}(${key}).then(setRows); }, []) in React. Stable ${load} returns a promise. ${abort ? 'Pass an AbortSignal as argument two and abort on cleanup.' : 'The client cannot cancel. Use a per-effect live flag.'} On each ${key} change call setView with {status:'loading'}, then {status:'ready', rows} or {status:'error'}. Ignore both late outcomes after cleanup.`,
      answer: `useEffect(() => {
  ${abort ? 'const request = new AbortController();' : 'let active = true;'}
  setView({ status: 'loading' });
  ${load}(${key}${abort ? ', request.signal' : ''}).then(
    rows => { if (${live}) setView({ status: 'ready', rows }); },
    () => { if (${live}) setView({ status: 'error' }); }
  );
  return () => { ${abort ? 'request.abort();' : 'active = false;'} };
}, [${key}]);`,
    };
  },
  ({ name, label, flag, round }) => {
    const numeric = round % 2 === 1;
    const limit = 40 + 10 * (round % 9);
    const id = numeric ? "typeof x.id === 'number' && Number.isSafeInteger(x.id) && x.id > 0" : "typeof x.id === 'string' && x.id.trim() !== ''";
    return {
      prompt: `Replace an unsafe JSON cast in the React client. Write a TypeScript predicate is${name}(x: unknown) for the existing ${name} type. Accept non-array objects with ${numeric ? 'a positive safe integer' : 'a nonblank string'} id, nonblank string ${label} (max length ${limit} before trimming) and boolean ${flag}. Allow extra fields. No assertions or coercion.`,
      answer: `function is${name}(x: unknown): x is ${name} {
  return typeof x === 'object' && x !== null && !Array.isArray(x)
    && 'id' in x && ${id}
    && '${label}' in x && typeof x.${label} === 'string'
    && x.${label}.length <= ${limit} && x.${label}.trim() !== ''
    && '${flag}' in x && typeof x.${flag} === 'boolean';
}`,
    };
  },
  ({ name, list, round }) => {
    const limit = 10 + 5 * (round % 9);
    const cursor = round % 2 === 0;
    const param = cursor ? 'cursor: string' : 'offset: number';
    const key = ['q', 'term', 'search'][round % 3];
    return {
      prompt: `The React API client breaks on searches like "R&D + 5%". Write async TypeScript get${name}s(${key}: string, ${param}, signal: AbortSignal) returning Promise<${name}[]>. GET /api/${list} with encoded ${key}, ${cursor ? 'cursor' : 'offset'} and limit=${limit}. Forward cancellation, throw with status on non-2xx, validate JSON via parse${name}s(unknown).`,
      answer: `async function get${name}s(${key}: string, ${param}, signal: AbortSignal): Promise<${name}[]> {
  const params = new URLSearchParams({ ${key}, ${cursor ? 'cursor' : 'offset: String(offset)'}, limit: '${limit}' });
  const res = await fetch('/api/${list}?' + params, { signal });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return parse${name}s(await res.json());
}`,
    };
  },
  ({ list, label, flag, round }) => {
    const limit = 5 + round % 16;
    const descending = round % 3 === 1;
    const include = round % 2 ? flag : `not ${flag}`;
    const [left, right] = descending ? ['b', 'a'] : ['a', 'b'];
    return {
      prompt: `In React, const visible = ${list}.sort(compare) mutates props. Replace with useMemo. Keep only rows that are ${include} and whose string ${label} contains trimmed query ignoring case. Sort by ${label} via localeCompare ${descending ? 'descending' : 'ascending'}, then take the first ${limit}. Depend on both inputs.`,
      answer: `const visible = useMemo(() => {
  const term = query.trim().toLowerCase();
  return ${list}
    .filter(row => ${round % 2 ? '' : '!'}row.${flag} && row.${label}.toLowerCase().includes(term))
    .sort((a, b) => ${left}.${label}.localeCompare(${right}.${label}))
    .slice(0, ${limit});
}, [${list}, query]);`,
    };
  },
  ({ name, round }) => {
    const delay = 150 + 25 * (round % 15);
    const clear = round % 2 === 0;
    return {
      prompt: `Write a TypeScript React hook use${name}Search(raw: string) with imported useState and useEffect. Return the trimmed query, initially raw.trim(). Debounce subsequent changes for ${delay}ms. ${clear ? 'Clear immediately for blank input.' : 'Debounce clearing too.'} Cancel pending updates on input changes and unmount.`,
      answer: `function use${name}Search(raw: string) {
  const [query, setQuery] = useState(raw.trim());
  useEffect(() => {
    const next = raw.trim();${clear ? `
    if (!next) {
      setQuery('');
      return;
    }` : ''}
    const timer = setTimeout(() => setQuery(next), ${delay});
    return () => clearTimeout(timer);
  }, [raw]);
  return query;
}`,
    };
  },
  ({ name, list, label, flag, round }) => {
    const check = round % 2 === 0;
    const field = check ? flag : label;
    const control = check ? 'type="checkbox" checked' : 'type="text" value';
    const [when, disabled] = [
      ['row.locked is true', 'row.locked'],
      ['savingId matches row.id', 'savingId === row.id'],
      ['canEdit(row) is false', '!canEdit(row)'],
      ['a pendingIds Set contains row.id', 'pendingIds.has(row.id)'],
      ['busy is true or the row is locked via row.locked', 'busy || row.locked'],
    ][round % 5];
    return {
      prompt: `Fix ${list}.map((row, i) => <input key={i} defaultValue={row.${label}} />) in ${name}List. After reordering, edits land on the wrong row. Return the JSX map expression with stable row.id keys. Wrap each controlled ${check ? 'checkbox' : 'text input'} for row.${field} in a label showing "${field} for " and row.id. Disable when ${when}. Call update(row.id, next${check ? 'Boolean' : 'String'}) on change.`,
      answer: `${list}.map(row => (
  <label key={row.id}>
    ${field} for {row.id}
    <input ${control}={row.${field}} disabled={${disabled}}
      onChange={e => update(row.id, e.currentTarget.${check ? 'checked' : 'value'})} />
  </label>
))`,
    };
  },
  ({ name, list, flag, round }) => {
    const patch = round % 2 === 0;
    const method = patch ? 'PATCH' : 'DELETE';
    const signature = patch ? `update${name}(id: string, ${flag}: boolean)` : `delete${name}(id: string)`;
    const conflict = round % 3 === 0 ? 412 : 409;
    return {
      prompt: `The React client parses JSON after a 204 and reports failure. Write async TypeScript ${signature}: Promise<void>. ${method} /api/${list}/{id}, encoding the path segment${patch ? `, with a JSON body containing only ${flag} and the correct media type` : ' without a body'}. Throw new ConflictError() on ${conflict}, include status in other HTTP errors and accept empty success.`,
      answer: `async function ${signature}: Promise<void> {
  const res = await fetch('/api/${list}/' + encodeURIComponent(id), {
    method: '${method}'${patch ? `,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ${flag} })` : ''}
  });
  if (res.status === ${conflict}) throw new ConflictError();
  if (!res.ok) throw new Error('HTTP ' + res.status);
}`,
    };
  },
  ({ name, item, label, round }) => {
    const limit = 30 + 10 * (round % 8);
    const save = round % 2 ? `rename${name}(id, value)` : `create${name}({ ${label}: value })`;
    return {
      prompt: `Fix a React form that reloads and can stay busy after rejection. Write async onSubmit(e: React.FormEvent<HTMLFormElement>). Prevent navigation, ignore while busy. Trim draft. For empty or over ${limit} characters call setError('Invalid ${label}'). Otherwise clear error with '', setBusy(true), await ${save} and call onSaved() on success. On rejection set "Cannot save ${item}". Always release busy after saving.`,
      answer: `async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
  e.preventDefault();
  if (busy) return;
  const value = draft.trim();
  if (!value || value.length > ${limit}) return setError('Invalid ${label}');
  setError('');
  setBusy(true);
  try {
    await ${save};
  } catch {
    setError('Cannot save ${item}');
    return;
  } finally {
    setBusy(false);
  }
  onSaved();
}`,
    };
  },
  ({ name, item, round }) => {
    const id = 10 + round % 31;
    const action = ['Copy', 'Open', 'Edit'][round % 3];
    const key = round % 2 ? 'Enter' : 'Space';
    return {
      prompt: `Write one Vitest + React Testing Library test (helpers imported) for <${name}Action id={${id}} onAction={fn} />. Its only tab stop is a button named "${action} ${item} ${id}". Use userEvent to Tab there, verify focus by role and name, press ${key} and verify exactly one call with numeric id ${id}.`,
      answer: `it('${action} ${item} with ${key}', async () => {
  const user = userEvent.setup();
  const fn = vi.fn();
  render(<${name}Action id={${id}} onAction={fn} />);
  await user.tab();
  expect(screen.getByRole('button', { name: '${action} ${item} ${id}' })).toHaveFocus();
  await user.keyboard('${key === 'Enter' ? '{Enter}' : '[Space]'}');
  expect(fn).toHaveBeenCalledTimes(1);
  expect(fn).toHaveBeenCalledWith(${id});
});`,
    };
  },
  ({ name, round }) => {
    const reject = round % 2 === 0;
    const key = ['filter', 'query', 'tag'][round % 3];
    return {
      prompt: `Write a Vitest regression test using imported renderHook and act. use${name}s(${key}: string) returns {rows, error}. The mock already routes 'a' and 'ab' to deferred promises first and second. Rerender from 'a' to 'ab', resolve second with freshRows, then ${reject ? 'reject first with an Error' : 'resolve first with staleRows'}. Assert fresh rows and null error survive. Fixtures exist.`,
      answer: `it('ignores late ${name} ${reject ? 'failure' : 'success'}', async () => {
  const { result, rerender } = renderHook(
    (${key}: string) => use${name}s(${key}), { initialProps: 'a' }
  );
  rerender('ab');
  await act(async () => { second.resolve(freshRows); });
  await act(async () => { first.${reject ? "reject(new Error('late'))" : 'resolve(staleRows)'}; });
  expect(result.current).toEqual({ rows: freshRows, error: null });
});`,
    };
  },
];

export function clientLab(topic: 'design' | 'react', serial: number): Lab {
  if (!Number.isSafeInteger(serial) || serial < 0) throw new RangeError('Expected a non-negative safe integer serial');
  const families = topic === 'design' ? design : react;
  const round = Math.floor(serial / families.length);
  // Coprime cycles let each family visit every resource before repeating a pairing.
  const [name, label, flag] = resources[serial % resources.length];
  const item = name.toLowerCase();
  return families[serial % families.length]({ name, item, list: item + 's', label, flag, round });
}
