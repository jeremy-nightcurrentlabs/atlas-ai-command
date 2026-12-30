import assert from 'node:assert/strict';
import { test } from 'node:test';
import { libraryRows } from '../src/ui/academy-library.js';

const version = (id: string, sha256: string) => ({
  id, name: id, versions: [{version: 1, sha256, addedAt: 1, passed: {m: []}}],
});

function sample() {
  return {
    night: {run: {best: {sha256: 'best'}, seed: 'seed', grade: {stock:8,adapter:14}}},
    adapters: [{sha256:'step', night:true, at:4}, {sha256:'best',night:true,at:3}, {sha256:'best',night:true,at:2}],
    managed: {on:true, adapters:[version('old','seed'),version('new','best')],brains:[{id:'m',active:{id:'old',version:1,strength:1}}]},
    tests: {history:[{ref:'old@1',strength:1.5}],diagnostics:[{ref:'old@1',strength:1}]},
  };
}

test('a web score stays with its matching hash after a new run',()=>{
  const state:any=sample();
  state.night.previous=[{best:{sha256:'seed'},web:{of:64,adapter:43}}];
  const rows=libraryRows(state);
  assert.equal(rows.find(r=>r.hash==='seed')!.web.adapter,43);
  assert.equal(rows.find(r=>r.hash==='best')!.web,undefined);
});

test('best checkpoint is first even with an older import first and repeated files', () => {
  const rows = libraryRows(sample());
  assert.deepEqual(rows.map(r=>r.hash),['best','step','seed']);
  assert.equal(rows[0].ref,'new@1');
  assert.equal(rows[0].best,true);
  assert.equal(rows[1].intermediate,true);
  assert.equal(rows[2].seed,true);
});

test('a test and active model for the starting version never appear on the overnight version', () => {
  const [best,,seed] = libraryRows(sample());
  assert.equal(best.grade.adapter,14);
  assert.equal(best.logic,undefined);
  assert.equal(best.active.length,0);
  assert.equal(seed.active[0].id,'m');
  assert.equal(seed.check.strength,1.5);
  assert.equal(seed.logic.strength,1);
  assert.equal(seed.grade,undefined);
});

test('saved versions remain visible before import and if CodeForge cannot be reached', () => {
  const {night,adapters}=sample();
  const rows=libraryRows({night,adapters});
  assert.equal(rows.length,2);
  assert.equal(rows[0].key,'best');
  assert.equal(rows[0].ref,undefined);
  assert.equal(rows[0].logic,undefined);
});
