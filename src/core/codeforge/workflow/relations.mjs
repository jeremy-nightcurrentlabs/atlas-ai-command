import {isDeepStrictEqual as equal} from 'node:util';

export const relationPrompt='Use kind same/different with other, idempotent, roundtrip with inverse function name, permutation, keeps with property length/items/keys, ordered with direction asc/desc and optional field, bounds with min and/or max and optional field, or throws. For multiple arguments use zero-based on to select the argument (default 0), keeping others fixed. No expected on relations. Quote the numbered rule requiring it. Supply several small valid inputs as separate rows.';
const fields={
  idempotent:[],roundtrip:['inverse'],permutation:[],keeps:['property'],
  ordered:['field','direction'],bounds:['field','min','max'],throws:[]
};
export function validRelation(c,names) {
  if(typeof c.kind!=='string'||!Object.hasOwn(fields,c.kind)||c.kind==='throws'&&c.args.length>16) return false;
  if(c.kind!=='throws'&&!c.args.length) return false;
  if(c.on!==undefined&&(!Number.isInteger(c.on)||c.on<0||c.on>=c.args.length)) return false;
  const allowed=['path','fn','args','kind','rule','evidence','on',...fields[c.kind]];
  if(Object.keys(c).some(k=>!allowed.includes(k))) return false;
  if(c.field!==undefined&&(typeof c.field!=='string'||!c.field||c.field.length>128)) return false;
  switch(c.kind) {
    case 'roundtrip': return names.has(c.inverse)&&(names.get(c.inverse).arity??c.args.length)===c.args.length;
    case 'permutation': return Array.isArray(c.args[c.on??0])&&!equal(c.args[c.on??0],c.args[c.on??0].toReversed());
    case 'keeps': return ['items','keys','length'].includes(c.property);
    case 'ordered': return ['asc','desc'].includes(c.direction);
    case 'bounds': return (c.min!==undefined||c.max!==undefined)&&
      (c.min===undefined||Number.isFinite(c.min))&&(c.max===undefined||Number.isFinite(c.max))&&
      !(c.min>c.max);
    case 'throws': case 'idempotent': return true;
    default: return false;
  }
}

function field(value,name) {
  return name===undefined?value:value&&typeof value==='object'&&Object.hasOwn(value,name)?value[name]:undefined;
}
const record=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
export function holds(c,left,right) {
  if(c.kind==='throws') return left.threw===true;
  if(!left.ok||right&&!right.ok) return false;
  if(['roundtrip','idempotent','permutation'].includes(c.kind)&&!right) return false;
  const x=c.args[c.on??0],y=left.value;
  switch(c.kind) {
    case 'roundtrip': return equal(right.value,x);
    case 'idempotent': case 'permutation': return equal(right.value,y);
    case 'bounds': {
      const v=field(y,c.field);
      return Number.isFinite(v)&&!(v<c.min||v>c.max);
    }
    case 'ordered': {
      if(!Array.isArray(y)) return false;
      const values=y.map(v=>field(v,c.field));
      return values.every((v,i)=>(typeof v==='string'||Number.isFinite(v))&&
        (!i||typeof v===typeof values[i-1]&&(c.direction==='asc'?values[i-1]<=v:values[i-1]>=v)));
    }
    case 'keeps': {
      if(c.property==='keys') return record(x)&&record(y)&&equal(Object.keys(x).sort(),Object.keys(y).sort());
      if(c.property==='length') return [x,y].every(v=>Array.isArray(v)||typeof v==='string')&&x.length===y.length;
      if(!Array.isArray(x)||!Array.isArray(y)||x.length!==y.length) return false;
      const remaining=[...y];
      return x.every(v=>{
        const i=remaining.findIndex(w=>equal(v,w));
        if(i<0) return false;
        remaining.splice(i,1);return true;
      });
    }
  }
}

// The host declares which transformations preserve the input domain.
// A transformation never authorizes a target, assertion or new program.
export function variants(args,allowed=[]) {
  const out=[];
  if(!Array.isArray(allowed)||args.length!==1) return out;
  const [x]=args;
  if(Array.isArray(x)) {
    if(allowed.includes('empty')) out.push([[]]);
    if(x.length&&allowed.includes('singleton')) out.push([[x[0]]]);
    if(x.length&&allowed.includes('repeat')) out.push([[x[0],x[0]]]);
    if(allowed.includes('reverse')) out.push([x.toReversed()]);
  }
  if(allowed.includes('neighbors')&&Number.isSafeInteger(x)) {
    for(const v of [x-1,x+1]) if(Number.isSafeInteger(v)) out.push([v]);
  }
  return out.filter(a=>!equal(a,args));
}
