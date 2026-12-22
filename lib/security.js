/*
   PDFSecurity - represents PDF security settings
   By Yang Liu <hi@zesik.com>
 */

import { sha384, sha512 } from '@noble/hashes/sha2.js';
import { concatBytes } from '@noble/hashes/utils.js';
import { stringToUint8Array } from 'uint8array-extras';
import { aesCbcEncrypt, aesEcbEncrypt } from './crypto/aes';
import { md5Hash } from './crypto/md5';
import randomBytes from './crypto/random';
import sha256Hash from './crypto/sha256';
import saslprep from './saslprep/index';

class PDFSecurity {
  static generateFileID(info = {}) {
    let infoStr = `${info.CreationDate.getTime()}\n`;

    for (let key in info) {
      if (!Object.hasOwn(info, key)) {
        continue;
      }
      infoStr += `${key}: ${info[key]}\n`;
    }

    return md5Hash(stringToUint8Array(infoStr));
  }

  static generateRandomWordArray(bytes) {
    return randomBytes(bytes);
  }

  static create(document, options = {}) {
    if (!options.ownerPassword && !options.userPassword) {
      return null;
    }
    if (options.pdfVersion !== '1.7ext3' && options.pdfVersion !== '1.7ext8') {
      throw new Error(
        "Password protection requires pdfVersion: '1.7ext3' or '1.7ext8'",
      );
    }
    return new PDFSecurity(document, options);
  }

  constructor(document, options) {
    const revision = options.pdfVersion === '1.7ext8' ? 6 : 5;
    const permissions = getPermissions(options.permissions);

    const processedUserPassword = processPassword(options.userPassword);
    const processedOwnerPassword = options.ownerPassword
      ? processPassword(options.ownerPassword)
      : processedUserPassword;

    this.encryptionKey = PDFSecurity.generateRandomWordArray(32);
    const user = getPasswordEntries(
      revision,
      processedUserPassword,
      this.encryptionKey,
    );
    const owner = getPasswordEntries(
      revision,
      processedOwnerPassword,
      this.encryptionKey,
      user.entry,
    );
    const permsEntry = getEncryptedPermissions(
      permissions,
      this.encryptionKey,
      PDFSecurity.generateRandomWordArray,
    );

    this.dictionary = document.ref({
      Filter: 'Standard',
      V: 5,
      Length: 256,
      CF: {
        StdCF: {
          AuthEvent: 'DocOpen',
          CFM: 'AESV3',
          Length: 32,
        },
      },
      StmF: 'StdCF',
      StrF: 'StdCF',
      R: revision,
      O: owner.entry,
      OE: owner.encryptedKey,
      U: user.entry,
      UE: user.encryptedKey,
      P: permissions,
      Perms: permsEntry,
    });
  }

  getEncryptFn() {
    const key = this.encryptionKey;
    return (buffer) => {
      const iv = PDFSecurity.generateRandomWordArray(16);
      const encrypted = aesCbcEncrypt(buffer, key, iv, true);
      return concatBytes(iv, encrypted);
    };
  }

  end() {
    this.dictionary.end();
  }
}

function getPermissions(permissionObject = {}) {
  let permissions = 0xfffff0c0 >> 0;
  if (permissionObject.printing === 'lowResolution') {
    permissions |= 0b000000000100;
  }
  if (permissionObject.printing === 'highResolution') {
    permissions |= 0b100000000100;
  }
  if (permissionObject.modifying) {
    permissions |= 0b000000001000;
  }
  if (permissionObject.copying) {
    permissions |= 0b000000010000;
  }
  if (permissionObject.annotating) {
    permissions |= 0b000000100000;
  }
  if (permissionObject.fillingForms) {
    permissions |= 0b000100000000;
  }
  if (permissionObject.contentAccessibility) {
    permissions |= 0b001000000000;
  }
  if (permissionObject.documentAssembly) {
    permissions |= 0b010000000000;
  }
  return permissions;
}

// Only the owner password hashes include the full 48-byte user entry.
function getPasswordEntries(
  revision,
  password,
  encryptionKey,
  userEntry = new Uint8Array(0),
) {
  const validationSalt = PDFSecurity.generateRandomWordArray(8);
  const keySalt = PDFSecurity.generateRandomWordArray(8);
  const hash = hashPassword(revision, password, validationSalt, userEntry);
  const key = hashPassword(revision, password, keySalt, userEntry);
  return {
    entry: concatBytes(hash, validationSalt, keySalt),
    encryptedKey: aesCbcEncrypt(encryptionKey, key, new Uint8Array(16), false),
  };
}

// R5 hashes once with SHA-256; R6 uses ISO 32000-2, 7.6.4.3.4, Algorithm 2.B.
function hashPassword(revision, password, salt, userEntry) {
  let hash = sha256Hash(concatBytes(password, salt, userEntry));
  if (revision === 5) return hash;

  let encrypted;
  for (
    let round = 0;
    round < 64 || encrypted[encrypted.length - 1] > round - 32;
    round++
  ) {
    const block = concatBytes(password, hash, userEntry);
    const repeated = new Uint8Array(block.length * 64);
    for (let i = 0; i < 64; i++) {
      repeated.set(block, i * block.length);
    }
    encrypted = aesCbcEncrypt(
      repeated,
      hash.slice(0, 16),
      hash.slice(16, 32),
      false,
    );

    // Since 256 mod 3 is 1, summing the bytes gives the same remainder
    // modulo 3 as interpreting the first 16 bytes as a big-endian integer.
    let sum = 0;
    for (let i = 0; i < 16; i++) {
      sum += encrypted[i];
    }
    hash = [sha256Hash, sha384, sha512][sum % 3](encrypted);
  }
  return hash.slice(0, 32);
}

function getEncryptedPermissions(
  permissions,
  encryptionKey,
  generateRandomWordArray,
) {
  // Build 16-byte block: permissions (4 bytes LSB) + 0xFFFFFFFF (4 bytes) + "adbT" (4 bytes) + random (4 bytes)
  const data = new Uint8Array(16);
  // Permissions (LSB first)
  data[0] = permissions & 0xff;
  data[1] = (permissions >> 8) & 0xff;
  data[2] = (permissions >> 16) & 0xff;
  data[3] = (permissions >> 24) & 0xff;
  // 0xFFFFFFFF
  data[4] = 0xff;
  data[5] = 0xff;
  data[6] = 0xff;
  data[7] = 0xff;
  // "adbT" = 0x54616462 (but stored as individual bytes)
  data[8] = 0x54; // 'T'
  data[9] = 0x61; // 'a'
  data[10] = 0x64; // 'd'
  data[11] = 0x62; // 'b'
  // Random 4 bytes
  const randomPart = generateRandomWordArray(4);
  data.set(randomPart, 12);

  return aesEcbEncrypt(data, encryptionKey);
}

function processPassword(password = '') {
  return stringToUint8Array(saslprep(password)).subarray(0, 127);
}

export default PDFSecurity;
