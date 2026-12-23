interface Document {
  save(): unknown;
  restore(): unknown;
  addContent(value: string): unknown;
  widthOfString(text: string): number;
}

interface Options {
  x: number;
  y: number;
  width: number;
  height: number;
  font?: (family: string, weight: string, style: string) => string | undefined;
}

/** Draw self-contained SVG in PDFKit points and return rendering warnings. */
export declare function renderSvg(
  doc: Document,
  svg: string,
  options: Options,
): string[];
