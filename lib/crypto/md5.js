import { md5 } from '@noble/hashes/legacy.js';

export function md5Hash(data) {
  return md5.create().update(data).digest();
}
