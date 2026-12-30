import { h, when } from './util.js';

const note = text=>h('p',{class:'row-sub',text});
const label = text=>h('span',{text});
const score = (n,total)=>h('div',{class:'eval-score'},h('span',{text:n+' / '+total}),h('span',{'aria-hidden':'true',class:'eval-track'},h('span',{style:{width:(100*n/total)+'%'}})));
function chart(groups){
  return h('div',{class:'eval-grid'},label('Measure'),label('Base'),label('Adapter'),
    groups.map(g=>[label(g.name),score(g.stock,g.of),score(g.adapter,g.of)]));
}
export function evidence(details,total,baseInvalid,adapterInvalid){
  if(!details)return note('Unreadable replies · Base '+baseInvalid+' · Adapter '+adapterInvalid);
  const {groups,paired,p,seconds,tokens}=details;
  const rows=[...groups,{name:'Readable JSON',of:total,stock:total-baseInvalid,adapter:total-adapterInvalid}];
  if(paired){
    rows.push({name:'Requested format',of:total,stock:paired.stock.valid,adapter:paired.adapter.valid});
    if(paired.of)rows.push({name:'Correct when both followed format',of:paired.of,stock:paired.stock.correct,adapter:paired.adapter.correct});
  }
  return h('div',{class:'eval-evidence'},
    chart(rows),
    details.blocked && note('Activation blocked by ' + details.blocked + (total >= 60 ? '. Beat the original on fresh tasks, solve a function and avoid losses in every category.' : '. A win requires at least one function pass and no category losses.')),
    paired&&note('Wrong JSON structure · Base '+paired.stock.shape+' · Adapter '+paired.adapter.shape+'.'),
    paired?note((paired.of?'Shared-format accuracy excludes tasks where either reply had the wrong format.':'No task had two correctly formatted replies.')+
      ' Output limit reached · Base '+paired.stock.limit+' · Adapter '+paired.adapter.limit+'.'):
      note('This earlier run saved only totals for unreadable replies. We cannot tell how many gains came from formatting.'),
    note('Paired test p = '+p.toPrecision(3)+'. A clear result requires p below 0.05. The overall score counts both correctness and format.'),
    seconds.every(Number.isFinite)&&tokens.every(Number.isFinite)&&note('Average reply · Base '+seconds[0]+' s / '+tokens[0]+' tokens · Adapter '+seconds[1]+' s / '+tokens[1]+' tokens.'));
}
export function diagnosticReport(run){
  const {rows}=run;
  const total=(set,key)=>set.reduce((n,r)=>n+r[key],0);
  const groups=[...new Set(rows.map(r=>r.category))].map(name=>{
    const set=rows.filter(r=>r.category===name);
    return {name,of:set.length*16,stock:total(set,'stock'),adapter:total(set,'adapter')};
  });
  const up=rows.filter(r=>r.adapter>r.stock).length,down=rows.filter(r=>r.stock>r.adapter).length;
  return h('article',{class:'bench-result'},
    h('strong',{text:'Logic check · '+when(run.at)}),
    note('Same output format for both models. The adapter scored higher on '+up+' problem types, lower on '+down+' and tied on '+(rows.length-up-down)+'.'),
    chart([{name:'All cases',of:rows.length*16,stock:total(rows,'stock'),adapter:total(rows,'adapter')},...groups]),
    note(total(rows,'gained')+' cases gained · '+total(rows,'lost')+' lost. Related cases share a problem type. This check cannot authorize activation.'),
    h('details',{class:'tech'},h('summary',{text:'All problem types'}),chart(rows.map(row=>({...row,of:16})))));
}
