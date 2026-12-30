// Parameterized exercises. Only reference answers are used for training. Neither
// model text nor code from a project is executed. IDs also separate validation.
export function practice(index: number, validation = false) {
  if (!Number.isSafeInteger(index) || index < 0 || index >= 64_000_000) throw new Error('Practice curriculum exhausted.');
  const group = index % 16;
  const serial = Math.floor(index / 16);
  // Disjoint ranges for the two splits. A permutation gives each case different data.
  const key = 2 * ((serial * 15485863 + 37129) % 4000000) + (validation ? 1 : 0);
  let state = key + group * 1709;
  const next = (n: number) => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state % n;
  };
  let xs = [
    (Math.floor(key / 40000) % 200) - 100,
    (Math.floor(key / 200) % 200) - 100,
    (key % 200) - 100,
    ...Array.from({ length: 5 }, () => next(53) - 26),
  ];
  const a = next(9) + 2,
    b = next(19) - 9;
  const list = JSON.stringify(xs);
  // Compose transformations and their reference results together. Start with
  // single expressions, then introduce two to four intermediate assignments.
  const steps: string[] = [];
  if (group < 8 && serial >= 8) {
    const py = group % 2 === 0;
    const apply = (python: string, js: string, result: number[]) => {
      steps.push('xs = ' + (py ? python : js + ';'));
      xs = result;
    };
    const depth = 2 + next(3);
    for (let i = 0; i < depth; i++) {
      const n = next(7) + 1;
      switch (next(7)) {
        case 0:
          apply('xs[::-1]', 'xs.slice().reverse()', xs.slice().reverse());
          break;
        case 1:
          apply(
            'sorted(xs)',
            'xs.slice().sort((a,b)=>a-b)',
            xs.slice().sort((a, b) => a - b),
          );
          break;
        case 2:
          apply(
            '[x + ' + n + ' for x in xs]',
            'xs.map(x => x + ' + n + ')',
            xs.map((x) => x + n),
          );
          break;
        case 3:
          apply('xs[-' + n + ':]', 'xs.slice(-' + n + ')', xs.slice(-n));
          break;
        case 4:
          apply('[abs(x) for x in xs]', 'xs.map(Math.abs)', xs.map(Math.abs));
          break;
        case 5:
          apply('xs[' + n + ':] + xs[:' + n + ']', 'xs.slice(' + n + ').concat(xs.slice(0,' + n + '))', xs.slice(n).concat(xs.slice(0, n)));
          break;
        case 6:
          apply(
            '[x - ' + n + ' for x in xs]',
            'xs.map(x => x - ' + n + ')',
            xs.map((x) => x - n),
          );
          break;
      }
    }
  }
  const traces: [string, unknown][] = [
    ['Python', xs.filter((x) => x >= b).map((x) => x * a)],
    ['JavaScript', xs.filter((x) => x < b).reduce((s, x) => s + x, 0)],
    ['Python', [...xs].reverse().slice(0, a)],
    ['JavaScript', xs.map((x) => Math.min(a, Math.max(-a, x)))],
    ['Python', xs.map((x, i) => x + i).filter((_, i) => i % 2 === 0)],
    ['JavaScript', xs.map((x, i) => xs.slice(0, i + 1).reduce((s, t) => s + t, 0))],
    ['Python', [...new Set(xs)].sort((x, y) => x - y).slice(-a)],
    ['JavaScript', xs.filter((x) => x % a === 0).length],
  ];
  if (group < 8) {
    const code = [
      '[x * ' + a + ' for x in xs if x >= ' + b + ']',
      'xs.filter(x => x < ' + b + ').reduce((s,x) => s+x,0)',
      'xs[::-1][:' + a + ']',
      'xs.map(x => Math.min(' + a + ', Math.max(-' + a + ',x)))',
      '[x+i for i,x in enumerate(xs) if i % 2 == 0]',
      'xs.map((_,i) => xs.slice(0,i+1).reduce((s,x) => s+x,0))',
      'sorted(set(xs))[-' + a + ':]',
      'xs.filter(x => x % ' + a + ' === 0).length',
    ][group];
    return {
      prompt:
        'Trace this ' +
        traces[group][0] +
        ' expression for xs = ' +
        list +
        '. Return just the resulting JSON value.\n' +
        [...steps, code].join('\n'),
      answer: JSON.stringify(traces[group][1]),
    };
  }
  const repairs: [string, string, string, string][] = [
    ['Count values at least ' + b, 'xs.filter(x => x > ' + b + ').length', '>', '>='],
    ['Scale each element by ' + a, 'xs.map(x => x + ' + a + ')', '+', '*'],
    ['Find the first index with a value below ' + b, 'xs.find(x => x < ' + b + ')', 'find', 'findIndex'],
    ['Return the first ' + a + ' values without removing them', 'xs.splice(0,' + a + ')', 'splice', 'slice'],
    ['Keep elements with an absolute value of at most ' + a, 'xs.filter(x => Math.abs(x) >= ' + a + ')', '>=', '<='],
    ['Find the largest value', 'Math.min(...xs)', 'min', 'max'],
    ['Replace each number with its remainder after division by ' + a, 'xs.map(x => x / ' + a + ')', '/', '%'],
    ['Compute the sum of the squares', 'xs.reduce((s,x) => s + x * x, 1)', '1', '0'],
  ];
  const [spec, code, before, after] = repairs[group - 8];
  const at = code.lastIndexOf(before);
  if (at < 0 || before === after) throw new Error('Invalid practice repair');
  return {
    prompt:
      spec +
      ' for any integer array such as xs = ' +
      list +
      '. Fix the JavaScript expression by replacing one token. Return only JSON with string fields "before" and "after".\n' +
      code,
    answer: JSON.stringify({ before, after }),
  };
}
