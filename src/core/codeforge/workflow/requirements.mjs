// Offsets are UTF-16 indices into the original request, with an exclusive end.
export const ruleLimit=128;
export function numberRules(text) {
  const rules=[];
  const push=(start,end)=>{
    const raw=text.slice(start,end),body=raw.trim();
    if(!body) return;
    start+=raw.length-raw.trimStart().length;
    rules.push({rule:rules.length+1,text:body,start,end:start+body.length});
  };
  let fence;
  for(const line of text.matchAll(/[^\r\n]+/g)){
    let start=line.index;
    const mark=/^\s*(`{3,}|~{3,})/.exec(line[0])?.[1];
    if(fence) {
      if(mark?.startsWith(fence.mark)&&line[0].trim()===mark) {
        push(fence.start,start+line[0].length);
        fence=null;
      }
      continue;
    }
    if(mark) {fence={start,mark};continue}
    if(line[0].includes('|')) {
      if(!/^[\s|:-]+$/.test(line[0])) push(start,start+line[0].length);
      continue;
    }
    for(const m of line[0].matchAll(/[.!?]+(?=\s|$)/g)){
      const end=line.index+m.index+m[0].length;
      if(/^\s*\d+\.$/.test(text.slice(start,end))) continue;
      push(start,end);
      start=end;
    }
    push(start,line.index+line[0].length);
  }
  if(fence) push(fence.start,text.length);
  return rules;
}

// Match quotes to the numbered text before trusting a supplied index.
// Preserve punctuation between sentences and allow short whole-rule quotes.
const normalize=s=>s.replace(/^\s*(?:[-*\u2022]|\d+[.)])\s+/gm,'').replace(/\s+/gu,' ').trim().toLowerCase();
const trim=s=>s.replace(/^["'\x60\u201c\u2018]+|["'\x60\u201d\u2019.?!,;:\u2026]+$/gu,'').trim();
export function quoteIndex(rules) {
  const parts=rules.slice(0,ruleLimit).map(r=>normalize(r.text));
  const text=parts.join(' ');
  const starts=[];
  let offset=0;
  for(const part of parts) {starts.push(offset);offset+=part.length+1}
  return (evidence,hint)=>{
    if(typeof evidence!=='string') return [];
    const q=trim(normalize(evidence));
    if(!q) return [];
    const exact=parts.map((p,i)=>trim(p)===q?i+1:0).filter(Boolean);
    if(exact.length) return [exact.includes(hint)?hint:exact[0]];
    let at=text.indexOf(q);
    if(Number.isInteger(hint)&&parts[hint-1]?.includes(q)) at=text.indexOf(q,starts[hint-1]);
    if(at<0) return [];
    const covered=parts.map((p,i)=>starts[i]<at+q.length&&starts[i]+p.length>at?i+1:0).filter(Boolean);
    if(q.length<12&&trim(parts.slice(covered[0]-1,covered.at(-1)).join(' '))!==q) return [];
    return covered;
  };
}

export function coverage(rules,items,rows=[],confirmed=new Set(),disputed=new Set(),notes=[]) {
  const grouped=new Map(),reasons=new Map(notes.map(n=>[n.rule,n.reason]));
  for(const row of rows) {
    const item=items.get(row.id);
    for(const n of item?.ruleGroup??[item?.rule]) {
      if(!grouped.has(n)) grouped.set(n,[]);
      grouped.get(n).push(row);
    }
  }
  return rules.map(r=>{
    if(r.rule>ruleLimit) return {...r,status:'unchecked',reason:'rule-limit'};
    const checks=grouped.get(r.rule)??[],failed=checks.filter(c=>!c.pass);
    if(failed.some(c=>confirmed.has(c.id))) return {...r,status:'checked-fail'};
    if(failed.some(c=>disputed.has(c.id))) return {...r,status:'disputed'};
    if(failed.length) return {...r,status:'unchecked',reason:'unconfirmed'};
    if(checks.length) return {...r,status:'checked-pass'};
    if(reasons.has(r.rule)) return {...r,status:'not-testable',reason:reasons.get(r.rule)};
    return {...r,status:'unchecked'};
  });
}

export function spread(ids,items,limit) {
  if(ids.length<=limit) return ids;
  const first=[],others=[],seen=new Set();
  for(const id of ids) {
    const rule=items.get(id).rule;
    (seen.has(rule)?others:first).push(id);
    seen.add(rule);
  }
  return first.concat(others).slice(0,limit);
}
