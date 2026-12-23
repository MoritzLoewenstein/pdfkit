import {
  IDENTITY_MATRIX,
  type Matrix2D,
  multiplyMatrix,
  type NormalizedPathSegment,
  type RgbColor,
  renderSvg as render,
  type SvgRenderer,
} from '@moritzloewenstein/svg-pdf';
import type { renderSvg as renderDocument } from '../types/svg.js';
import PDFObject from './object.js';

type Document = Parameters<typeof renderDocument>[0];
type Options = Parameters<typeof renderDocument>[2];
type Text = Parameters<SvgRenderer['text']>[0];
const components = (m: Matrix2D) => [m.a, m.b, m.c, m.d, m.e, m.f];
const rgb = (c: RgbColor) => [c.r, c.g, c.b];

interface Ref {
  end(): void;
}
interface Gradient {
  stop(offset: number, color: number[], alpha: number): void;
  setTransform(...matrix: number[]): void;
}
interface Kit extends Document {
  _ctm: number[];
  _fontSource: unknown;
  _fontFamily: unknown;
  _font: unknown;
  _fontSize: number;
  _registeredFonts: Record<string, unknown>;
  _fillColor: unknown;
  _textOptions: unknown;
  _wrapper: unknown;
  x: number;
  y: number;
  page: {
    content: Ref;
    resources: Ref;
    patterns: Record<string, Ref>;
    ext_gstates: Record<string, Ref>;
  };
  ref(data?: object): Ref;
  transform(...matrix: number[]): void;
  opacity(alpha: number): void;
  linearGradient(...coords: number[]): Gradient;
  radialGradient(...coords: number[]): Gradient;
  fillColor(color: number[] | Gradient): void;
  strokeColor(color: Gradient | number[]): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  bezierCurveTo(...coords: number[]): void;
  closePath(): void;
  stroke(): void;
  fill(rule: string): void;
  clip(rule: string): void;
  lineWidth(width: number): void;
  lineCap(cap: string): void;
  lineJoin(join: string): void;
  miterLimit(limit: number): void;
  font(name: string): void;
  fontSize(size: number): void;
  text(text: string, x: number, y: number, options: object): void;
  image(data: Uint8Array, x: number, y: number, options: object): void;
  link(x: number, y: number, w: number, h: number, url: string): void;
}

let sequence = 0;
/** Draw self-contained SVG markup in PDFKit points. Returns parser and rendering warnings. */
export function renderSvg(
  doc: Document,
  svg: string,
  options: Options,
): string[] {
  const pdf = doc as Kit;
  const saved = {
    x: pdf.x,
    y: pdf.y,
    _font: pdf._font,
    _fontSize: pdf._fontSize,
    _fontSource: pdf._fontSource,
    _fontFamily: pdf._fontFamily,
    _fillColor: pdf._fillColor,
    _textOptions: pdf._textOptions,
    _wrapper: pdf._wrapper,
    _ctm: pdf._ctm.slice(),
  };
  const links: Parameters<Kit['link']>[] = [];
  function select(run: Text) {
    const alias = options.font?.(run.fontFamily, run.fontWeight, run.fontStyle);
    const family = run.fontFamily.split(',')[0].trim().replace(/['"]/g, '');
    const candidates = [run.font, family];
    const name =
      alias ?? candidates.find((n) => Object.hasOwn(pdf._registeredFonts, n));
    if (name) pdf.font(name);
    else pdf._font = saved._font;
    pdf.fontSize(run.fontSize);
  }
  function path(segments: readonly NormalizedPathSegment[]) {
    for (const s of segments) {
      switch (s.cmd) {
        case 'M':
          pdf.moveTo(s.x, s.y);
          break;
        case 'L':
          pdf.lineTo(s.x, s.y);
          break;
        case 'C':
          pdf.bezierCurveTo(s.x1, s.y1, s.x2, s.y2, s.x, s.y);
          break;
        case 'Z':
          pdf.closePath();
          break;
      }
    }
  }
  const surface: SvgRenderer = {
    save: () => pdf.save(),
    restore: () => pdf.restore(),
    clip(segments, rule) {
      path(segments);
      pdf.clip(rule);
    },
    drawPath(segments, stroke, rule) {
      path(segments);
      if (stroke) pdf.stroke();
      else pdf.fill(rule);
    },
    color(c, stroke) {
      if (stroke) pdf.strokeColor(rgb(c));
      else pdf.fillColor(rgb(c));
    },
    lineStyle(width, cap, join, miter, dash, offset) {
      pdf.lineWidth(width);
      pdf.lineCap(cap);
      pdf.lineJoin(join);
      pdf.miterLimit(miter);
      // SVG permits zero-length dash entries that PDFKit.dash rejects.
      pdf.addContent(
        `[${dash.map(PDFObject.number).join(' ')}] ${PDFObject.number(offset)} d`,
      );
    },
    transform: (m) => pdf.transform(...components(m)),
    opacity(alpha, blend) {
      pdf.opacity(alpha);
      if (blend !== 'Normal') {
        const name = `Svg${blend}`;
        if (!pdf.page.ext_gstates[name]) {
          const state = pdf.ref({ Type: 'ExtGState', BM: blend });
          state.end();
          pdf.page.ext_gstates[name] = state;
        }
        pdf.addContent(`/${name} gs`);
      }
    },
    gradient(def, local, _current, stroke) {
      const g =
        def.type === 'linear'
          ? pdf.linearGradient(...def.coords)
          : pdf.radialGradient(...def.coords);
      for (const stop of def.stops)
        g.stop(stop.offset, rgb(stop.color), stop.opacity);
      g.setTransform(...components(local));
      if (stroke) pdf.strokeColor(g);
      else pdf.fillColor(g);
      return undefined;
    },
    tile(w, h, placement, _current, stroke, draw) {
      // PDFKit.pattern() only supports uncolored tiles. Route the drawing calls
      // to a colored tile stream with its own font, image and paint resources.
      const { page, _ctm } = pdf;
      const [a, b, c, d, e, f] = _ctm;
      const matrix = multiplyMatrix(placement, { a, b, c, d, e, f });
      const resources = pdf.ref();
      const tile = pdf.ref({
        Type: 'Pattern',
        PatternType: 1,
        PaintType: 1,
        TilingType: 1,
        BBox: [0, 0, w, h],
        XStep: w,
        YStep: h,
        Matrix: components(matrix),
        Resources: resources,
      });
      const old = { resources: page.resources, content: page.content };
      page.resources = resources;
      page.content = tile;
      pdf._ctm = components(IDENTITY_MATRIX);
      try {
        draw();
      } finally {
        Object.assign(page, old);
        pdf._ctm = _ctm;
        resources.end();
        tile.end();
      }
      const name = `SvgTile${++sequence}`;
      page.patterns[name] = tile;
      pdf.addContent(
        stroke ? `/Pattern CS /${name} SCN` : `/Pattern cs /${name} scn`,
      );
    },
    measure(run, value) {
      select(run);
      return pdf.widthOfString(value);
    },
    text(run, value, x, y) {
      select(run);
      pdf.fillColor(rgb(run.fill));
      pdf.text(value, x, y, { lineBreak: false, baseline: 'alphabetic' });
    },
    image(bytes, { x, y, width, height }, meet) {
      pdf.image(
        bytes,
        x,
        y,
        meet
          ? { fit: [width, height], align: 'center', valign: 'center' }
          : { width, height },
      );
    },
    link(url, b) {
      links.push([b.x, b.y, b.width, b.height, url]);
    },
  };
  pdf._textOptions = null;
  pdf._wrapper = null;
  try {
    const warnings = render(surface, svg, options);
    for (const link of links) pdf.link(...link);
    return warnings;
  } finally {
    Object.assign(pdf, saved);
  }
}
