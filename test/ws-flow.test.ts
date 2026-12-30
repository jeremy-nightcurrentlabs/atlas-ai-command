// Ask Atlas on the Workspace screen: ways of working in steps, and who does what. The words and choices that need no window.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers.ts';
import { WAYS, waysFor, wayWords, flowList, oneFlow, stepNow, answerJob, isPlanJob, isEnded, saysGo, helpersOf, planWords } from '../src/ui/ws-flow.js';
import { onlineIn, sentWords, teamWords } from '../src/ui/ws-team.js';

const read = (f: string) => fs.readFileSync(path.join(ROOT, 'src', 'ui', f), 'utf8');
const steps = (plan: string, build: string, check: string) => [
  { id: 'plan', title: 'Plan', state: plan, jobId: 'p1' },
  { id: 'build', title: 'Build', state: build, jobId: 'b1' },
  { id: 'check', title: 'Check', state: check },
];

test('a folder that is look only offers only the ways that change nothing', () => {
  assert.deepEqual(
    waysFor(false).map(w => w.kind),
    ['review', 'explain'],
  );
  assert.equal(waysFor(true).length, 6);
  for (const w of WAYS) assert.match(wayWords(w), w.change ? /You say when/ : /Nothing is changed/);
  assert.deepEqual(
    WAYS.filter(w => !w.goal).map(w => w.kind),
    ['build', 'fix'],
    'only these cannot start without words',
  );
});

test('the job that is followed is the one of the step that goes on, and checking belongs to building', () => {
  assert.equal(stepNow({ steps: steps('running', 'todo', 'todo') }).jobId, 'p1');
  assert.equal(stepNow({ steps: steps('done', 'running', 'todo') }).jobId, 'b1');
  assert.equal(stepNow({ steps: steps('done', 'done', 'running') }).jobId, 'b1');
  assert.equal(stepNow({ steps: steps('done', 'done', 'done') }).jobId, '');
  const flow = { state: 'stopped', steps: steps('done', 'done', 'done') };
  assert.equal(answerJob(flow), 'b1');
  assert.equal(isPlanJob(flow, 'p1'), true);
  assert.equal(isPlanJob(flow, 'b1'), false);
  assert.equal(isPlanJob(undefined, 'p1'), false);
  assert.equal(isEnded(flow), true);
  assert.equal(isEnded({ state: 'waiting' }), false);
});

test('flows are read from an answer of the core with or without a name around them', () => {
  assert.equal(flowList([{ id: 'a' }, null]).length, 1);
  assert.equal(flowList({ flows: [{ id: 'a' }] }).length, 1);
  assert.deepEqual(flowList(null), []);
  assert.equal(oneFlow({ flow: { id: 'a' } }).id, 'a');
  assert.equal(oneFlow({ id: 'b' }).id, 'b');
  assert.equal(oneFlow({}), null);
});

test('only a plain yes starts the work, anything more is a wish for the plan', () => {
  for (const yes of ['yes', 'OK!', ' Go ahead. ', 'do it']) assert.equal(saysGo(yes), true, yes);
  for (const no of ['yes, but in blue', 'go back', 'no', 'ok add a map', '']) assert.equal(saysGo(no), false, no);
});

test('checkers and testers stand under the check, the others under the building', () => {
  const all = ['looker', 'builder', 'checker', 'tester'].map(role => ({ role }));
  assert.deepEqual(
    helpersOf('build', all).map(p => p.role),
    ['looker', 'builder'],
  );
  assert.deepEqual(
    helpersOf('check', all).map(p => p.role),
    ['checker', 'tester'],
  );
  assert.deepEqual(helpersOf('plan', all), []);
});

test('who does what says where code goes, each company once, and nothing when none goes out', () => {
  const choices = [
    { id: 'w', name: 'Writer', online: false },
    { id: 'c', name: 'Claude', online: true, company: 'Anthropic' },
    { id: 'd', name: 'Claude small', online: true, company: 'Anthropic' },
    { id: 'g', name: 'Gemini', online: true, company: 'Google' },
  ];
  const team = { plan: 'c', build: 'w', check: 'd', expert: 'g', online: 'ask' };
  assert.equal(onlineIn(team, choices).length, 3);
  assert.match(sentWords(team, choices), /sent over the internet to Anthropic and Google\./);
  assert.equal(sentWords({ ...team, online: 'never' }, choices), '');
  assert.equal(sentWords({ plan: 'w', build: '', check: '', expert: '', online: 'always' }, choices), '');
  assert.deepEqual(
    teamWords({ ...team, plan: 'gone', check: '', expert: '' }, choices).map(x => x.part),
    ['Building'],
  );
});

test('the screens hear of flows, and nothing of a model is written into the page as code', () => {
  const app = read('app.js');
  assert.match(app, /\bflow: \[\]/);
  assert.match(app, /for \(const ev of \[[^\]]*'flow'/);
  for (const f of ['ws-flow.js', 'ws-team.js']) assert.doesNotMatch(read(f), /innerHTML|insertAdjacentHTML|outerHTML/, f);
  assert.doesNotMatch(read('workspace.js'), /codeforge/i);
});

test('the parts of a plan stand on lines of their own, also when the model left no empty lines', () => {
  assert.equal(
    planWords('What you get: a page.\nSteps:\n1. Make it: quickly.\nFiles:\n- a.js: new'),
    '\n**What you get:** a page.\n\n**Steps:**\n1. Make it: quickly.\n\n**Files:**\n- a.js: new',
  );
});
