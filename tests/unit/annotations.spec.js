import { stringToUint8Array } from 'uint8array-extras';
import { beforeEach, describe, expect, test } from 'vitest';
import PDFDocument from '../../lib/document';
import PDFSecurity from '../../lib/security';
import { logData } from './helpers';

// manual mock for PDFSecurity to ensure stored id will be the same accross different systems
PDFSecurity.generateFileID = () => {
  return stringToUint8Array('mocked-pdf-id');
};

describe('Annotations', () => {
  let document;

  beforeEach(() => {
    document = new PDFDocument({
      ...globalThis.DEFAULT_OPTIONS,
      info: { CreationDate: new Date(Date.UTC(2018, 1, 1)) },
    });
  });

  test('maps both line endpoints and bounds a reversed line', () => {
    document.translate(15, 30).scale(2);
    document.lineAnnotation(60, 15, 10, 35, { Contents: 'Check this' });
    const [line] = document.page.annotations;
    expect(line.data.L).toEqual([135, 732, 35, 692]);
    expect(line.data.Rect).toEqual([35, 692, 135, 732]);
    expect(String(line.data.Contents)).toBe('Check this');
  });

  test.each([
    'highlight',
    'underline',
    'strike',
    'rectAnnotation',
    'ellipseAnnotation',
  ])('%s preserves the popup text as a PDF string', (method) => {
    const data = logData(document);
    document[method](10, 20, 30, 40, { Contents: 'Note' });
    expect(data.join('\n')).toContain('/Contents (Note)');
  });

  test.each([
    ['red', '1 0 0 rg'],
    ['ink', '0 1 0.78 0.09 k'],
    [undefined, ''],
  ])(
    'sets free text color %s independently of the background',
    (textColor, appearance) => {
      document.addSpotColor('ink', 0, 100, 78, 9);
      document.textAnnotation(10, 20, 30, 40, 'Note', {
        textColor,
        color: 'white',
      });
      const [note] = document.page.annotations;
      expect(String(note.data.DA)).toBe(appearance);
      expect(note.data.C).toEqual([1, 1, 1]);
      expect(note.data).not.toHaveProperty('textColor');
    },
  );

  describe('link', () => {
    test('using page index', () => {
      document.addPage();

      const docData = logData(document);

      document.text('Go To First Page', { link: 0 });

      expect(docData).toContainChunk([
        `11 0 obj`,
        `<<
/S /GoTo
/D [7 0 R /XYZ null null null]
>>`,
      ]);
    });

    test('using url', () => {
      document.addPage();

      const docData = logData(document);

      document.text('Go to url', { link: 'http://www.example.com' });

      expect(docData).toContainChunk([
        `11 0 obj`,
        `<<
/S /URI
/URI (http://www.example.com)
>>`,
      ]);
    });

    test('using url on continue', () => {
      document.addPage();

      const docData = logData(document);

      document.text('Go to url', {
        link: 'http://www.example.com',
        continued: true,
      });
      document.text('continued link');

      expect(docData).toContainChunk([
        `11 0 obj`,
        `<<
/S /URI
/URI (http://www.example.com)
>>`,
      ]);

      expect(docData).toContainChunk([
        `14 0 obj`,
        `<<
/S /URI
/URI (http://www.example.com)
>>`,
      ]);
    });

    test('using url on continue', () => {
      document.addPage();

      const docData = logData(document);

      document.text('Go to url', {
        link: 'http://www.example.com',
        continued: true,
      });
      document.text('no continued link', { link: null });

      expect(docData).toContainChunk([
        `11 0 obj`,
        `<<
/S /URI
/URI (http://www.example.com)
>>`,
      ]);

      expect(docData).not.toContainChunk([`14 0 obj`]);
    });
  });

  describe('fileAnnotation', () => {
    test('creating a fileAnnotation', () => {
      const docData = logData(document);

      document.fileAnnotation(100, 100, 20, 20, {
        src: stringToUint8Array('example text'),
        name: 'file.txt',
      });

      expect(docData).toContainChunk([
        `10 0 obj`,
        `<<
/Subtype /FileAttachment
/FS 9 0 R
/Type /Annot
/Rect [100 672 120 692]
/Border [0 0 0]
/C [0 0 0]
>>`,
      ]);
    });

    test("using the file's description", () => {
      const docData = logData(document);

      document.fileAnnotation(100, 100, 20, 20, {
        src: stringToUint8Array('example text'),
        name: 'file.txt',
        description: 'file description',
      });

      expect(docData).toContainChunk([
        `10 0 obj`,
        `<<
/Subtype /FileAttachment
/FS 9 0 R
/Contents (file description)
/Type /Annot
/Rect [100 672 120 692]
/Border [0 0 0]
/C [0 0 0]
>>`,
      ]);
    });

    test("overriding the file's description", () => {
      const docData = logData(document);

      document.fileAnnotation(
        100,
        100,
        20,
        20,
        {
          src: stringToUint8Array('example text'),
          name: 'file.txt',
          description: 'file description',
        },
        {
          Contents: 'other description',
        },
      );

      expect(docData).toContainChunk([
        `10 0 obj`,
        `<<
/Contents (other description)
/Subtype /FileAttachment
/FS 9 0 R
/Type /Annot
/Rect [100 672 120 692]
/Border [0 0 0]
/C [0 0 0]
>>`,
      ]);
    });
  });
});
