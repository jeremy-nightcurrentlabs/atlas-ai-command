// The engines Atlas starts answer only to Atlas: each start of the core makes a fresh key, the
// engines are told to ask for it, and Atlas sends it with every request. Another program on this
// PC that finds an engine's port cannot use it.
import crypto from 'node:crypto';
import { writeFileAtomic } from '../paths.ts';

let key = '';
export function newEngineKey(file: string): string {
  key = crypto.randomBytes(24).toString('base64url');
  writeFileAtomic(file, key + '\n');
  return key;
}
export const engineAuth = (): Record<string, string> => (key ? { Authorization: 'Bearer ' + key } : {});
