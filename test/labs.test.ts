import assert from 'node:assert/strict';
import test from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {featureLab} from '../src/core/academy/features.ts';
import {labPlan,labValidation,usesWebLabs} from '../src/core/academy/labs.ts';
import {type Goal,subjectsFor} from '../src/core/academy/goals.ts';
import {webCheck} from '../src/core/academy/web-checks.ts';
import {webExam} from '../src/core/academy/web-exam.ts';
import {webWorkflows} from '../src/core/academy/web-workflows.ts';
import {webRepairs} from '../src/core/academy/web-repairs.ts';

test('web training and validation keep goal balance, code-writing slots and distinct assessment prompts',()=>{
  const goals:Goal[]=['fullstack','frontend','backend',['node'],['react','node','data'],['design','react','data','node','ai']];
  assert.equal(usesWebLabs('general'),false);
  assert.equal(usesWebLabs('ai'),false);
  for (const goal of goals) {
    assert.ok(usesWebLabs(goal));
    const topics=subjectsFor(goal);
    const checks=labValidation(goal,478);
    assert.equal(checks.length,topics.length*4);
    const unseen = new Set([...checks,...webExam(71),...webRepairs(71),...webWorkflows(71)].map(t=>t.prompt));
    for(let i=0;i<50;i++) {
      const batch=labPlan(goal,i*64,topics.map(topic=>({topic,of:16,base:7,adapter:3,misses:[3,2,4,4]})));
      assert.equal(batch.length,32);
      for (const topic of topics) {
        const rows=batch.filter(row=>row.topic===topic);
        assert.ok(Math.abs(rows.length-32/topics.length)<1);
        if (topic!=='ai') {
          assert.ok(rows.some(row=>row.prompt===featureLab(topic,i).prompt));
          assert.ok(rows.filter(row=>!row.answer.startsWith('{"answers":')).length>=rows.length*2/3);
        }
      }
      for (const row of batch) {
        assert.ok(!unseen.has(row.prompt));
        assert.ok(row.prompt.length+row.answer.length<1500);
        assert.doesNotMatch(row.prompt+row.answer,/<\|/);
      }
    }
  }
});

test('the four parts of each feature agree on route, schema, ownership and lifecycle',()=>{
  for (let round=0;round<32;round+=4) {
    const db = new DatabaseSync(':memory:');
    try {
      const labs = Array.from({length:4},(_,i)=>featureLab('data',round+i));
      const table=/SQLite schema (\w+)/.exec(labs[0].prompt)![1];
      const schema=labs[0].prompt.split('SQLite schema ')[1].split('. ')[0];
      db.exec('CREATE TABLE '+schema);
      for (const [i,lab] of labs.entries()) {
        for (const topic of ['design','react','node'] as const) {
          const row=featureLab(topic,round+i);
          assert.ok(row.prompt.includes('/api/'+table));
          if (topic!=='design') assert.ok(row.answer.includes('/api/'+table));
        }
        assert.ok(lab.prompt.includes(schema));
      }
      const [page,create,archive,summary]=labs.map(l=>db.prepare(l.answer));
      assert.deepEqual({...summary.get({owner:5})},{active:0,archived:0});
      assert.deepEqual({...create.get({owner:5,title:'A'})},{id:1,title:'A'});
      create.get({owner:6,title:'B'});
      create.get({owner:5,title:'C'});
      assert.deepEqual(page.all({owner:5,before:4}).map(r=>r.id),[3,1]);
      assert.deepEqual(page.all({owner:5,before:3}).map(r=>r.id),[1]);
      assert.equal(archive.get({owner:6,id:1,version:1}),undefined);
      assert.equal(archive.get({owner:5,id:1,version:2}),undefined);
      assert.equal(archive.get({owner:5,id:1,version:1})?.id,1);
      assert.equal(archive.get({owner:5,id:1,version:1}),undefined);
      assert.deepEqual(page.all({owner:5,before:4}).map(r=>r.id),[3]);
      assert.deepEqual({...summary.get({owner:5})},{active:1,archived:1});
    } finally { db.close(); }
  }
});

test('SQLite trace checks match engine results across seeds, including empty inputs and outer joins',()=>{
  const db=new DatabaseSync(':memory:');
  try {
    db.exec('CREATE TABLE items(id INTEGER PRIMARY KEY); CREATE TABLE orders(customer_id INTEGER)');
    for(let seed=0;seed<100000;seed+=1031) {
      const n=3+(seed>>>5)%7,k=2+(seed>>>11)%3;
      const statements=[
        'SELECT COUNT(*) FROM (SELECT id FROM items WHERE id<='+n+' ORDER BY id DESC LIMIT '+k+' OFFSET 1)',
        'SELECT COUNT(*) FROM items WHERE id BETWEEN '+k+' AND '+(k+n)+' AND id<>'+(k+1),
        'SELECT COUNT(DISTINCT id % '+k+') FROM items WHERE id > 1',
        'SELECT COUNT(*) FROM items c LEFT JOIN orders o ON o.customer_id=c.id',
      ];
      for(const [variant,sql] of statements.entries()) {
        const {prompt,expected}=webCheck('data',seed,variant);
        const inputs=JSON.parse(prompt.split('for x in ')[1].split('. Return')[0]);
        for(const [j,x] of inputs.entries()) {
          db.exec('DELETE FROM items; DELETE FROM orders');
          for(let id=1;id<=x;id++){
            db.exec('INSERT INTO items VALUES ('+id+')');
            if(id>1) for(let count=0;count<k;count++) db.exec('INSERT INTO orders VALUES ('+id+')');
          }
          assert.equal(Object.values(db.prepare(sql).get()!)[0],expected[j]);
        }
      }
    }
  } finally { db.close(); }
});
