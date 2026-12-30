// Separate from training and the activation exam. Each prompt has four separate inputs.
// The local engine constrains the reply to four integers. No model text is executed.
import { randomInt } from 'node:crypto';

type Family = [string, string, (xs: number[]) => number];
const sum = (xs: number[]) => xs.reduce((a,b)=>a+b,0);
const sorted = (xs: number[]) => [...xs].sort((a,b)=>a-b);
const distinct = (xs: number[]) => [...new Set(xs)];
const counts = (xs: number[]) => distinct(xs).map(v=>xs.filter(x=>x===v).length);
const prefixes = (xs: number[]) => xs.map((_,i)=>sum(xs.slice(0,i+1)));
const changes = (xs: number[]) => xs.slice(1).map((x,i)=>x-xs[i]);
const categories: Record<string, Family[]> = {
  'Python tracing': [
    ['Floor division','sum(x // 3 for x in xs)', x=>sum(x.map(v=>Math.floor(v/3)))],
    ['Modulo','sum(x % 4 for x in xs)', x=>sum(x.map(v=>(v%4+4)%4))],
    ['Stride','sum(xs[-2::-2])', x=>sum([...x].reverse().filter((_,i)=>i%2===1))],
    ['First minimum','xs.index(min(xs))', x=>x.indexOf(Math.min(...x))],
    ['Adjacent products','sum(a*b for a,b in zip(xs,xs[1:]))', x=>sum(x.slice(1).map((v,i)=>v*x[i]))],
    ['Weighted sum','sum(i*x for i,x in enumerate(xs,1))', x=>sum(x.map((v,i)=>v*(i+1)))],
    ['Dictionary overwrite','sum({v:i for i,v in enumerate(xs)}.values())', x=>sum(distinct(x).map(v=>x.lastIndexOf(v)))],
    ['Pair comparisons','sum(a>b for i,a in enumerate(xs) for b in xs[i+1:])', x=>sum(x.map((v,i)=>x.slice(i+1).filter(w=>v>w).length))],
  ],
  'JavaScript tracing': [
    ['Remainder','xs.reduce((s,x)=>s+x%3,0)', x=>sum(x.map(v=>v%3))],
    ['XOR','xs.reduce((a,b)=>a^b,0)', x=>x.reduce((a,b)=>a^b,0)],
    ['Right fold','xs.reduceRight((a,b)=>b-a,0)', x=>sum(x.map((v,i)=>i%2?-v:v))],
    ['Absolute sort','xs.slice().sort((a,b)=>Math.abs(a)-Math.abs(b))[1]', x=>[...x].sort((a,b)=>Math.abs(a)-Math.abs(b))[1]],
    ['Last maximum','xs.lastIndexOf(Math.max(...xs))', x=>x.lastIndexOf(Math.max(...x))],
    ['Nullish default','xs.find(x=>x>=0) ?? -1', x=>x.find(v=>v>=0)??-1],
    ['Truthy default','xs.find(x=>x>=0) || -1', x=>x.find(v=>v>=0)||-1],
    ['Bit mask','xs.reduce((s,x)=>s+(x&7),0)', x=>sum(x.map(v=>v&7))],
  ],
  'SQL results': [
    ['Distinct values','SELECT COUNT(DISTINCT v) FROM t', x=>distinct(x).length],
    ['Unique groups','SELECT SUM(v) FROM (SELECT v FROM t GROUP BY v HAVING COUNT(*)=1)', x=>sum(x.filter(v=>x.indexOf(v)===x.lastIndexOf(v)))],
    ['Self join','SELECT COUNT(*) FROM t a JOIN t b ON a.v=b.v', x=>sum(counts(x).map(n=>n*n))],
    ['Conditional sum','SELECT SUM(CASE WHEN v<0 THEN 2 ELSE v END) FROM t', x=>sum(x.map(v=>v<0?2:v))],
    ['Second row','SELECT v FROM t ORDER BY v DESC LIMIT 1 OFFSET 1', x=>sorted(x).at(-2)!],
    ['Distinct sum','SELECT SUM(DISTINCT v) FROM t', x=>sum(distinct(x))],
    ['Above average','SELECT COUNT(*) FROM t WHERE v>(SELECT AVG(v) FROM t)', x=>x.filter(v=>v*x.length>sum(x)).length],
    ['Offset window','SELECT SUM(v) FROM (SELECT v FROM t ORDER BY v LIMIT 3 OFFSET 1)', x=>sum(sorted(x).slice(1,4))],
  ],
  'Algorithm edge cases': [
    ['Running balance','Smallest starting balance >= 0 keeping every running balance nonnegative after applying xs as signed changes.', x=>Math.max(0,-Math.min(...prefixes(x)))],
    ['Peak','Maximum nonempty prefix sum.', x=>Math.max(...prefixes(x))],
    ['Best interval','Maximum sum of a nonempty contiguous subarray.', x=>Math.max(...x.flatMap((_,i)=>prefixes(x.slice(i))))],
    ['Adjacent jump','Largest absolute difference between consecutive elements.', x=>Math.max(...changes(x).map(Math.abs))],
    ['Drawdown','Largest drop from an earlier value to a later value. Return 0 if none.', x=>Math.max(0,...x.map((v,i)=>Math.max(...x.slice(0,i+1))-v))],
    ['Zero pairs','Number of index pairs i<j with xs[i]+xs[j]=0.', x=>sum(x.map((v,i)=>x.slice(i+1).filter(w=>w===-v).length))],
    ['Circular rise','Number of strict increases between consecutive elements, including the last to first step.', x=>changes([...x,x[0]]).filter(v=>v>0).length],
    ['Median distance','Minimum sum of absolute distances to a single integer of your choice.', x=>sum(x.map(v=>Math.abs(v-sorted(x)[Math.floor(x.length/2)])))],
  ],
};

export const grammar = 'root ::= "[" num "," num "," num "," num "]"\nnum ::= "-"? ("0" | [1-9] [0-9]? [0-9]? [0-9]?)';
export const diagnosticAnswers = Object.values(categories).flat().length * 4 * 2;

export function diagnosticCases(seed: number) {
  let state=seed;
  const pick=(n:number)=>{
    state=(Math.imul(state,1664525)+1013904223)>>>0;
    return Math.floor(state/2**32*n);
  };
  const seen=new Set<string>();
  return Object.entries(categories).flatMap(([category,rows])=>rows.map(([name,code,solve])=>{
    const inputs:number[][]=[];
    while(inputs.length<16){
      const xs=Array.from({length:5+pick(4)},()=>pick(17)-8);
      // Include zeros, repeats, negative values and boundary cases across all batches.
      switch(inputs.length%4){
        case 0: xs[0]=0;break;
        case 1: xs[xs.length-1]=xs[0];break;
        case 2: xs[1]=-xs[0];break;
        case 3: if(inputs.length===3) for(let i=0;i<xs.length;i++) xs[i]=-1-pick(8);break;
      }
      if(seen.has(String(xs)))continue;
      seen.add(String(xs));
      inputs.push(xs);
    }
    const context=category==='SQL results'?'For each xs, SQLite table t(v INTEGER) contains one row per element, including duplicates. SQL NULL counts as 0.':category;
    return {category,name,inputs,expected:inputs.map(solve),instruction:context+'\n'+code};
  }));
}

export async function diagnose(ask:(task:{prompt:string},side:'stock'|'adapter')=>Promise<{text:string}>,progress:(n:number)=>void,signal:AbortSignal,seed=randomInt(2**32)){
  const rows=[];
  let done=0;
  for(const family of diagnosticCases(seed)){
    const row={category:family.category,name:family.name,stock:0,adapter:0,gained:0,lost:0};
    for(let i=0;i<16;i+=4){
      const prompt=family.instruction+'\nSolve separately for each xs below. Return a JSON array of four integers in input order.\n'+family.inputs.slice(i,i+4).map(x=>JSON.stringify(x)).join('\n');
      const values={stock:[] as number[],adapter:[] as number[]};
      const order = i%8===0 ? ['stock','adapter'] as const : ['adapter','stock'] as const;
      for(const side of order){
        signal.throwIfAborted();
        const {text}=await ask({prompt},side);
        signal.throwIfAborted();
        let parsed:unknown;
        try{parsed=JSON.parse(text);}catch{throw new Error('The engine did not return constrained JSON. No logic check was saved.');}
        if(!Array.isArray(parsed)||parsed.length!==4||!parsed.every(Number.isSafeInteger))throw new Error('The local engine did not return four integers. No logic check was saved.');
        values[side]=parsed;
        progress(++done);
      }
      for(let j=0;j<4;j++){
        const stock=values.stock[j]===family.expected[i+j],adapter=values.adapter[j]===family.expected[i+j];
        if(stock)row.stock++;
        if(adapter)row.adapter++;
        if(adapter&&!stock)row.gained++;
        if(stock&&!adapter)row.lost++;
      }
    }
    rows.push(row);
  }
  signal.throwIfAborted();
  return {seed,rows};
}
