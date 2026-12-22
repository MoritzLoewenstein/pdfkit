import { stringToUint8Array } from 'uint8array-extras';
import { beforeEach, describe, expect, test } from 'vitest';
import PDFDocument from '../../lib/document';
import PDFSecurity from '../../lib/security';
import { joinTokens, logData } from './helpers';

// manual mock for PDFSecurity to ensure stored id will be the same accross different systems
PDFSecurity.generateFileID = () => {
  return stringToUint8Array('mocked-pdf-id');
};

describe('acroform', () => {
  let doc;

  beforeEach(() => {
    doc = new PDFDocument({
      ...globalThis.DEFAULT_OPTIONS,
      info: { CreationDate: new Date(Date.UTC(2018, 1, 1)) },
    });
  });

  test('named JavaScript', () => {
    const expected = [
      '2 0 obj',
      // '<<\n/Dests <<\n/Names []\n>>\n/JavaScript <<\n/Names [\n(name1) <<\n/JS (my javascript goes here)\n/S /JavaScript\n>>\n]\n>>\n>>',
      joinTokens(
        '<<',
        '/Dests',
        '<<',
        '/Names',
        '[',
        ']',
        '>>',
        '/JavaScript',
        '<<',
        '/Names',
        '[',
        '(name1)',
        '<<',
        '/JS',
        '(my javascript goes here)',
        '/S',
        '/JavaScript',
        '>>',
        ']',
        '>>',
        '>>',
      ),
      'endobj',
    ];
    const docData = logData(doc);
    doc.addNamedJavaScript('name1', 'my javascript goes here');
    expect(docData.length).toBe(0);
    doc.end();
    expect(docData).toContainChunk(expected);
  });

  test('initializing with the document font defers output', () => {
    doc.addPage();
    const docData = logData(doc);
    doc.initForm();
    expect(docData.length).toBe(0);
  });

  test('selects a field font different from the form default', () => {
    const expected = [
      '12 0 obj',
      joinTokens(
        '<<',
        '/FT',
        '/Tx',
        '/Ff',
        '4096',
        '/DR',
        '<<',
        '/Font',
        '<<',
        '/F3',
        '10 0 R',
        '>>',
        '>>',
        '/DA',
        '(/F3 0 Tf 0 g)',
        '/T',
        '(file0)',
        '/Subtype',
        '/Widget',
        '/F',
        '4',
        '/Type',
        '/Annot',
        '/Rect',
        '[10 292 602 692]',
        '/Border [0 0 0]',
        '/C [0 0 0]',
        '>>',
      ),
      'endobj',
    ];

    const docData = logData(doc);
    doc.registerFont('myfont1', globalThis.ROBOTO_DATA);

    doc.font(globalThis.HELVETICA_OPTIONS.fontData);
    doc.initForm();

    doc
      .font('myfont1')
      .fontSize(25)
      .text('Test Doc', 0, 20, { width: 612, align: 'center' });
    doc
      .font(globalThis.DEFAULT_OPTIONS.font)
      .fontSize(16)
      .text('Subheading', 0, 50, { width: 612, align: 'center' });

    doc
      .font('myfont1')
      .formText('file0', 10, 100, 592, 400, { multiline: true });

    expect(docData.length).toBe(3);
    expect(docData).toContainChunk(expected);
  });

  test('push button', () => {
    const expected = [
      '10 0 obj',
      '<<\n/FT /Btn\n/Ff 65536\n/MK <<\n/CA (Test Button)\n/BG [1 1 0]\n>>\n/T (btn1)\n/Subtype /Widget\n/F 4\n/Type /Annot\n/Rect [20 742 120 772]\n/Border [0 0 0]\n/C [0 0 0]\n>>',
      'endobj',
    ];
    doc.initForm();
    const docData = logData(doc);
    let opts = {
      backgroundColor: 'yellow',
      label: 'Test Button',
    };
    doc.formPushButton('btn1', 20, 20, 100, 30, opts);
    expect(docData.length).toBe(3);
    expect(docData[0]).toBe(expected[0]);
    expect(docData[1]).toBe(expected[1]);
    expect(docData[2]).toBe(expected[2]);
  });

  describe('text format', () => {
    test('keeps shared actions separate from field formats', () => {
      doc.initForm();
      const AA = Object.freeze({
        E: { S: 'JavaScript', JS: new String('enter();') },
      });
      doc.formText('dollars', 20, 20, 50, 20, {
        AA,
        format: { type: 'number' },
      });
      const [field] = doc.page.annotations;
      expect(field.data.AA.E).toBe(AA.E);
      expect(String(field.data.AA.K.JS)).toContain('AFNumber_Keystroke');
    });

    test('number', () => {
      const expected = [
        '10 0 obj',
        '<<\n/FT /Tx\n/V (32.98)\n/AA <<\n/K <<\n/S /JavaScript\n' +
          '/JS (AFNumber_Keystroke\\(2,1,0,null,"$",true\\);)\n>>\n' +
          '/F <<\n/S /JavaScript\n/JS (AFNumber_Format\\(2,1,0,null,"$",true\\);)\n>>\n>>\n' +
          '/T (dollars)\n/Subtype /Widget\n/F 4\n/Type /Annot\n/Rect [20 752 70 772]\n/Border [0 0 0]\n/C [0 0 0]\n>>',
        'endobj',
      ];
      doc.initForm();
      const docData = logData(doc);
      let opts = {
        value: 32.98,
        format: {
          type: 'number',
          nDec: 2,
          currency: '$',
          currencyPrepend: true,
        },
      };
      doc.formText('dollars', 20, 20, 50, 20, opts);
      expect(docData.length).toBe(3);
      expect(docData).toContainChunk(expected);
    });
    test.each([
      ['MinusBlack', 0],
      ['Red', 1],
      ['ParensBlack', 2],
      ['ParensRed', 3],
    ])('number negStyle %s is passed as %i', (negStyle, index) => {
      // AFNumber_Format compares negStyle with 0 to 3. Passed by name, it
      // matched none of them and negative numbers were shown without a sign
      doc.initForm();
      doc.formText('dollars', 20, 20, 50, 20, {
        format: { type: 'number', nDec: 2, negStyle, currency: '$' },
      });
      const [field] = doc.page.annotations;
      expect(String(field.data.AA.K.JS)).toBe(
        `AFNumber_Keystroke(2,1,${index},null,"$",true);`,
      );
      expect(String(field.data.AA.F.JS)).toBe(
        `AFNumber_Format(2,1,${index},null,"$",true);`,
      );
    });

    test('number with an unknown negStyle throws', () => {
      doc.initForm();
      expect(() =>
        doc.formText('dollars', 20, 20, 50, 20, {
          format: { type: 'number', negStyle: 'parensRed' },
        }),
      ).toThrow("Invalid number format negStyle 'parensRed'");
    });

    test('date', () => {
      const expected = [
        '10 0 obj',
        '<<\n/FT /Tx\n/V (1999-12-31)\n/AA <<\n/K <<\n/S /JavaScript\n' +
          '/JS (AFDate_KeystrokeEx\\("yyyy-mm-dd"\\);)\n>>\n' +
          '/F <<\n/S /JavaScript\n/JS (AFDate_FormatEx\\("yyyy-mm-dd"\\);)\n>>\n>>\n' +
          '/T (date)\n/Subtype /Widget\n/F 4\n/Type /Annot\n/Rect [20 752 70 772]\n/Border [0 0 0]\n/C [0 0 0]\n>>',
        'endobj',
      ];
      doc.initForm();
      const docData = logData(doc);
      let opts = {
        value: '1999-12-31',
        format: {
          type: 'date',
          param: 'yyyy-mm-dd',
        },
      };
      doc.formText('date', 20, 20, 50, 20, opts);
      expect(docData.length).toBe(3);
      expect(docData).toContainChunk(expected);
    });
  });

  test('flags', () => {
    const expected = [
      '10 0 obj',
      '<<\n/FT /Tx\n' +
        '/Ff 4206599\n/Q 1\n' +
        '/T (flags)\n/Subtype /Widget\n/F 4\n/Type /Annot\n/Rect [20 752 70 772]\n/Border [0 0 0]\n/C [0 0 0]\n>>',
      'endobj',
    ];
    doc.initForm();
    const docData = logData(doc);
    let opts = {
      required: true,
      noExport: true,
      readOnly: true,
      align: 'center',
      multiline: true,
      password: true,
      noSpell: true,
    };
    doc.formText('flags', 20, 20, 50, 20, opts);
    expect(docData.length).toBe(3);
    expect(docData).toContainChunk(expected);
  });

  test('false flags should be ignored', () => {
    const expectedDoc = new PDFDocument({
      ...globalThis.DEFAULT_OPTIONS,
      info: { CreationDate: new Date(Date.UTC(2018, 1, 1)) },
    });
    expectedDoc.initForm();
    const expectedDocData = logData(expectedDoc);
    let emptyOpts = {
      align: 'center',
    };
    expectedDoc.formText('flags', 20, 20, 50, 20, emptyOpts);

    doc.initForm();
    const docData = logData(doc);
    let opts = {
      required: false,
      noExport: false,
      readOnly: false,
      align: 'center',
      multiline: false,
      password: false,
      noSpell: false,
    };
    doc.formText('flags', 20, 20, 50, 20, opts);

    expect(docData).toContainChunk(expectedDocData);
  });

  test('font size', () => {
    const expected = [
      '11 0 obj',
      '<<\n' +
        '/FT /Tx\n' +
        '/DR <<\n' +
        '/Font <<\n' +
        '/F2 10 0 R\n' +
        '>>\n' +
        '>>\n' +
        '/DA (/F2 16 Tf 0 g)\n' +
        '/T (text)\n' +
        '/Subtype /Widget\n' +
        '/F 4\n' +
        '/Type /Annot\n' +
        '/Rect [20 752 70 772]\n' +
        '/Border [0 0 0]\n' +
        '/C [0 0 0]\n' +
        '>>',
      'endobj',
    ];
    doc.registerFont('myfont1', globalThis.ROBOTO_DATA);
    doc.initForm();
    const docData = logData(doc);
    let opts = {
      fontSize: 16,
    };
    doc.font('myfont1').formText('text', 20, 20, 50, 20, opts);
    expect(docData.length).toBe(3);
    expect(docData).toContainChunk(expected);
  });

  test('field hierarchy', () => {
    const docData = logData(doc);
    doc.initForm();

    const rootField = doc.formField('rootField');
    const child1Field = doc.formField('child1Field', { parent: rootField });
    const child2Field = doc.formField('child2Field', { parent: rootField });
    doc.formText('leaf1', 10, 10, 200, 40, { parent: child1Field });
    doc.formText('leaf2', 10, 60, 200, 40, { parent: child1Field });
    doc.formText('leaf3', 10, 110, 200, 40, { parent: child2Field });

    const [first, second, third] = doc.page.annotations;
    doc.end();
    const dictionary = (ref) => docData[docData.indexOf(`${ref.id} 0 obj`) + 1];
    expect(dictionary(doc._root.data.AcroForm)).toContain(
      `/Fields [${rootField}]`,
    );
    expect(dictionary(rootField)).toContain(
      `/Kids [${child1Field} ${child2Field}]`,
    );
    expect(dictionary(child1Field)).toContain(`/Kids [${first} ${second}]`);
    expect(dictionary(child2Field)).toContain(`/Kids [${third}]`);
    for (const child of [child1Field, child2Field]) {
      expect(dictionary(child)).toContain(`/Parent ${rootField}`);
      for (const leaf of child.data.Kids) {
        expect(dictionary(leaf)).toContain(`/Parent ${child}`);
      }
    }
  });
});
