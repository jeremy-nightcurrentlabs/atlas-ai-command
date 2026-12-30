import { plan, subjectsFor, topicCheck, type Goal, type Topic } from './goals.ts';

export const skillPrompts = 4;
type Task = [string,(x:number)=>number];
export type SkillResult = {topic:Topic; base:number; adapter:number; of?:number; misses?:number[]};

// Multiple behaviors per topic. Keep the same questions across one run for
// paired comparisons. These prompts never become training examples.
export function skillTest(topic:Topic, seed:number, variant:number) {
  if (!variant) return topicCheck(topic,seed);
  const n = 3 + ((seed>>>8) % 9);
  const k = 2 + ((seed>>>16) % 5);
  const tasks:Record<Topic,Task[]> = {
    design:[
      ['A border-box element has width x px, '+k+'px padding and 1px border on each side. Give the content width in px, floored at zero.',x=>Math.max(0,x-2*(k+1))],
      ['CSS sets columns to 1, then 2 at min-width '+n+'rem, then 4 at min-width '+(n+k)+'rem. Rules have equal specificity. Viewport is x rem. Give column count.',x=>x<n?1:x<n+k?2:4],
      ['A form has x enabled text inputs, one disabled input, one hidden input and '+k+' enabled buttons. How many controls are keyboard tab stops by default?',x=>x+k],
    ],
    react:[
      ['Initial state is x. In one click run setN(v=>v+'+k+'); setN(n*2); setN(v=>v-1). n is the render snapshot. Give final state.',x=>2*x-1],
      ['A React list shows only items with id divisible by '+k+' then takes the first '+n+'. IDs are 1 through x. Give the rendered item count.',x=>Math.min(n,Math.floor(x/k))],
      ['TypeScript reducer starts at x, dispatches two actions adding '+k+' each, then caps the result at '+(n+k)+'. Give final state.',x=>Math.min(x+2*k,n+k)],
    ],
    node:[
      ['An API sends 429 for request numbers greater than '+n+' and 200 otherwise. Give status of request x.',x=>x>n?429:200],
      ['Node processes x jobs with concurrency '+k+'. Each takes exactly '+n+' ms. All queued at time zero. Give elapsed ms including the last partial group, ignoring overhead.',x=>Math.ceil(x/k)*n],
      ['Express uses res.status(rows.length ? 200 : 404).end(). From ids 1 through x keep only ids greater than '+n+'. Give HTTP status.',x=>x>n?200:404],
    ],
    data:[
      ['SQL table has one row per id from 1 through x. Give COUNT(*) WHERE id BETWEEN '+k+' AND '+(k+n)+'.',x=>Math.max(0,Math.min(x,k+n)-k+1)],
      ['Table has x rows. Every '+k+'th row has NULL price, all others have a number. Give COUNT(price).',x=>x-Math.floor(x/k)],
      ['For x users each with '+k+' orders, give the row count after an inner join of users and orders on user id, before grouping.',x=>x*k],
    ],
    ai:[
      ['There are x retrieved documents. Keep the top '+n+' and spend '+k+' tokens per document. Give total tokens.',x=>Math.min(n,x)*k],
      ['Given x tokens, reserve '+k+' tokens for a reply. Give how many complete '+n+'-token passages fit in the remaining budget.',x=>Math.max(0,Math.floor((x-k)/n))],
      ['Generate one embedding per unique document. Of x documents, every '+k+'th duplicates the first, all others are unique. Give embedding count.',x=>x-Math.floor(x/k)],
    ],
  };
  const [question,solve] = tasks[topic][variant-1];
  const values = [1,n,n+k,n*k+k+1];
  const offset = seed%4;
  const xs = [...values.slice(offset),...values.slice(0,offset)];
  return {prompt:question+' Inputs in order: '+JSON.stringify(xs)+'. Return only a JSON object with key "answers" containing four integers in input order.',expected:xs.map(solve)};
}

// Use a separate set of worked examples. Train on concrete code, varying
// constants and inputs independently of the questions used for selection.
export function worked(topic:Topic, serial:number, family:number, validation=false) {
  const n = 2 + serial%11, k = 1 + Math.floor(serial/7)%7;
  const examples:Record<Topic,Task[]> = {
    design:[
      ['CSS grid with '+n+' columns and x items, each spanning one cell. Give occupied rows.',x=>Math.ceil(x/n)],
      ['A content-box card is x px wide with '+n+'px padding and '+k+'px border on all edges. Give outer width in px.',x=>x+2*(n+k)],
      ['CSS font-size: clamp('+k+'px, x px, '+(n+k)+'px). Give computed px.',x=>Math.min(n+k,Math.max(k,x))],
      ['A page has x links with href and '+k+' buttons. One link has tabindex="-1". Count sequential keyboard stops.',x=>x+k-1],
    ],
    react:[
      ['React state a starts at x. One event runs setA(v=>v*'+n+'); setA(v=>v+'+k+'). Give committed a.',x=>x*n+k],
      ['In one React event, a is x. Run setA(a+1); setA(a+'+n+'); setA(v=>v*'+k+'). Give committed a.',x=>(x+n)*k],
      ['A TSX component renders rows.slice('+k+', '+(k+n)+').map(renderRow) for x rows. Give child count.',x=>Math.max(0,Math.min(n,x-k))],
      ['A reducer begins at x and applies state => Math.max(0,state-'+k+') twice. Give final state.',x=>Math.max(0,x-2*k)],
    ],
    node:[
      ['Express: res.sendStatus(x < '+n+' ? 400 : 201). Give HTTP status.',x=>x<n?400:201],
      ['Middleware allows '+n+' requests per minute. For x attempts in a minute give rejected count.',x=>Math.max(0,x-n)],
      ['A Node pool has '+n+' slots. When x jobs arrive at once, how many start immediately?',x=>Math.min(n,x)],
      ['An API returns 204 for an existing id and 404 otherwise. IDs 1 to '+n+' exist. Give status for id x.',x=>x<=n?204:404],
    ],
    data:[
      ['SQLite rows have ids 1..x. Give row count for SELECT id FROM t WHERE id > '+k+' ORDER BY id LIMIT '+n+'.',x=>Math.max(0,Math.min(n,x-k))],
      ['SQL rows have ids 1..x. Give SELECT COUNT(*) FROM t WHERE id >= '+n+'.',x=>Math.max(0,x-n+1)],
      ['Rows have ids 1..x. Give COUNT(DISTINCT id % '+n+') in SQLite.',x=>Math.min(n,x)],
      ['There are x parent rows. Each has '+k+' child rows except the first, which has none. Give LEFT JOIN row count.',x=>1+(x-1)*k],
    ],
    ai:[
      ['A tokenizer emits x tokens. Split into chunks of '+n+' with no overlap. Give size of the final nonempty chunk.',x=>(x-1)%n+1],
      ['A retrieval service skips '+k+' items then returns at most '+n+' from x matches. Give number returned.',x=>Math.max(0,Math.min(n,x-k))],
      ['Context budget is x tokens. Prompt and system message cost '+n+' and '+k+'. Give remaining tokens, minimum zero.',x=>Math.max(0,x-n-k)],
      ['A vector index has x distinct ids, each stored '+n+' times. Give number of duplicate entries to remove.',x=>x*(n-1)],
    ],
  };
  const [question,solve] = examples[topic][family];
  // Practice starts with 1–3. Validation starts with at least 4.
  const xs = validation ? [4+serial%5,n+k+1,n-1,3*n+k+serial%11] : [1+(serial%3),n,n+k,2*n+k+serial%17];
  return {topic,prompt:question+' For x in '+JSON.stringify(xs)+' return only JSON with key "answers" and four integers in order.',
    answer:JSON.stringify({answers:xs.map(solve)})};
}

export function goalValidation(goal:Goal|undefined,seed:number) {
  return subjectsFor(goal).flatMap((topic,i)=>Array.from({length:4},(_,j)=>
    worked(topic,(seed+7919*i+53*j)>>>0,j,true)));
}

export function practicePlan(goal:Goal|undefined,cursor:number,skills?:SkillResult[]) {
  const tasks = plan(goal,cursor);
  const round = Math.floor(cursor/64);
  for (const topic of subjectsFor(goal)) {
    const slots = tasks.flatMap((t,i)=>t.topic===topic?[i]:[]);
    const last = skills?.find(s=>s.topic===topic);
    const weak = last && (last.adapter<last.base || last.adapter<(last.of??4)/2);
    const count = Math.max(1,Math.floor(slots.length*(weak ? .5 : .25)));
    const priority = [0,1,2,3].sort((a,b)=>(last?.misses?.[b]??0)-(last?.misses?.[a]??0));
    for (let j=0;j<count;j++) {
      const slot = slots[(round+j*2)%slots.length];
      const family = j===0 && last?.misses?.some(Boolean) ? priority[0] : (round+j)%4;
      tasks[slot] = worked(topic,round*17+j,family);
    }
  }
  return tasks;
}
