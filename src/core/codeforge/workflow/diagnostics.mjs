import {stripVTControlCharacters,types,isDeepStrictEqual} from 'node:util';

// Defense in depth. The host must still approve all public observations.
export function scrub(value) {
  if(typeof value!=='string') return '[invalid diagnostic]';
  return stripVTControlCharacters(value).toWellFormed()
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g,'')
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/gi,'[redacted key]')
    .replace(/\bBearer\s+[^\s'"]+/ig,'Bearer [redacted]')
    .replace(/(:\/\/)[^/\s:@]+:[^/\s@]+@/g,'$1[redacted]@')
    .replace(/\b(?:sk-|gh[pousr]_|github_pat_|AKIA)[a-z0-9_-]{10,}/ig,'[redacted]')
    .replace(/((?:api[-_]?key|secret|credential|private[-_]?key|password|passwd|access[-_]?key|token|authorization)['"\x60]?\s*[:=]\s*)(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\x60[^\x60]*\x60|[^\s,;]+)/ig,
      (match,prefix)=>/^token\b/i.test(prefix)&&!/[a-z0-9_]/i.test(match.slice(prefix.length))?
        match:prefix+'[redacted]');
}

// Treat invalid candidate values as failed observations. Do not invoke
// getters, conversion hooks or custom serializers on non-JSON objects.
function bounded(x,depth,budget) {
  if (--budget.nodes<0 || depth>12) return false;
  if (x===null||typeof x==='boolean') return true;
  if(typeof x==='string') return x.isWellFormed() && (budget.chars-=x.length)>=0;
  if(typeof x==='number') return Number.isFinite(x)&&!Object.is(x,-0)&&
    (!Number.isInteger(x)||Number.isSafeInteger(x));
  if(typeof x!=='object'||types.isProxy(x)) return false;
  const arr=Array.isArray(x);
  if(arr?x.length>128:Object.getPrototypeOf(x)!==Object.prototype) return false;
  const keys=Reflect.ownKeys(x);
  if(arr?keys.length!==x.length+1:keys.length>128) return false;
  for(const k of keys){
    if(arr&&k==='length') continue;
    if(typeof k!=='string'||(budget.chars-=k.length)<0) return false;
    const prop=Object.getOwnPropertyDescriptor(x,k);
    if(!prop.enumerable||!Object.hasOwn(prop,'value')||!bounded(prop.value,depth+1,budget))return false;
  }
  return true;
}

export function observation(row) {
  if(typeof row?.ok!=='boolean') throw new TypeError('Malformed observation status');
  if(!row.ok) return {ok:false};
  try {
    const value=row.value;
    if (value===undefined) return {ok:false,reason:'returned undefined'};
    if (typeof value==='number'&&!bounded(value,0,{nodes:1}))
      return {ok:false,reason:'returned '+(Object.is(value,-0)?'-0':String(value))};
    if(bounded(value,0,{nodes:4096,chars:16384})) {
      const text=JSON.stringify(value);
      if(text.length<=16384 && scrub(text)===text) {
        const copy=JSON.parse(text);
        if(isDeepStrictEqual(copy,value)) return {ok:true,value:copy};
      }
    }
  } catch { /* candidate output outside the supported value domain */ }
  return {ok:false,reason:'returned an unsupported or oversized value'};
}
