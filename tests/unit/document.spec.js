import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import PDFDocument from '../../lib/document';
import { logData } from './helpers';

describe('PDFDocument', () => {
  test.each([
    ['1.7ext3', 3],
    ['1.7ext8', 8],
  ])('declares the Adobe extension for %s', (pdfVersion, ExtensionLevel) => {
    const doc = new PDFDocument({ ...globalThis.DEFAULT_OPTIONS, pdfVersion });
    expect(doc._root.data.Extensions).toEqual({
      ADBE: { BaseVersion: '1.7', ExtensionLevel },
    });
  });

  test('switchToPage restores each page transform and saved graphics state', () => {
    const doc = new PDFDocument({
      ...globalThis.DEFAULT_OPTIONS,
      bufferPages: true,
    });
    doc.save().translate(50, 50);
    doc.addPage({ size: [612, 600] });
    doc.save().translate(30, 30);
    for (const index of [0, 1]) {
      doc.switchToPage(index);
      doc.link(10, 10, 100, 20, 0);
      doc.restore().link(10, 10, 100, 20, 0);
      const top = index === 0 ? 792 : 600;
      const shift = index === 0 ? 50 : 30;
      const [translated, restored] = doc.page.annotations;
      expect(translated.data.Rect).toEqual([
        10 + shift,
        top - 30 - shift,
        110 + shift,
        top - 10 - shift,
      ]);
      expect(restored.data.Rect).toEqual([10, top - 30, 110, top - 10]);
    }
    doc.end();
  });

  test.each([true, false])(
    'counts visible outline descendants when expanded is %s',
    (expanded) => {
      const doc = new PDFDocument(globalThis.DEFAULT_OPTIONS);
      const chapter = doc.outline.addItem('Chapter', { expanded });
      const section = chapter.addItem('Section', { expanded: true });
      section.addItem('First');
      chapter.addItem('Closed').addItem('Hidden');
      doc.end();
      expect(doc.outline.outlineData.Count).toBe(expanded ? 4 : undefined);
      expect(chapter.outlineData.Count).toBe(expanded ? 3 : -3);
      expect(section.outlineData.Count).toBe(1);
      expect(chapter.children[1].outlineData.Count).toBe(-1);
    },
  );

  describe('font option', () => {
    let fontSpy;

    beforeEach(() => {
      fontSpy = vi.spyOn(PDFDocument.prototype, 'font').mockReturnThis();
    });

    afterEach(() => {
      fontSpy.mockRestore();
    });

    test('a string value', () => {
      expect(() => {
        new PDFDocument({
          font: globalThis.DEFAULT_OPTIONS.font,
          fontData: globalThis.DEFAULT_OPTIONS.fontData,
        });
      }).not.toThrow();
    });

    test('incomplete font options', () => {
      expect(() => {
        new PDFDocument();
      }).toThrowErrorMatchingInlineSnapshot(
        `[Error: default font data is required, missing options.font, options.fontData]`,
      );
      expect(() => {
        new PDFDocument({ font: null });
      }).toThrowErrorMatchingInlineSnapshot(
        `[Error: default font data is required, missing options.font, options.fontData]`,
      );
      expect(() => {
        new PDFDocument({ font: false });
      }).toThrowErrorMatchingInlineSnapshot(
        `[Error: default font data is required, missing options.font, options.fontData]`,
      );
      expect(() => {
        new PDFDocument({ font: '' });
      }).toThrowErrorMatchingInlineSnapshot(
        `[Error: default font data is required, missing options.font, options.fontData]`,
      );

      expect(() => {
        new PDFDocument({ fontData: null });
      }).toThrowErrorMatchingInlineSnapshot(
        `[Error: default font data is required, missing options.font, options.fontData]`,
      );
      expect(() => {
        new PDFDocument({ fontData: false });
      }).toThrowErrorMatchingInlineSnapshot(
        `[Error: default font data is required, missing options.font, options.fontData]`,
      );
      expect(() => {
        new PDFDocument({ fontData: '' });
      }).toThrowErrorMatchingInlineSnapshot(
        `[Error: default font data is required, missing options.font, options.fontData]`,
      );

      expect(fontSpy).not.toHaveBeenCalled();
    });
  });

  describe('document info', () => {
    test('accepts properties with value undefined', () => {
      expect(
        () =>
          new PDFDocument({
            ...globalThis.DEFAULT_OPTIONS,
            info: { Title: undefined },
          }),
      ).not.toThrow(
        new TypeError("Cannot read property 'toString' of undefined"),
      );
    });

    test('accepts properties with value null', () => {
      expect(
        () =>
          new PDFDocument({
            ...globalThis.DEFAULT_OPTIONS,
            info: { Title: null },
          }),
      ).not.toThrow(new TypeError("Cannot read property 'toString' of null"));
    });
  });

  test('metadata is present for PDF 1.4', () => {
    let doc = new PDFDocument({
      ...globalThis.DEFAULT_OPTIONS,
      pdfVersion: '1.4',
    });
    const data = logData(doc);
    doc.end();

    let catalog = data[data.length - 28];

    expect(catalog).toContain('/Metadata');
  });

  test('metadata is NOT present for PDF 1.3', () => {
    let doc = new PDFDocument({
      ...globalThis.DEFAULT_OPTIONS,
      pdfVersion: '1.3',
    });
    const data = logData(doc);
    doc.end();

    let catalog = data[data.length - 27];

    expect(catalog).not.toContain('/Metadata');
  });
});
