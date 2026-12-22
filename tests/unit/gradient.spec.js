import { beforeEach, describe, expect, test } from 'vitest';
import PDFDocument from '../../lib/document';
import { logData } from './helpers';

describe('Gradient', function () {
  let document;

  beforeEach(() => {
    document = new PDFDocument({
      ...globalThis.DEFAULT_OPTIONS,
      info: { CreationDate: new Date(Date.UTC(2018, 1, 1)) },
    });
  });

  test('sorts stops and extends the first color back to zero', () => {
    const data = logData(document);
    const gradient = document.linearGradient(0, 0, 300, 0);
    gradient.stop(0.75, 'red').stop(1, 'green').stop(0.25, 'blue');
    document.rect(0, 0, 300, 300).fill(gradient);
    expect(data.join('\n')).toContain('/Bounds [0.25 0.75]');
    expect(data.join('\n')).toContain('/C0 [0 0 1]\n/C1 [0 0 1]');
  });

  test('registers reused gradients on each page and resizes opacity masks', () => {
    const gradient = document.linearGradient(0, 0, 300, 0);
    gradient.stop(0, 'red', 0.5).stop(1, 'blue');
    document.rect(0, 0, 300, 300).fill(gradient);
    const pattern = document.page.patterns[gradient.id];
    document.addPage().rect(0, 0, 300, 300).fill(gradient);
    expect(document.page.patterns[gradient.id]).toBe(pattern);
    document
      .addPage({ size: [800, 792] })
      .rect(0, 0, 300, 300)
      .fill(gradient);
    expect(document.page.patterns[gradient.id].data.BBox).toEqual([
      0, 0, 800, 792,
    ]);
  });

  test('Multiple stops', () => {
    const docData = logData(document);
    const gradient = document.linearGradient(0, 0, 300, 0);
    gradient.stop(0, 'green').stop(0.5, 'red').stop(1, 'green');
    document.rect(0, 0, 300, 300).fill(gradient);
    document.end();

    expect(docData).toContainChunk([
      '8 0 obj',
      `<<
/FunctionType 2
/Domain [0 1]
/C0 [0 0.501961 0]
/C1 [1 0 0]
/N 1
>>`,
    ]);
    expect(docData).toContainChunk([
      '9 0 obj',
      `<<
/FunctionType 2
/Domain [0 1]
/C0 [1 0 0]
/C1 [0 0.501961 0]
/N 1
>>`,
    ]);

    expect(docData).toContainChunk([
      '10 0 obj',
      `<<
/FunctionType 3
/Domain [0 1]
/Functions [8 0 R 9 0 R]
/Bounds [0.5]
/Encode [0 1 0 1]
>>`,
    ]);

    expect(docData).toContainChunk([
      '11 0 obj',
      `<<
/ShadingType 2
/ColorSpace /DeviceRGB
/Coords [0 0 300 0]
/Function 10 0 R
/Extend [true true]
>>`,
    ]);

    expect(docData).toContainChunk([
      '12 0 obj',
      `<<
/Type /Pattern
/PatternType 2
/Shading 11 0 R
/Matrix [1 0 0 -1 0 792]
>>`,
    ]);
  });

  test('holds the last color from its stop through the end', () => {
    const gradient = document.linearGradient(0, 0, 300, 0);
    gradient.stop(0, 'green').stop(0.5, 'red');
    document.fillColor(gradient).rect(0, 0, 300, 300).fill();

    const fn = document.page.patterns[gradient.id].data.Shading.data.Function;
    expect(fn.data.Bounds).toEqual([0.5]);
    expect(fn.data.Encode).toEqual([0, 1, 0, 1]);
    expect(fn.data.Functions[1].data).toMatchObject({
      C0: [1, 0, 0],
      C1: [1, 0, 0],
    });
  });
});
