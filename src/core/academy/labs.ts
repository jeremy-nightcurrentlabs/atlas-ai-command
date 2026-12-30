import { replay,review,type Feedback } from './feedback.ts';
import { statePractice } from './state-practice.ts';
import { decisionLab } from './decision-labs.ts';
import { clientLab } from './client-labs.ts';
import { serverLab } from './server-labs.ts';
import { featureLab } from './features.ts';
import { subjectsFor, type Goal, type Topic } from './goals.ts';
import { goalValidation, practicePlan, worked, type SkillResult } from './transfer.ts';

export function usesWebLabs(goal?:Goal) {
  return goal !== 'ai' && subjectsFor(goal).some(t=>t!=='ai');
}

// Track a single evolving state, rather than four independent inputs. Keep
// these scenarios separate from the practice checks and the final exam.
export function stateLab(topic:Exclude<Topic,'ai'>, serial:number) {
  const a = 3 + serial % 13, b = 1 + Math.floor(serial / 3) % 7;
  const trace = (step:string, answers:number[]) => ({
    topic, prompt:step+' Return only JSON with key "answers" and four integers in order.',
    answer:JSON.stringify({answers}),
  });
  switch (topic) {
    case 'design':
      return serial%2
        ? trace('A settings form starts with '+a+' empty required text fields, no other constraints. Fill two with text. Disable one other field. Clear one filled field. Re-enable the disabled field. Count inputs matching :invalid after each action.',
          [a-2,a-3,a-2,a-1])
        : trace('A flex column contains '+a+' items of height 20px, gap '+b+'px, no padding, margins or borders. Give its natural height in px initially, after hiding one item with visibility:hidden, after removing that same item with display:none, then after setting gap to zero.',
          [20*a+b*(a-1),20*a+b*(a-1),20*(a-1)+b*(a-2),20*(a-1)]);
    case 'react':
      return serial%2
        ? trace('A React component keeps '+a+' selected IDs in a Set. Select one new ID, select that same ID again, remove one original ID, then clear selection. Give set size after each action.',
          [a+1,a+1,a,0])
        : trace('A parent passes initial='+a+' to a counter using useState(initial). Increment by '+b+', change initial to 1 keeping the key, change the key to remount with initial=1, then decrement by 1. Give displayed count after each render.',
          [a+b,a+b,1,0]);
    case 'node':
      return serial%2
        ? trace('A Node cache uses a TTL of '+a+' seconds, starting empty. A miss fetches immediately and caches until now + TTL, a hit never extends it. At the exact expiry it misses. Give cumulative upstream calls after reads at seconds 0, 1, '+a+', '+(a+b)+'.',
          [1,1,2,b>=a ? 3 : 2])
        : trace('An Express endpoint has '+(a+b)+' seats. Requests reserve in full or return 409 without changes. Give seats left after each request for '+a+', '+(b+1)+', 1, '+b+' seats in sequence.',
          [b,b,b-1,b-1]);
    case 'data':
      return serial%2
        ? trace('SQLite counters(k TEXT PRIMARY KEY,n INTEGER) starts empty. Each insert uses ON CONFLICT(k) DO UPDATE SET n=n+excluded.n. Insert ("a",'+a+'), ("b",'+b+'), ("a",2), ("b",-1) in sequence. Give SUM(n) after each statement.',
          [a,a+b,a+b+2,a+b+1])
        : trace('SQLite tasks contain IDs 1 through '+a+', all active. Archive even IDs, restore ID 2, delete all archived rows, insert '+b+' active rows. Give the number of active tasks after each step.',
          [Math.ceil(a/2),Math.ceil(a/2)+1,Math.ceil(a/2)+1,Math.ceil(a/2)+1+b]);
  }
}

// Keep the same 32 general + 32 goal split. Every web topic sees the same
// feature contract, independent implementation labs and worked examples.
// Cap prediction drills so a weak subject still gets code-writing practice.
export function labPlan(goal:Goal|undefined,cursor:number,skills?:SkillResult[],transfer=false,feedback?:Feedback[]) {
  const rows = practicePlan(goal,cursor,skills);
  const round = Math.floor(cursor/64);
  for (const topic of subjectsFor(goal)) {
    if (topic==='ai') continue;
    const slots = rows.flatMap((row,i)=>row.topic===topic ? [i] : []);
    const score = skills?.find(s=>s.topic===topic);
    const weak = score && (score.adapter < score.base || score.adapter < (score.of ?? 4)/2);
    const count = transfer ? Math.max(2, Math.floor(slots.length/(weak ? 2.6 : 4))) :
      Math.max(1,Math.floor(slots.length/(weak ? 3 : 5)));
    const misses = score?.misses;
    const weakest = misses?.length===4 && misses.some(Boolean) ? misses.indexOf(Math.max(...misses)) : round%4;
    if (!transfer) {
      for (let i=0;i<count;i++) rows[slots[i]] = worked(topic,round*17+i,(weakest+i)%4);
      if (round%2) rows[slots[count-1]] = stateLab(topic, Math.floor(round/2));
    }
    if (transfer) {
      // Rotate through every trace family. Use the failed check's topic and
      // variant for a different, test-backed repair. Never copy check inputs.
      const priority = [0,1,2,3].sort((a,b)=>(misses?.[b]??0)-(misses?.[a]??0));
      const tied = priority.filter(i => misses?.[i]===misses?.[priority[0]]);
      // Leave room for unseen failures even when one variant stays weakest.
      const target = round%3===2 ? Math.floor(round/3)%4 : tied[round%tied.length];
      for (let i=0;i<count;i++) {
        const serial = round*17+i;
        rows[slots[i]] = i%2===0 ? statePractice(topic,serial,(round+Math.floor(i/2))%4) :
          decisionLab(topic,serial,i===1 ? target : (round+Math.floor(i/2))%4);
      }
    }
    rows[slots[count]] = featureLab(topic,round);
    for (let index=count+1;index<slots.length;index++) {
      // A prime stride changes the first family between rounds even when
      // a custom track has a different number of slots.
      const serial = round*37+index-count-1;
      const lab = topic==='design' || topic==='react' ? clientLab(topic,serial) : serverLab(topic,serial);
      rows[slots[index]] = {topic,...lab};
    }
    if (transfer) {
      const missed = feedback?.find(item=>item.topic===topic);
      if (missed) rows[slots[count+1]] = replay(missed);
      else if (round%3===2) rows[slots[count+1]] = review(topic,round*11+7,round%4);
    }
  }
  return rows;
}

// Hold back two short, independently authored code completions per web
// subject alongside two worked traces. The trainer never updates on them.
function completions(topic:Exclude<Topic,'ai'>,seed:number) {
  const name = ['receipt','expense','quote','renewal','case'][seed%5];
  const key = name+'Key';
  const cap = 10 + (seed>>>8)%27;
  const tasks:Record<Exclude<Topic,'ai'>,[string,string][]> = {
    design:[
      ['In JSX, emit only a native submit button named "Save '+name+'" disabled by pending. Include the explicit submit type.',
        '<button type="submit" disabled={pending}>Save '+name+'</button>'],
      ['Write a CSS rule for .'+name+'-notes preserving newlines while wrapping text, including very long URLs.',
        '.'+name+'-notes { white-space: pre-wrap; overflow-wrap: anywhere; }'],
    ],
    react:[
      ['Write one React setRows call. Remove the row whose '+key+' equals deleted without closing over a stale array.',
        'setRows(prev => prev.filter(row => row.'+key+' !== deleted));'],
      ['Write one TypeScript type alias named Row with readonly numeric '+key+' and optional string note.',
        'type Row = { readonly '+key+': number; note?: string };'],
    ],
    node:[
      ['Express. Redirect to /'+name+'s after POST with HTTP See Other. Give only the return statement.',
        "return res.redirect(303, '/"+name+"s');"],
      ['Write one JavaScript guard rejecting limit unless it is a safe integer from 1 to '+cap+' inclusive. Use return res.sendStatus(400).',
        'if (!Number.isSafeInteger(limit) || limit < 1 || limit > '+cap+') return res.sendStatus(400);'],
    ],
    data:[
      ['Write SQLite to list only '+key+' from '+name+'s with missing sent_at, smallest key first, at most '+cap+' rows.',
        'SELECT '+key+' FROM '+name+'s WHERE sent_at IS NULL ORDER BY '+key+' LIMIT '+cap+';'],
      ['Write a SQLite unique index named ux_'+name+' enforcing one external_id per account_id in '+name+'s. Put account_id first.',
        'CREATE UNIQUE INDEX ux_'+name+' ON '+name+'s(account_id, external_id);'],
    ],
  };
  return tasks[topic].map(([prompt,answer])=>({topic,prompt:prompt+' Return only code.',answer}));
}

export function labValidation(goal:Goal|undefined,seed:number) {
  const rows = goalValidation(goal,seed);
  for (const [i,topic] of subjectsFor(goal).entries()) {
    if (topic!=='ai') rows.splice(4*i+2,2,...completions(topic,(seed+i*71)>>>0));
  }
  return rows;
}
