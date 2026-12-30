import type { Topic } from './goals.ts';

// Practice on code traces with boundary inputs. These are used for selection
// only. Each family aligns with a worked topic, without using its inputs.
export function webCheck(topic: Exclude<Topic,'ai'>, seed: number, variant: number) {
  const n = 3 + (seed >>> 5)%7;
  const k = 2 + (seed >>> 11)%3;
  const width = 120 + 10*n;
  const gap = 4*k;
  const edge = 2*width+gap;
  const tasks: Record<typeof topic,[string,number[],(x:number)=>number][]> = {
    design:[
      ['CSS .catalog { display:grid; grid-template-columns:repeat(auto-fit,minmax('+width+'px,1fr)); gap:'+gap+'px; } There are 20 products. With a content width of x px, how many columns are occupied?',
        [width,edge-1,edge,edge+width+gap],x=>Math.max(1,Math.floor((x+gap)/(width+gap)))],
      ['A widget uses box-sizing:border-box; width:100%; max-width:'+edge+'px; padding:0 '+gap+'px; border:1px solid. Its parent content width is x px. Give the widget content width in px.',
        [width,edge-10,edge,edge+50],x=>Math.min(x,edge)-2*(gap+1)],
      ['A responsive nav has one visible Home link. .extra {display:none} @media(min-width:'+edge+'px){.extra{display:block}}. There are '+n+' additional links inside .extra, no other controls. Count visible links at viewport width x px.',
        [width,edge-1,edge,edge+1],x=>x>=edge?n+1:1],
      ['In a form the first fieldset is disabled and contains '+n+' inputs. Outside are x enabled text inputs with name="tag", then one unchecked checkbox and a submit button. Give new FormData(form).getAll("tag").length.',
        [0,k,n,n+k],x=>x],
    ],
    react:[
      ['A shopping cart starts with quantity x. One click calls setQty(q=>q+'+k+'); setQty(q=>Math.min(q,'+n+')); setQty(q=>q*2). Give committed quantity.',
        [0,1,n-1,n+1],x=>Math.min(x+k,n)*2],
      ['One React click with render snapshot total=x calls setTotal(total+'+k+'); setTotal(total+1); setTotal(t=>t+'+n+'). Give displayed total.',
        [0,k,n+k,2*n+k],x=>x+1+n],
      ['Rows have consecutive IDs 1 through x. A component renders rows.filter(r=>r.id % '+k+' !== 0).slice(0,'+n+').map(renderRow). Give visible row count.',
        [0,k,n+k,3*n+k],x=>Math.min(n,x-Math.floor(x/k))],
      ['A reducer starts with {unread:x}. Dispatch read('+k+'), receive('+n+'), read(1) in order. read(d) subtracts d clamped to zero, receive(d) adds d. Give unread.',
        [0,k-1,k+1,k+n],x=>Math.max(0,x-k)+n-1],
    ],
    node:[
      ['Express validates JSON body field x: if (!Number.isInteger(x) || x<1) return res.sendStatus(400); if (x>'+n+') return res.sendStatus(422); res.status(201).json(saved). Give HTTP status.',
        [0,1,n,n+1],x=>x<1?400:x>n?422:201],
      ['An Express rate limiter starts with '+n+' tokens. Each request consumes one token if available. No refill. Request x receives 429 if none left, else 204. Give HTTP status for the one-based request number.',
        [1,n,n+1,n+k],x=>x<=n?204:429],
      ['A Node worker submits x pending jobs. Each job takes '+n+' ms. It awaits one batch of '+k+' concurrent jobs before the next batch. Ignoring overhead give time until all jobs finish in ms.',
        [0,k,k+1,2*k+1],x=>Math.ceil(x/k)*n],
      ['A Node endpoint uses const ids = Array.from({length:x},(_,i)=>i+1); res.json(ids.filter(id=>id>'+n+').slice(0,'+k+')); Give response array length.',
        [0,n,n+1,n+k+2],x=>Math.min(k,Math.max(0,x-n))],
    ],
    data:[
      ['SQLite messages have unique ids 1..x. Give the number of rows from SELECT id FROM messages WHERE id<='+n+' ORDER BY id DESC LIMIT '+k+' OFFSET 1.',
        [0,1,k,n+1],x=>Math.min(k,Math.max(0,Math.min(n,x)-1))],
      ['SQLite tickets have unique ids 1..x. Give SELECT COUNT(*) FROM tickets WHERE id BETWEEN '+k+' AND '+(n+k)+' AND id<>'+(k+1)+'.',
        [k-1,k,k+1,k+n+1],x=>Math.max(0,Math.min(x,n+k)-k+1)-Number(x>k)],
      ['SQLite users have unique ids 1..x. Give SELECT COUNT(DISTINCT id % '+k+') FROM users WHERE id > 1.',
        [1,2,k,k+n],x=>Math.min(k,x-1)],
      ['Each of x customers has '+k+' orders, except customer 1 who has none. Give SELECT COUNT(*) FROM customers c LEFT JOIN orders o ON o.customer_id=c.id.',
        [1,2,k+1,n+k],x=>1+(x-1)*k],
    ],
  };
  const [question,cases,solve] = tasks[topic][variant];
  const start = seed%4;
  const xs = [...cases.slice(start),...cases.slice(0,start)];
  return {
    prompt:question+' Solve separately for x in '+JSON.stringify(xs)+'. Return only a JSON object with key "answers" containing four integers in order.',
    expected:xs.map(solve),
  };
}
