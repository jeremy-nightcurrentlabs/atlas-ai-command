// A source map is an in-memory snapshot. Paths are identities, never opened.
// Reject noncanonical paths instead of resolving aliases to an allowed path.
import {createHash} from 'node:crypto';
import {types} from 'node:util';

const maxFiles=4096, maxSource=262144, maxTotal=8388608;

const reserved=/^(?:__proto__|prototype|constructor)$/i;
const device=/^(?:con|prn|aux|nul|conin\$|conout\$|com\d|lpt\d)$/i;
const fail=message=>{throw new Error(message)};

function canonical(path){
 if(typeof path!=='string'||!path.length||path.length>256)fail('Invalid path');
 for(const part of path.split('/')){
  if(!/^[a-z0-9_@$+.()#\[\]-][a-z0-9_@$+.()#\[\] -]*$/i.test(part)||
     /[. ]$/.test(part)||part.length>255||reserved.test(part)||/^\.git$/i.test(part)||
     device.test(part.split('.')[0].trimEnd()))fail('Unsafe path');
 }
 return path;
}

function data(obj,key){
 const desc=Object.getOwnPropertyDescriptor(obj,key);
 if(!desc?.enumerable||!Object.hasOwn(desc,'value'))fail('Expected own data properties');
 return desc.value;
}
function record(value,limit){
 if(!value||typeof value!=='object'||types.isProxy(value)||
    ![Object.prototype,null].includes(Object.getPrototypeOf(value)))fail('Expected a plain record');
 const keys=Reflect.ownKeys(value);
 if(keys.length>limit)fail('Too many properties');
 for(const k of keys){
  if(typeof k!=='string'||reserved.test(k))fail('Invalid property');
  data(value,k);
 }
 return keys;
}
function isText(s,limit){
 return typeof s==='string'&&s.length<=limit&&!s.includes('\0')&&s.isWellFormed();
}
function snapshot(files){
 const names=record(files,maxFiles).sort();
 const seen=new Set(),pairs=[];
 let total=0;
 for(const key of names){
  const folded=canonical(key).toLowerCase();
  if(seen.has(folded))fail('Ambiguous case-insensitive paths');
  seen.add(folded);
  const text=data(files,key);
  if(!isText(text,maxSource)||(total+=text.length)>maxTotal)fail('Invalid or oversized source');
  pairs.push([key,text]);
 }
 for(const lower of seen){
  for(let i=lower.indexOf('/');i!==-1;i=lower.indexOf('/',i+1)){
   if(seen.has(lower.slice(0,i)))fail('File and directory collision');
  }
 }
 return pairs;
}
export function revision(files){
 return createHash('sha256').update(JSON.stringify(snapshot(files))).digest('hex');
}
