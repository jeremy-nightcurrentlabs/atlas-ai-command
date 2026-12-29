export function assess(input,draft,rules,thresholds={}) {
  const {medium=4,high=9}=thresholds;
  if(!Number.isSafeInteger(medium)||!Number.isSafeInteger(high)||medium<0||high<=medium)
    throw new RangeError('Invalid effort thresholds');
  const original=input.units??input.files;
  const changed=new Set([...Object.keys(original),...Object.keys(draft)].filter(p=>draft[p]!==original[p]));
  const functions=(Array.isArray(input.targets)?input.targets:[]).filter(t=>changed.has(t?.path)).length;
  const request=input.expectedBehavior??input.issue;
  const limits=(request.match(/(?:[<>]=?|[≤≥]|\b(?:exactly|minimum|maximum|at least|at most|below|above|between)\b|\b\d+(?:\.\d+)?\b)/gi)??[]).length;
  const exceptions=(request.match(/\b(?:except|unless|otherwise|but|throw\w*|invalid|outside)\b/gi)??[]).length;
  return function score(unchecked,failures) {
    const facts={rules:rules.length,unchecked,limits,exceptions,functions,files:changed.size,
      projectTests:input.existingChecks,failures};
    const reasons={rules:Math.min(3,Math.floor(rules.length/2)),unchecked:Math.min(3,unchecked),
      limits:Math.min(2,limits),exceptions:Math.min(2,exceptions),files:Math.min(2,changed.size),
      functions:Math.min(2,functions),projectTests:input.existingChecks===0?2:input.existingChecks<3?1:0,
      failures:Math.min(3,failures*2)};
    const score=Object.values(reasons).reduce((x,y)=>x+y,0);
    return {score,facts,reasons,thresholds:{medium,high},route:score>=high?'high':failures>0||score>=medium?'medium':'low'};
  };
}
