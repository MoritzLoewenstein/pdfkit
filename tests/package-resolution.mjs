import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import PDFDocument, {
  PDFDocument as NamedPDFDocument,
  PAGE_SIZES,
  toBytes,
} from '@moritzloewenstein/pdfkit';
import * as svg from '@moritzloewenstein/pdfkit/svg';
import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';
import * as browser from '../dist/pdfkit.js';

assert.equal(NamedPDFDocument, PDFDocument);
assert.deepEqual(Object.keys(svg), ['renderSvg']);
assert.equal(
  import.meta.resolve('@moritzloewenstein/pdfkit'),
  new URL('../dist/pdfkit.node.js', import.meta.url).href,
);
assert.throws(
  () => createRequire(import.meta.url)('@moritzloewenstein/pdfkit'),
  { code: 'ERR_PACKAGE_PATH_NOT_EXPORTED' },
);

const fontData = await readFile(
  new URL('./fonts/Roboto-Regular.ttf', import.meta.url),
);
const image = await readFile(
  new URL('./images/interlaced-rgb-alpha-8bit.png', import.meta.url),
);
assert.deepEqual(PAGE_SIZES.LETTER, [612, 792]);
for (const [Document, collect] of [
  [PDFDocument, toBytes],
  [browser.default, browser.toBytes],
]) {
  const doc = new Document({ font: 'Roboto', fontData });
  doc.text('Package smoke test').image(image, 72, 100);
  const cursor = [doc.x, doc.y, doc._fontSize];
  const box = { x: 72, y: 180, width: 100, height: 50 };
  assert.throws(() =>
    svg.renderSvg(
      doc,
      '<svg><g transform="translate(1 4)"><image width="2" height="2" href="data:image/png;base64,!"/></g></svg>',
      box,
    ),
  );
  const warnings = svg.renderSvg(
    doc,
    `<svg viewBox="0 0 100 50">
    <defs><linearGradient id="g"><stop stop-color="red"/><stop offset="1" stop-color="blue"/></linearGradient></defs>
    <path fill="url(#g)" d="M0 0H100V10H0Z"/>
    <text x="10" y="30" font-size="14">Vector</text>
    <image width="5" height="5" href="https://example.org/image.png"/>
  </svg>`,
    box,
  );
  assert.deepEqual(warnings, ['External image skipped']);
  assert.deepEqual([doc.x, doc.y, doc._fontSize], cursor);
  assert.equal(doc._ctmStack.length, 0);
  doc.end();
  const bytes = await collect(doc);
  assert(bytes instanceof Uint8Array);
  assert.match(new TextDecoder().decode(bytes), /^%PDF-1\.7\n[\s\S]*%%EOF\n$/);

  const loading = getDocument({ data: bytes, stopAtErrors: true });
  try {
    const page = await (await loading.promise).getPage(1);
    const text = await page.getTextContent();
    assert.equal(
      text.items.map(({ str }) => str).join(''),
      'Package smoke testVector',
    );
    const operators = await page.getOperatorList();
    assert(operators.fnArray.includes(OPS.paintImageXObject));
    assert(operators.fnArray.includes(OPS.setFillColorN));
  } finally {
    await loading.destroy();
  }
}
