/*
PDFDocument - represents an entire PDF document
By Devon Govett
*/

import { isUint8Array, stringToUint8Array } from 'uint8array-extras';
import { toBlob, toBytes } from './document_util';
import LineWrapper from './line_wrapper';
import MiniEmitter from './mini_emitter';
import AcroFormMixin from './mixins/acroform';
import AnnotationsMixin from './mixins/annotations';
import AttachmentsMixin from './mixins/attachments';
import ColorMixin from './mixins/color';
import FontsMixin from './mixins/fonts';
import ImagesMixin from './mixins/images';
import MarkingsMixin from './mixins/markings';
import MetadataMixin from './mixins/metadata';
import OutlineMixin from './mixins/outline';
import PageLabelsMixin from './mixins/page_labels';
import SubsetMixin from './mixins/subsets';
import TableMixin from './mixins/table';
import TextMixin from './mixins/text';
import VectorMixin from './mixins/vector';
import PDFNameTree from './name_tree';
import PDFObject from './object';
import PDFObjectStreams from './object_streams';
import PDFPage, { PAGE_SIZES } from './page';
import PDFReference from './reference';
import PDFSecurity from './security';

class PDFDocument extends MiniEmitter {
  constructor(options = {}) {
    super();
    this.options = options;

    // Web ReadableStream setup
    this._controller = null;
    this._pendingChunks = [];
    this._readable = new ReadableStream({
      start: (controller) => {
        this._controller = controller;
        if (this._pendingChunks.length) {
          for (const chunk of this._pendingChunks) controller.enqueue(chunk);
          this._pendingChunks.length = 0;
        }
      },
    });

    // PDF version
    const pdfVersion =
      options.pdfVersion ??
      (['PDF/A-1', 'PDF/A-1a', 'PDF/A-1b'].includes(options.subset)
        ? '1.4'
        : '1.7');
    switch (pdfVersion) {
      case '1.3':
        this.version = 1.3;
        break;
      case '1.4':
        this.version = 1.4;
        break;
      case '1.5':
        this.version = 1.5;
        break;
      case '1.6':
        this.version = 1.6;
        break;
      default:
        this.version = 1.7;
        break;
    }

    // Whether streams should be compressed
    this.compress =
      this.options.compress != null ? this.options.compress : true;
    if (options.objectStreams) {
      this._objectStreams = new PDFObjectStreams(this, options);
    }

    this._pageBuffer = [];
    this._pageBufferStart = 0;

    // The PDF object store
    this._offsets = [];
    this._waiting = 0;
    this._ended = false;
    this._offset = 0;
    const Pages = this.ref({
      Type: 'Pages',
      Count: 0,
      Kids: [],
    });

    const Names = this.ref({
      Dests: new PDFNameTree(),
    });

    this._root = this.ref({
      Type: 'Catalog',
      Pages,
      Names,
    });

    if (pdfVersion === '1.7ext3' || pdfVersion === '1.7ext8') {
      this._root.data.Extensions = {
        ADBE: {
          BaseVersion: '1.7',
          ExtensionLevel: pdfVersion === '1.7ext3' ? 3 : 8,
        },
      };
    }

    if (this.options.lang) {
      this._root.data.Lang = new String(this.options.lang);
    }
    if (options.pageLayout) {
      const layout = options.pageLayout;
      this._root.data.PageLayout =
        layout.charAt(0).toUpperCase() + layout.slice(1);
    }

    // The current page
    this.page = null;

    // Initialize mixins
    this.initMetadata();
    this.initColor();
    this.initVector();
    this.initFonts(
      options.font,
      options.fontData,
      options.fontFamily,
      options.fontSize,
    );
    this.initText();
    this.initImages();
    this.initOutline();
    this.initMarkings(options);
    this.initTables();
    this.initSubset(options);

    // Initialize the metadata
    this.info = {
      Producer: 'PDFKit',
      Creator: 'PDFKit',
      CreationDate: new Date(),
    };

    if (this.options.info) {
      for (let key in this.options.info) {
        const val = this.options.info[key];
        this.info[key] = val;
      }
    }

    if (this.options.displayTitle) {
      this._root.data.ViewerPreferences = this.ref({
        DisplayDocTitle: true,
      });
    }

    // Generate file ID
    this._id = PDFSecurity.generateFileID(this.info);

    // Initialize security settings
    this._security = PDFSecurity.create(this, options);

    // Write the header
    // PDF version
    this._write(`%PDF-${this.version}`);

    // 4 binary chars, as recommended by the spec
    this._write(Uint8Array.of(0x25, 0xff, 0xff, 0xff, 0xff, 0x0a));

    if (typeof options.onPageAdded === 'function') {
      const { onPageAdded } = options;
      this.on('pageAdded', () => onPageAdded(this));
    }

    // Add the first page
    if (this.options.autoFirstPage !== false) {
      this.addPage();
    }
  }

  // Expose the Web ReadableStream
  get stream() {
    return this._readable;
  }

  pipe(dest) {
    const reader = this._readable.getReader();
    if (typeof dest.write !== 'function' || typeof dest.end !== 'function') {
      throw new Error('dest is not a valid nodejs writable stream');
    }

    function start() {
      reader.read().then(function pump({ done, value }) {
        if (done) {
          dest.end();
        } else {
          dest.write(value);
          reader.read().then(pump);
        }
      });
    }

    start();
    return dest;
  }

  addPage(options) {
    // end the current page if needed
    if (!this.options.bufferPages) {
      this.flushPages();
    }

    // Apply explicit font changes before computing font-relative margins.
    if (options?.font) this.font(options.font, options.fontFamily);
    if (options?.fontSize) this.fontSize(options.fontSize);
    if (this.options.bufferPages && this.page) {
      this.page._ctm = this._ctm;
      this.page._ctmStack = this._ctmStack.map((ctm) => ctm.slice());
    }
    this.page = new PDFPage(this, options ?? this.options);
    this._pageBuffer.push(this.page);

    // add the page to the object store
    const pages = this._root.data.Pages.data;
    pages.Kids.push(this.page.dictionary);
    pages.Count++;

    // reset x and y coordinates
    this.x = this.page.margins.left;
    this.y = this.page.margins.top;

    // flip PDF coordinate system so that the origin is in
    // the top left rather than the bottom left
    this._ctm = [1, 0, 0, 1, 0, 0];
    this.transform(1, 0, 0, -1, 0, this.page.height);

    this.emit('pageAdded');

    return this;
  }

  continueOnNewPage(options) {
    const pageMarkings = this.endPageMarkings(this.page);

    // Inherited page geometry must not reset the current text font or size.
    if (options == null) {
      const {
        font: _font,
        fontFamily: _family,
        fontSize: _size,
        ...pageOptions
      } = this.page._options;
      this.addPage(pageOptions);
    } else {
      this.addPage(options);
    }

    this.initPageMarkings(pageMarkings);

    return this;
  }

  bufferedPageRange() {
    return { start: this._pageBufferStart, count: this._pageBuffer.length };
  }

  switchToPage(n) {
    let page;
    if (!(page = this._pageBuffer[n - this._pageBufferStart])) {
      throw new Error(
        `switchToPage(${n}) out of bounds, current buffer covers pages ${
          this._pageBufferStart
        } to ${this._pageBufferStart + this._pageBuffer.length - 1}`,
      );
    }

    // Continue each page's content stream with the transform it ended with.
    this.page._ctm = this._ctm;
    this.page._ctmStack = this._ctmStack;
    this._ctm = page._ctm;
    this._ctmStack = page._ctmStack;
    return (this.page = page);
  }

  flushPages() {
    // this local variable exists so we're future-proof against
    // reentrant calls to flushPages.
    const pages = this._pageBuffer;
    this._pageBuffer = [];
    this._pageBufferStart += pages.length;
    for (let page of pages) {
      this.endPageMarkings(page);
      page.end();
    }
  }

  addNamedDestination(name, ...args) {
    if (args.length === 0) {
      args = ['XYZ', null, null, null];
    }
    if (args[0] === 'XYZ' && args[2] !== null) {
      args[2] = this.page.height - args[2];
    }
    args.unshift(this.page.dictionary);
    this._root.data.Names.data.Dests.add(name, args);
  }

  addNamedEmbeddedFile(name, ref) {
    if (!ref) throw new Error(`No ref specified for embedded file ${name}`);

    if (!this._root.data.Names.data.EmbeddedFiles) {
      // disabling /Limits for this tree fixes attachments not showing in Adobe Reader
      this._root.data.Names.data.EmbeddedFiles = new PDFNameTree({
        limits: false,
      });
    }

    // add filespec to EmbeddedFiles
    this._root.data.Names.data.EmbeddedFiles.add(name, ref);
  }

  addNamedJavaScript(name, js) {
    if (!this._root.data.Names.data.JavaScript) {
      this._root.data.Names.data.JavaScript = new PDFNameTree();
    }
    let data = {
      JS: new String(js),
      S: 'JavaScript',
    };
    this._root.data.Names.data.JavaScript.add(name, data);
  }

  ref(data) {
    const ref = new PDFReference(this, this._offsets.length + 1, data);
    this._offsets.push(null); // placeholder for this object's offset once it is finalized
    this._waiting++;
    return ref;
  }

  _read() {}
  // do nothing, but this method is required by node

  _write(data) {
    if (!isUint8Array(data)) {
      data = stringToUint8Array(data + '\n');
    }

    this.push(data);
    this._offset += data.length;
  }

  push(data) {
    if (this._controller) {
      this._controller.enqueue(data);
    } else {
      this._pendingChunks.push(data);
    }
    // emit Node-like 'data' event for compatibility
    this.emit('data', data);
  }

  addContent(data) {
    this.page.write(data);
    return this;
  }

  _refEnd(ref) {
    this._offsets[ref.id - 1] = ref.offset;
    if (--this._waiting === 0 && this._ended) {
      this._ended = false;
      this._finalize();
    }
  }

  end() {
    this.flushPages();

    this._info = this.ref();
    for (let key in this.info) {
      let val = this.info[key];
      if (val === undefined) continue;
      if (typeof val === 'string') {
        val = new String(val);
      }

      let entry = this.ref(val);
      entry.end();

      this._info.data[key] = entry;
    }

    this._info.end();

    for (let name in this._fontFamilies) {
      const font = this._fontFamilies[name];
      font.finalize();
    }

    this.endOutline();
    this.endMarkings();

    if (this.subset) {
      this.endSubset();
    }

    this.endMetadata();

    this._root.end();
    this._root.data.Pages.end();
    this._root.data.Names.end();
    this.endAcroForm();

    if (this._root.data.ViewerPreferences) {
      this._root.data.ViewerPreferences.end();
    }

    if (this._security) {
      this._security.end();
    }

    if (this._waiting === 0) {
      this._finalize();
    } else {
      this._ended = true;
    }
  }

  _finalize() {
    if (this._objectStreams) {
      this._objectStreams.finalize();
    } else {
      this._writeCrossReferenceTable();
    }

    this._controller.close();
    this.emit('end');
  }

  _writeCrossReferenceTable() {
    // generate xref
    const xRefOffset = this._offset;
    this._write('xref');
    this._write(`0 ${this._offsets.length + 1}`);
    this._write('0000000000 65535 f ');

    for (let offset of this._offsets) {
      offset = `0000000000${offset}`.slice(-10);
      this._write(offset + ' 00000 n ');
    }

    // trailer
    const trailer = {
      Size: this._offsets.length + 1,
      Root: this._root,
      Info: this._info,
      ID: [this._id, this._id],
    };
    if (this._security) {
      trailer.Encrypt = this._security.dictionary;
    }

    this._write('trailer');
    this._write(PDFObject.convert(trailer));

    this._write('startxref');
    this._write(`${xRefOffset}`);
    this._write('%%EOF');
  }

  toString() {
    return '[object PDFDocument]';
  }
}

const mixin = (methods) => {
  Object.assign(PDFDocument.prototype, methods);
};

mixin(MetadataMixin);
mixin(ColorMixin);
mixin(VectorMixin);
mixin(FontsMixin);
mixin(TextMixin);
mixin(ImagesMixin);
mixin(AnnotationsMixin);
mixin(OutlineMixin);
mixin(MarkingsMixin);
mixin(AcroFormMixin);
mixin(AttachmentsMixin);
mixin(PageLabelsMixin);
mixin(SubsetMixin);
mixin(TableMixin);

PDFDocument.LineWrapper = LineWrapper;

export { PAGE_SIZES, PDFDocument, toBlob, toBytes };
export default PDFDocument;
