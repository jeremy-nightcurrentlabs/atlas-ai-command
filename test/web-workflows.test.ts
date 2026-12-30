import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';
import {webWorkflows} from '../src/core/academy/web-workflows.ts';
import {labPlan, stateLab} from '../src/core/academy/labs.ts';

test('four complete workflows per topic with reproducible inputs and a hand-checked example', () => {
  const scenarios = webWorkflows(42);
  assert.deepEqual(scenarios.map(t=>t.correct),[
    [2,3,3,4], [10,0,6,7], [3,19,3,17], [3,7,4,6],
    [8,15,15,31], [3,14,3,38], [16,16,16,25], [35,15,7,3],
    [204,412,204,428], [2,6,48,409], [2,7,14,12], [206,22,62,69],
    [3,1,1,0], [7,-5,14,0], [7,14,7,10], [3,5,2,4],
  ]);
  for (let seed=0;seed<100;seed++) {
    const tasks=webWorkflows(seed);
    assert.deepEqual(tasks,webWorkflows(seed));
    assert.equal(new Set(tasks.map(t=>t.prompt)).size,16);
    for(const topic of ['design','react','node','data']) {
      assert.equal(tasks.filter(t=>t.topic===topic).length,4);
    }
    for (const task of tasks) {
      assert.equal(task.correct.length,4);
      assert.ok(task.correct.every(Number.isSafeInteger));
    }
  }
});

test('independent keyboard, viewport, request and queue simulations match the answer key',()=>{
  for (let seed=0;seed<128;seed++) {
    const tasks=webWorkflows(seed);
    const get=(name:string)=>tasks.find(t=>t.id==='flow-'+name)!;
    const tab=get('keyboard-navigation');
    const [last,skip]=/through (\d+)\. Tab (\d+)/.exec(tab.prompt)!.slice(1).map(Number);
    let current=0;
    const ids=[-1,1,skip,1].map(move=>{
      for(let n=0;n<Math.abs(move);n++){
        do {current=(current+Math.sign(move)+last+1)%(last+1);} while(current===skip);
      }
      return current;
    });
    assert.deepEqual(tab.correct,ids);
    const window=get('scroll-window');
    const [row,height,bar,offset]=window.prompt.match(/\d+(?=px)/g)!.map(Number);
    const visible=[],full=[];
    for(let i=0;i<12;i++) {
      const top=i*row-offset;
      if(top<height && top+row>bar) visible.push(i);
      if(top>=bar && top+row<=height) full.push(i);
    }
    assert.deepEqual(window.correct,[visible[0],visible.at(-1),full[0],full.at(-1)]);
    const order=get('retry-ledger');
    const price=Number(/charges (\d+)/.exec(order.prompt)![1]);
    const charges=new Map<string,number>();
    let status=0;
    for(const [,key,q] of order.prompt.matchAll(/\(([ab]),(\d+)\)/g)) {
      status=charges.has(key)&&charges.get(key)!==Number(q)?409:201;
      if(status===201) charges.set(key,Number(q));
    }
    const units=[...charges.values()].reduce((sum,n)=>sum+n,0);
    assert.deepEqual(order.correct,[charges.size,units,price*units,status]);
    const jobs=get('worker-pool');
    const workers=[0,0];
    const ends=/lasting (.+) ms\./.exec(jobs.prompt)![1].split(', ').map(Number).map(duration=>{
      workers.sort((a,b)=>a-b);
      workers[0]+=duration;
      return workers[0];
    });
    assert.deepEqual(jobs.correct,ends);
  }
});

test('workflow answers for joins, window functions, rollbacks and paging agree with SQLite',()=>{
  for(let seed=0;seed<64;seed++) {
    const db=new DatabaseSync(':memory:');
    try {
      const [join,running,reset,pages]=webWorkflows(seed).filter(t=>t.topic==='data');
      const flatten=(sql:string)=>db.prepare(sql).all().flatMap(row=>Object.values(row));
      db.exec('CREATE TABLE projects(id); INSERT INTO projects VALUES(1),(2); CREATE TABLE charges(pid,amount)');
      const value=Number(/\(1,(\d+)\)/.exec(join.prompt)![1]);
      db.prepare('INSERT INTO charges VALUES(1,?),(1,?),(1,NULL)').run(value,value);
      assert.deepEqual(join.correct,flatten('SELECT COUNT(*),COUNT(DISTINCT amount) FROM projects LEFT JOIN charges ON projects.id=charges.pid GROUP BY projects.id ORDER BY id'));
      db.exec('CREATE TABLE tx(id INTEGER PRIMARY KEY,account,delta)');
      for(const [account,delta] of JSON.parse(/delta\) (\[.+\])\./.exec(running.prompt)![1]))
        db.prepare('INSERT INTO tx(account,delta) VALUES(?,?)').run(account,delta);
      assert.deepEqual(running.correct,flatten('SELECT SUM(delta) OVER (PARTITION BY account ORDER BY id ROWS UNBOUNDED PRECEDING) FROM tx ORDER BY id'));
      db.exec('CREATE TABLE inventory(qty INTEGER)');
      db.prepare('INSERT INTO inventory VALUES(?)').run(Number(/qty=(\d+)/.exec(reset.prompt)![1]));
      const read=(sql:string)=>{db.exec(sql);return flatten('SELECT qty FROM inventory')[0];};
      assert.deepEqual(reset.correct,[read('BEGIN; UPDATE inventory SET qty=qty-2'),
        read('SAVEPOINT s; UPDATE inventory SET qty=qty*2'),read('ROLLBACK TO s'),
        read('RELEASE s; UPDATE inventory SET qty=qty+3; COMMIT')]);
      db.exec('CREATE TABLE work(id INTEGER PRIMARY KEY,priority)');
      for(const v of JSON.parse(/values (\[.+\]) respectively/.exec(pages.prompt)![1]))
        db.prepare('INSERT INTO work(priority) VALUES(?)').run(v);
      const query='SELECT id FROM work ORDER BY priority DESC,id ASC LIMIT 2 OFFSET ';
      assert.deepEqual(pages.correct,[...flatten(query+0),...flatten(query+2)]);
    } finally {db.close();}
  }
});

test('multi-step practice follows state across events in every other batch without consuming extra code slots',()=>{
  for(let i=0;i<64;i++) {
    const rows=labPlan('fullstack',(2*i+1)*64);
    const topics=['design','react','node','data'] as const;
    for (const topic of topics) {
      const task=stateLab(topic,i);
      assert.ok(rows.some(t=>t.prompt===task.prompt && t.answer===task.answer));
      assert.equal(rows.filter(t=>t.topic===topic&&!t.answer.startsWith('{"answers":')).length,7);
      const got=JSON.parse(task.answer).answers;
      assert.equal(got.length,4);
      assert.ok(got.every(Number.isSafeInteger));
      if (topic==='node' && i%2===1) {
        const ttl=Number(/TTL of (\d+)/.exec(task.prompt)![1]);
        const times=/seconds ([\d, ]+)\./.exec(task.prompt)![1].split(', ').map(Number);
        let expires=0,fetches=0;
        assert.deepEqual(got,times.map(t=>{
          if (t>=expires){fetches++;expires=t+ttl;}
          return fetches;
        }));
      }
    }
  }
});
