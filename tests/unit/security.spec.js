import { ecb } from '@noble/ciphers/aes.js';
import {
  getDocument,
  PasswordResponses,
} from 'pdfjs-dist/legacy/build/pdf.mjs';
import { describe, expect, test, vi } from 'vitest';
import PDFDocument, { toBytes } from '../../lib/document';
import PDFSecurity from '../../lib/security';

const content = { title: 'Secret title', text: 'Secret text' };

function encryptedPdf(options) {
  const doc = new PDFDocument({
    ...globalThis.DEFAULT_OPTIONS,
    info: { Title: content.title },
    ...options,
  });
  doc.text(content.text);
  doc.end();
  return toBytes(doc);
}

async function readWithPdfjs(data, password) {
  const loading = getDocument({ data: data.slice(), password });
  try {
    const pdf = await loading.promise;
    const { info } = await pdf.getMetadata();
    const page = await pdf.getPage(1);
    const { items } = await page.getTextContent();
    return { title: info.Title, text: items.map((item) => item.str).join('') };
  } finally {
    await loading.destroy();
  }
}

describe.each([
  [
    '1.7ext3',
    5,
    {
      U: '5bca13ec9eeb795a4743c03f77234cc2717157d0635906f6f09eae0342089a8e07070707070707070707070707070707',
      O: 'dc24e973607879d2b438b24a358ed19d06ceda40491f8f8c4c1cd320d64d553d07070707070707070707070707070707',
    },
  ],
  [
    '1.7ext8',
    6,
    {
      U: '6a2073949ca8bc7d73e069c7feccbf5164692c79c193536e2e951ac2a525a04a07070707070707070707070707070707',
      O: '7c9bbad832697ccb86b280fe7131461b2f6ba541e3078fbe12aab1aa254b8dc107070707070707070707070707070707',
    },
  ],
])('PDF %s (AES-256 revision %i)', (pdfVersion, revision, entries) => {
  const options = { pdfVersion, userPassword: 'user', ownerPassword: 'owner' };

  test('sets the encryption parameters and password entries for fixed salts', () => {
    const random = vi
      .spyOn(PDFSecurity, 'generateRandomWordArray')
      .mockImplementation((bytes) => new Uint8Array(bytes).fill(7));
    try {
      const security = PDFSecurity.create(
        { ref: (data) => ({ data }) },
        {
          ...options,
          permissions: { printing: 'highResolution', copying: true },
        },
      );
      const dict = security.dictionary.data;
      expect(dict).toMatchObject({
        V: 5,
        R: revision,
        Length: 256,
        CF: { StdCF: { CFM: 'AESV3', Length: 32 } },
        StmF: 'StdCF',
        StrF: 'StdCF',
      });
      expect(dict.UE).toHaveLength(32);
      expect(dict.OE).toHaveLength(32);
      expect(dict.Perms).toHaveLength(16);
      expect({
        U: Buffer.from(dict.U).toString('hex'),
        O: Buffer.from(dict.O).toString('hex'),
      }).toEqual(entries);

      const perms = ecb(security.encryptionKey, {
        disablePadding: true,
      }).decrypt(dict.Perms);
      const view = new DataView(perms.buffer, perms.byteOffset);
      expect(view.getInt32(0, true)).toBe(dict.P);
      expect(view.getUint32(4, true)).toBe(0xffffffff);
      expect(new TextDecoder().decode(perms.slice(8, 12))).toBe('Tadb');
    } finally {
      random.mockRestore();
    }
  });

  test('pdf.js opens the document with either password and rejects missing or wrong passwords', async () => {
    const data = await encryptedPdf(options);
    for (const password of ['user', 'owner']) {
      expect(await readWithPdfjs(data, password)).toEqual(content);
    }
    await expect(readWithPdfjs(data, 'wrong')).rejects.toMatchObject({
      name: 'PasswordException',
      code: PasswordResponses.INCORRECT_PASSWORD,
    });
    await expect(readWithPdfjs(data)).rejects.toMatchObject({
      name: 'PasswordException',
      code: PasswordResponses.NEED_PASSWORD,
    });
  });

  test('opens without a password when only the owner password is set', async () => {
    const data = await encryptedPdf({ pdfVersion, ownerPassword: 'owner' });
    expect(await readWithPdfjs(data)).toEqual(content);
  });

  test('truncates Unicode passwords to 127 UTF-8 bytes', async () => {
    const password = `${'é'.repeat(63)}a`;
    const data = await encryptedPdf({
      pdfVersion,
      userPassword: `${password}b`,
    });
    expect(await readWithPdfjs(data, password)).toEqual(content);
  });
});
