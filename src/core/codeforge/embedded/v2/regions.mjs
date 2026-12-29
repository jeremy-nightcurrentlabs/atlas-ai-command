// Isolate changes at matching line boundaries. Never execute text.
// Repeated lines can tie. Prefer removing the source line on equal LCS scores.
function changes(source,alternate) {
  const a=source.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const b=alternate.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  let start=0, end=a.length, stop=b.length;
  while(start<end && start<stop && a[start]===b[start]) start++;
  while(start<end && start<stop && a[end-1]===b[stop-1]) { end--; stop--; }
  const n=end-start,m=stop-start;
  if(!n || !m || (n+1)*(m+1)>200000) return [];
  const width=m+1, lcs=new Uint32Array((n+1)*width);
  for(let i=n-1;i>=0;i--) for(let j=m-1;j>=0;j--) {
    const k=i*width+j;
    lcs[k]=a[start+i]===b[start+j] ? 1+lcs[k+width+1] : Math.max(lcs[k+1],lcs[k+width]);
  }
  const parts=[];
  let i=0,j=0;
  while(i<n || j<m) {
    if(i<n && j<m && a[start+i]===b[start+j]) { i++; j++; continue; }
    const from=i,other=j;
    while(i<n || j<m) {
      if(i<n && j<m && a[start+i]===b[start+j]) break;
      const k=i*width+j;
      if(i<n && (j===m || lcs[k+width]>=lcs[k+1])) i++;
      else j++;
    }
    const before=from+start,after=i+start;
    const insert=b.slice(other+start,j+start).join('');
    parts.push({before,after,insert});
    if(parts.length>48) return [];
  }
  return parts.length<2 ? [] : parts.map(({before,after,insert})=>({
    line:before+1, removed:after-before,
    apply:()=>a.slice(0,before).join('')+insert+a.slice(after).join('')
  }));
}

// Spread a limited budget across modules. A rejected whole-file substitution
// can conceal a useful, independently testable region inside the same file.
export function* regions(target, donor) {
  const plans=[];
  let cells=0;
  for(const path of Object.keys(target).sort()) {
    if(!Object.hasOwn(donor,path) || target[path]===donor[path]) continue;
    cells+=target[path].length+donor[path].length;
    if(cells>400000 || plans.length>=16) break;
    const parts=changes(target[path],donor[path]);
    if(parts.length) plans.push({path,parts});
  }
  while(plans.length) {
    const plan=plans.shift(), {path}=plan, part=plan.parts.shift();
    if(plan.parts.length) plans.push(plan);
    yield {path, line:part.line, removed:part.removed, snapshot:{...target,[path]:part.apply()}};
  }
}
