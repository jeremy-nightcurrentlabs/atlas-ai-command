// Synthetic boundary tests for practice only. No exam questions or model code.
export function boundaryLesson(subject: number, serial: number) {
  const k = 2 + (serial * 13 + subject * 7) % 31;
  const width = 3 + (serial * 7 + subject * 3) % 9;
  const family = (serial + subject) % 4;
  const language = ['Python','JavaScript','SQLite','pseudocode'][subject];
  const expr = (op:string) => [
    'int(' + op + ')',
    'Number(' + op + ')',
    'SELECT ' + op + ' AS result FROM inputs',
    'return 1 if ' + op + ' else 0',
  ][subject];
  const variants: [string,string,(x:number)=>boolean,(x:number)=>boolean][] = [
    ['at least '+k, 'x > '+k, x=>x>=k, x=>x>k],
    ['strictly below '+k, 'x <= '+k, x=>x<k, x=>x<=k],
    ['between '+k+' and '+(k+width)+' inclusive', 'x > '+k+' '+(subject===1?'&&':'and')+' x < '+(k+width),
      x=>x>=k && x<=k+width, x=>x>k && x<k+width],
    ['outside the inclusive range '+k+' to '+(k+width), 'x <= '+k+' '+(subject===1?'||':'or')+' x >= '+(k+width),
      x=>x<k || x>k+width, x=>x<=k || x>=k+width],
  ];
  const [spec,bug,correct,actual] = variants[family];
  const inputs = [k-1,k,k+1,k+width-1,k+width,k+width+1];
  const offset = (Math.floor(serial/4)+subject)%inputs.length;
  const cases = [...inputs.slice(offset),...inputs.slice(0,offset)];
  const rows = cases.map((x,i)=>[i,Number(correct(x))]);
  const fails = (i:number)=>correct(cases[i])!==actual(cases[i]);
  const chosen = [rows.find(([i])=>fails(i))!, ...rows.filter(([i])=>!fails(i)).slice(0,2)];
  return {
    prompt: language+' regression test. Return 1 when integer x is '+spec+', otherwise 0. Faulty code: '+expr(bug)+
      '. Inputs: '+JSON.stringify(cases)+'. Give the first failing case and then the first two passing cases. Return only a JSON array of three [zero-based index, correct result] pairs.',
    answer: JSON.stringify(chosen),
  };
}
