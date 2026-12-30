import test from 'node:test';
import assert from 'node:assert/strict';
import { boundaryLesson } from '../src/core/academy/boundaries.ts';

test('synthetic tests expose the faulty boundary and include two passing controls',()=>{
  for (let subject=0;subject<4;subject++) for (let i=0;i<128;i++) {
    const {prompt,answer} = boundaryLesson(subject,i);
    const xs = JSON.parse(prompt.split('Inputs: ')[1].split('. Give')[0]);
    const [a,b] = prompt.split('Faulty')[0].split('integer x is ')[1].match(/\d+/g)!.map(Number);
    const expected = xs.map((x:number)=>Number(prompt.includes('at least') ? x>=a :
      prompt.includes('strictly below') ? x<a : prompt.includes('outside') ? x<a || x>b : x>=a && x<=b));
    const fails = xs.map((x:number)=>x===a || x===b);
    const indices = [fails.indexOf(true),...xs.map((_:number,j:number)=>j).filter((j:number)=>!fails[j]).slice(0,2)];
    assert.deepEqual(JSON.parse(answer),indices.map(j=>[j,expected[j]]));
  }
});
