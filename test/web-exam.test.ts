import assert from 'node:assert/strict';
import { test } from 'node:test';
import { webExam } from '../src/core/academy/web-exam.ts';

// Check the patch itself, independently of the seed and the assigned digit.
const fixes: Record<string, string> = {
  'web-design-toolbar': '.title { min-width: 0 }',
  'web-design-gallery': 'repeat(auto-fit, minmax(200px, 1fr))',
  'web-design-field-hint': 'aria-describedby="hint"',
  'web-design-thumbnails': 'img { object-fit: cover }',
  'web-design-chapter-links': 'h2 { scroll-margin-top: 64px }',
  'web-design-preview': 'type="button"',
  'web-design-localization': 'inset-inline-end: 12px',
  'web-design-sidebar': '@container pane (width < 480px)',
  'web-react-search': 'return () => { live = false }',
  'web-react-basket': 'setQty(q => q + n)',
  'web-react-drafts': 'key={t.projectId + "/" + t.number}',
  'web-react-room': 'return () => { room.off("post", onPost) }',
  'web-react-invoice': '[lines, rate]',
  'web-react-opt-in': 'e => setEnabled(e.target.checked)',
  'web-react-preferences': '({ ...p, ui: { ...p.ui, color: next } })',
  'web-react-popover': 'useLayoutEffect(measure, [])',
  'web-node-upload': 'req.setEncoding("utf8").on("data", c => body += c)',
  'web-node-exports': 'return Promise.all(ids.map(id => render(id)))',
  'web-node-template': 'new URL("./email.html", import.meta.url)',
  'web-node-missing-order': 'return res.status(404).json({ error: "missing" })',
  'web-node-frames': 'Buffer.from(buf.subarray(0, n))',
  'web-node-startup': 'await Promise.all([once(bus, "open"), once(bus, "ready")])',
  'web-node-filters': 'p.getAll("tag")',
  'web-node-receipts': 'flag = "wx"',
  'web-data-open-tickets': "LEFT JOIN tickets t ON t.agent = a.id AND t.state = 'open'",
  'web-data-feed': 'score < :s OR (score = :s AND id > :i)',
  'web-data-mailing-list': 'WHERE NOT EXISTS (SELECT 1 FROM opt_out o WHERE o.user_id = u.id)',
  'web-data-stock': 'qty = qty - :n WHERE sku = :sku AND qty >= :n',
  'web-data-bookings': 'WHERE a < :end AND b > :start',
  'web-data-leaderboard': 'DENSE_RANK() OVER (PARTITION BY league ORDER BY score DESC)',
  'web-data-order-totals': '(SELECT SUM(x.amount) FROM payments x WHERE x.order_id = o.id)',
  'web-data-external-id': 'JSON.stringify({ id })',
};

function readPrompt(prompt: string) {
  const [issue = '', ...lines] = prompt.split('\n');
  assert.ok(issue.trim());
  assert.equal(lines.pop(), 'Which patch fixes the bug? Reply with a single digit (0-3) only.');
  assert.equal(lines.length, 4);
  const choices = lines.map((line, digit) => {
    assert.ok(line.startsWith(`${digit}) `));
    const patch = line.slice(3).trim();
    assert.ok(patch);
    return patch;
  });
  assert.equal(new Set(choices).size, 4);
  return { issue, choices };
}

test('web exam has 32 distinct review tasks with four unmarked patches each', () => {
  const exam = webExam(0);
  assert.equal(exam.length, 32);
  assert.deepEqual(new Set(exam.map(({ id }) => id)), new Set(Object.keys(fixes)));
  const issues = new Set<string>();
  const patchSets = new Set<string>();
  for (const { id, topic, prompt, correct } of exam) {
    assert.ok(id.startsWith(`web-${topic}-`));
    const { issue, choices } = readPrompt(prompt);
    const fix = fixes[id];
    assert.ok(fix, id);
    assert.equal(choices[correct], fix, id);
    assert.ok(!issue.includes(fix), id);
    assert.doesNotMatch(prompt, /\b(?:answer|correct|solution)\b|[✓✅]/i);
    issues.add(issue);
    patchSets.add(choices.sort().join('\n'));
  }
  assert.equal(issues.size, 32);
  assert.equal(patchSets.size, 32);
});

test('each seed assigns every digit twice within each topic', () => {
  for (const seed of [-1, 0, 1, 42, 1001, Number.MAX_SAFE_INTEGER]) {
    const exam = webExam(seed);
    for (const topic of ['design', 'react', 'node', 'data']) {
      const digits = exam.filter((item) => item.topic === topic).map((item) => item.correct);
      assert.deepEqual(digits.sort(), [0, 0, 1, 1, 2, 2, 3, 3], `${seed} / ${topic}`);
    }
  }
});

test('same seed reproduces the entire exam even after other draws and caller edits', () => {
  const first = webExam(17);
  const copy = webExam(17);
  assert.deepEqual(copy, first);
  for (const item of copy) item.prompt = '';
  assert.notDeepEqual(webExam(18), first);
  assert.deepEqual(webExam(17), first);
});

test('seeds shuffle both fixes and distractors while preserving the issues and answer key', () => {
  const exams = Array.from({ length: 32 }, (_, seed) => webExam(seed));
  for (const [index, item] of webExam(0).entries()) {
    const original = readPrompt(item.prompt);
    const positions = new Set<number>();
    const orders = new Set<string>();
    for (const exam of exams) {
      const question = exam[index];
      assert.ok(question, item.id);
      assert.equal(question.id, item.id);
      assert.equal(question.topic, item.topic);
      const { issue, choices } = readPrompt(question.prompt);
      assert.equal(issue, original.issue);
      assert.equal(choices[question.correct], fixes[item.id], item.id);
      assert.deepEqual(new Set(choices), new Set(original.choices));
      positions.add(question.correct);
      orders.add(choices.filter((_, digit) => digit !== question.correct).join('\n'));
    }
    assert.equal(positions.size, 4, item.id);
    assert.ok(orders.size > 1, item.id);
  }
});
