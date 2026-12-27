/* ============================================================================
   HSE Insight Hub — 기존 문서 텍스트 추출 (공용·독립 모듈)
   js/doc-extract.js · window.HSEDocExtract

   · AI JSA 「④ 기존 JSA AI Upgrade」에서 업로드한 기존 JSA 문서의 본문을
     브라우저 안에서만 읽어 텍스트로 바꾼다(서버 업로드 없음 — 추출된 텍스트만 전송).
   · 지원: PDF · DOCX · DOC(Word 97-2003/RTF/HTML) · HWPX · XLSX · XLS · TXT · CSV
     구형 .hwp(바이너리)는 브라우저에서 읽지 않고 안내 문구를 돌려준다.
   · 스캔 이미지 PDF: 페이지당 글자가 거의 없으면 pdf.js 로 앞쪽 페이지(최대 4쪽)를
     캔버스에 그려 JPEG 이미지로 돌려준다(images). 글자가 없어도 이미지가 있으면 실패가 아니다.
   · 사진 문서(JPG·PNG·WEBP·HEIC)는 jsa.js 가 브라우저에서 축소·JPEG 변환해 문서 이미지로 쓴다.
     이 모듈은 형식 판별(isImage)과 안내 문구를 제공한다.
   · 구현 참고: 같은 사이트의 chem.js(MSDS 파일 파서)와 같은 방식
       PDF  = pdf.js(CDN)
       DOCX·HWPX = ZIP + XML (DecompressionStream, 없으면 fflate)
       XLSX·XLS  = SheetJS(CDN)
       DOC  = OLE 복합문서(CFB) 조각표 → 없으면 UTF-16/CP949 휴리스틱
       TXT·CSV = BOM·UTF-8·CP949 자동 판별
   · 라이브러리는 필요할 때만 CDN에서 불러온다(첫 사용 시 1회).
   ========================================================================== */
(function () {
  'use strict';

  var PDFJS_SRC = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js';
  var PDFJS_WORKER = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js';
  var FFLATE_SRC = 'https://cdn.jsdelivr.net/npm/fflate@0.8.2/umd/index.js';
  var XLSX_SRC = 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js';
  /* 버전 고정 CDN + sha384 SRI — curl 로 받은 파일과 npm 원본 tarball 의 해시가 같다.
     받은 파일이 다르면 브라우저가 실행하지 않는다(공급망 변조 차단). */
  var SRI = {};
  SRI[FFLATE_SRC] = 'sha384-DT0Ls0mO7JmjTnT+oBuMhEJzYJO1zUqzuuMXNdnOmOQRIpN2BgSjvBV/j50NngIT';
  SRI[XLSX_SRC] = 'sha384-vtjasyidUo0kW94K5MXDXntzOJpQgBKXmE7e2Ga4LG0skTTLeBi97eFAXsqewJjw';

  var ACCEPT = '.pdf,.docx,.doc,.hwpx,.xlsx,.xls,.txt,.csv,.jpg,.jpeg,.png,.webp,.heic,.heif';
  var EXT_RE = /\.(pdf|docx|doc|hwpx|xlsx|xls|txt|csv)$/i;
  var IMAGE_EXT_RE = /\.(jpe?g|png|webp|heic|heif|bmp|gif|tiff?)$/i;
  var IMAGE_ACCEPT = '.jpg,.jpeg,.png,.webp,.heic,.heif,image/*';
  var LABEL = 'PDF·Word(DOCX·DOC)·한글(HWPX)·Excel(XLSX·XLS)·TXT·CSV·사진(JPG·PNG·스캔 PDF) — 구형 .hwp는 HWPX·PDF로 변환 필요';
  var MAX_PDF_PAGES = 40;
  /* 스캔 PDF 판정: 페이지당 이만큼도 글자가 없으면 이미지 문서로 보고 페이지를 그린다 */
  var SCAN_MIN_CHARS_PER_PAGE = 80;
  var MAX_SCAN_PAGES = 4;
  var PDF_RENDER_LONG_SIDE = 1500;   /* 문서 판독용 — 글자가 읽히도록 1280보다 크게 */
  var PDF_RENDER_QUALITY = 0.8;
  var HWP_GUIDE = '구형 한글(.hwp) 파일은 브라우저에서 본문을 읽을 수 없습니다. 한글에서 「다른 이름으로 저장 → HWPX」로 저장하거나 PDF로 인쇄해 올려 주세요.';

  var UTF8_DEC = new TextDecoder('utf-8');
  var UTF16LE_DEC = new TextDecoder('utf-16le');
  var CP949_DEC = (function () {
    try { return new TextDecoder('euc-kr'); } catch (e) { return new TextDecoder('utf-8'); }
  })();
  var scriptLoads = {};

  function extOf(name) {
    var m = String(name || '').match(/\.([a-z0-9]+)$/i);
    return m ? m[1].toLowerCase() : '';
  }

  function loadScriptOnce(src, ready, errMsg) {
    if (ready()) return Promise.resolve(true);
    if (scriptLoads[src]) return scriptLoads[src];
    scriptLoads[src] = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = src;
      if (SRI[src]) {
        s.integrity = SRI[src];
        s.crossOrigin = 'anonymous';   /* SRI 검사에 필요 */
      }
      s.onload = function () { try { ready(); } catch (e) { /* noop */ } resolve(true); };
      s.onerror = function () { delete scriptLoads[src]; reject(new Error(errMsg)); };
      document.head.appendChild(s);
    });
    return scriptLoads[src];
  }

  /* ------------------------------------------------------------------ PDF */
  var pdfjsPromise = null;
  function loadPdfJs() {
    if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
    if (pdfjsPromise) return pdfjsPromise;
    pdfjsPromise = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = PDFJS_SRC;
      s.onload = function () {
        try {
          if (window.pdfjsLib) {
            window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER;
            resolve(window.pdfjsLib);
          } else reject(new Error('PDF 라이브러리를 초기화하지 못했습니다.'));
        } catch (e) { reject(e); }
      };
      s.onerror = function () { reject(new Error('PDF 라이브러리를 불러오지 못했습니다. 네트워크를 확인하세요.')); };
      document.head.appendChild(s);
    });
    return pdfjsPromise;
  }

  async function openPdf(file) {
    var lib = await loadPdfJs();
    var buf = await file.arrayBuffer();
    var base = PDFJS_SRC.replace('/build/pdf.min.js', '/');
    return lib.getDocument({
      data: buf,
      cMapUrl: base + 'cmaps/',
      cMapPacked: true,
      standardFontDataUrl: base + 'standard_fonts/',
      useSystemFonts: true
    }).promise;
  }

  async function pdfText(file) {
    var pdf = await openPdf(file);
    var out = [];
    var pageChars = [];
    var pages = Math.min(pdf.numPages, MAX_PDF_PAGES);
    for (var p = 1; p <= pages; p++) {
      var page = await pdf.getPage(p);
      var tc = await page.getTextContent();
      /* 줄바꿈 복원: y좌표가 바뀌면 개행 */
      var lastY = null, line = [], lines = [];
      tc.items.forEach(function (it) {
        var y = it.transform ? Math.round(it.transform[5]) : null;
        if (lastY !== null && y !== null && Math.abs(y - lastY) > 2) { lines.push(line.join('')); line = []; }
        line.push(it.str);
        lastY = y;
      });
      if (line.length) lines.push(line.join(''));
      var pageText = lines.join('\n');
      out.push(pageText);
      pageChars.push(plainLen(pageText));
    }
    return { text: out.join('\n\f\n'), pages: pdf.numPages, truncated: pdf.numPages > pages, pageChars: pageChars };
  }

  /* 스캔 이미지 PDF → 페이지를 캔버스에 그려 JPEG(base64) 로. 앞 최대 4쪽. */
  async function pdfPageImages(file, maxPages, selectedPages) {
    var pdf = await openPdf(file);
    var targets = Array.isArray(selectedPages) ? selectedPages.filter(function (p) { return p >= 1 && p <= pdf.numPages; }) : Array.from({length: pdf.numPages}, function (_, i) { return i + 1; });
    targets = targets.slice(0, maxPages || MAX_SCAN_PAGES);
    var images = [];
    var stem = String(file.name || 'document.pdf').replace(/\.pdf$/i, '').slice(0, 60);
    for (var i = 0; i < targets.length; i++) {
      var p = targets[i];
      try {
      var page = await pdf.getPage(p);
      var v1 = page.getViewport({ scale: 1 });
      var scale = Math.min(3, Math.max(1, PDF_RENDER_LONG_SIDE / Math.max(1, Math.max(v1.width, v1.height))));
      var vp = page.getViewport({ scale: scale });
      var canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(vp.width));
      canvas.height = Math.max(1, Math.round(vp.height));
      var ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
      var dataUrl = canvas.toDataURL('image/jpeg', PDF_RENDER_QUALITY);
      images.push({
        name: stem + ' ' + p + '쪽',
        mimeType: 'image/jpeg',
        b64: dataUrl.split(',')[1] || '',
        w: canvas.width,
        h: canvas.height,
        page: p
      });
      canvas.width = 0;
      canvas.height = 0;
      } catch (e) { /* Preserve other rendered pages; missing pages are reported by extract. */ }
    }
    return { images: images, pages: pdf.numPages, rendered: images.length };
  }

  /* ------------------------------------------------- ZIP (DOCX · HWPX) */
  function zipIndex(u8) {
    var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    var eocd = -1;
    var floor = Math.max(0, u8.length - 66000);
    for (var i = u8.length - 22; i >= floor; i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('문서 압축 구조를 찾지 못했습니다. 암호가 걸린 문서이거나 확장자와 실제 형식이 다른 파일입니다.');
    var count = dv.getUint16(eocd + 10, true);
    var p = dv.getUint32(eocd + 16, true);
    var entries = new Map();
    for (var k = 0; k < count; k++) {
      if (p + 46 > u8.length || dv.getUint32(p, true) !== 0x02014b50) break;
      var method = dv.getUint16(p + 10, true);
      var csize = dv.getUint32(p + 20, true);
      var nlen = dv.getUint16(p + 28, true);
      var xlen = dv.getUint16(p + 30, true);
      var clen = dv.getUint16(p + 32, true);
      var lho = dv.getUint32(p + 42, true);
      var name = UTF8_DEC.decode(u8.subarray(p + 46, p + 46 + nlen));
      entries.set(name, { method: method, csize: csize, lho: lho });
      p += 46 + nlen + xlen + clen;
    }
    return entries;
  }

  async function inflateRaw(bytes) {
    var ds = new DecompressionStream('deflate-raw');
    var stream = new Blob([bytes]).stream().pipeThrough(ds);
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  async function zipEntryBytes(u8, e) {
    var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    if (dv.getUint32(e.lho, true) !== 0x04034b50) throw new Error('압축 항목 헤더가 올바르지 않습니다.');
    var nlen = dv.getUint16(e.lho + 26, true);
    var xlen = dv.getUint16(e.lho + 28, true);
    var start = e.lho + 30 + nlen + xlen;
    var end = e.csize ? Math.min(start + e.csize, u8.length) : u8.length;
    var raw = u8.subarray(start, end);
    if (e.method === 0) return raw;
    if (e.method !== 8) throw new Error('지원하지 않는 압축 방식입니다.');
    return inflateRaw(raw);
  }

  async function zipOpen(buf) {
    var u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    if (typeof DecompressionStream === 'function') {
      var entries = zipIndex(u8);
      return {
        names: function () { return Array.from(entries.keys()); },
        has: function (n) { return entries.has(n); },
        bytes: async function (n) {
          var e = entries.get(n);
          if (!e) throw new Error('문서 안에서 ' + n + ' 을(를) 찾지 못했습니다.');
          return zipEntryBytes(u8, e);
        }
      };
    }
    var ff = await loadFflate();
    var obj;
    try { obj = ff.unzipSync(u8); } catch (e) {
      throw new Error('문서 압축을 해제하지 못했습니다. 암호가 걸려 있거나 손상된 파일일 수 있습니다.');
    }
    return {
      names: function () { return Object.keys(obj); },
      has: function (n) { return Object.prototype.hasOwnProperty.call(obj, n); },
      bytes: async function (n) { return obj[n]; }
    };
  }

  async function loadFflate() {
    await loadScriptOnce(FFLATE_SRC, function () { return !!window.fflate; }, '압축 해제 라이브러리를 불러오지 못했습니다.');
    if (!window.fflate) throw new Error('압축 해제 라이브러리를 초기화하지 못했습니다.');
    return window.fflate;
  }

  /* ------------------------------------------- XML(OOXML·OWPML) → 평문 */
  function decodeXmlEntities(s) {
    return s
      .replace(/&#x([0-9a-fA-F]+);/g, function (m, h) {
        try { return String.fromCodePoint(parseInt(h, 16)); } catch (e) { return ''; }
      })
      .replace(/&#(\d+);/g, function (m, d) {
        try { return String.fromCodePoint(parseInt(d, 10)); } catch (e) { return ''; }
      })
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&');
  }

  function xmlToText(xml) {
    var s = String(xml)
      .replace(/<\?[\s\S]*?\?>/g, ' ')
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<w:p\b[^>]*\/>/gi, '\n')
      .replace(/<hp:p\b[^>]*\/>/gi, '\n');
    /* 표: 셀 안의 마지막 문단은 줄바꿈 없이 셀 구분(탭)으로 */
    s = s.replace(/<\/(?:w|hp):p>\s*<\/(?:w|hp):tc>/gi, '\u0001');
    s = s.replace(/<\/(?:w|hp):tc>/gi, '\t');
    s = s.replace(/<\/(?:w|hp):tr>/gi, '\n');
    s = s.replace(/<\/(?:w|hp):p>/gi, '\n');
    s = s.replace(/<\/(?:a|w|hp):(?:hdr|ftr|sectPr)>/gi, '\n');
    s = s.replace(/<(?:w|hp):tab\b[^>]*\/>/gi, '\t');
    s = s.replace(/<(?:w|hp):br\b[^>]*\/>/gi, '\n');
    s = s.replace(/<\/(?:w|hp):tbl>/gi, '\n');
    s = s.replace(/<[^>]+>/g, '');
    s = decodeXmlEntities(s);
    return s
      .replace(/\u0001/g, '\t')
      .replace(/[ \t]+\t/g, '\t')
      .replace(/\t{3,}/g, '\t\t')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .replace(/\u0000/g, '');
  }

  async function docxText(file) {
    var zip = await zipOpen(await file.arrayBuffer());
    if (!zip.has('word/document.xml')) {
      throw new Error('DOCX 본문(word/document.xml)이 없습니다. 암호가 걸린 문서이거나 실제로는 DOCX가 아닌 파일입니다.');
    }
    var out = xmlToText(UTF8_DEC.decode(await zip.bytes('word/document.xml')));
    var extras = ['word/footnotes.xml', 'word/endnotes.xml'];
    for (var i = 0; i < extras.length; i++) {
      if (!zip.has(extras[i])) continue;
      var extra = xmlToText(UTF8_DEC.decode(await zip.bytes(extras[i]))).trim();
      if (extra) out += '\n' + extra;
    }
    return { text: out };
  }

  async function hwpxText(file) {
    var zip = await zipOpen(await file.arrayBuffer());
    var names = zip.names()
      .filter(function (n) { return /^Contents\/section[0-9]*\.xml$/i.test(n); })
      .sort(function (a, b) {
        var na = parseInt((a.match(/(\d+)\.xml$/) || [0, '0'])[1], 10);
        var nb = parseInt((b.match(/(\d+)\.xml$/) || [0, '0'])[1], 10);
        return na - nb;
      });
    if (!names.length) {
      throw new Error('HWPX 본문(Contents/section*.xml)을 찾지 못했습니다. 한글에서 다시 저장하거나 .docx·PDF로 올려 주세요.');
    }
    var parts = [];
    for (var i = 0; i < names.length; i++) {
      parts.push(xmlToText(UTF8_DEC.decode(await zip.bytes(names[i]))));
    }
    return { text: parts.join('\n\f\n') };
  }

  /* --------------------------------------------------- XLSX·XLS (SheetJS) */
  async function loadSheetJs() {
    await loadScriptOnce(XLSX_SRC, function () { return !!window.XLSX; }, 'Excel 라이브러리를 불러오지 못했습니다. 네트워크를 확인하세요.');
    if (!window.XLSX) throw new Error('Excel 라이브러리를 초기화하지 못했습니다.');
    return window.XLSX;
  }

  /* D13 — Excel 형식 검증(묵시 텍스트 fallback 차단).
     · .xlsx : 엄격한 ZIP 구조(EOCD·중앙디렉터리) + OOXML 패키지(xl/workbook.xml·[Content_Types].xml)를
       실제로 열어 확인한다. DOCX 위장·가짜 PK 텍스트·손상 ZIP 은 SheetJS 에 넘기기 전에 거부.
     · .xls  : 검증된 CFB(OLE) 안의 Workbook/Book 스트림 또는 명시적 raw BIFF 매직+구조만 허용.
       PDF·CSV·HTML·UTF-16 TSV 를 .xls 로 바꾼 파일은 명확한 한국어 안내와 함께 거부한다. */
  function excelFormatError(msg) {
    var e = new Error(msg);
    e.code = 'type_mismatch';
    return e;
  }
  function xlsxZipError(name, err) {
    return excelFormatError('파일 내용이 .xlsx 형식이 아닙니다 — Excel 통합 문서(ZIP 패키지) 구조를 찾지 못했습니다. 확장자만 바꾼 파일이나 손상된 파일은 Excel에서 다시 저장해 올려 주세요. (' + String((err && err.message) || err).slice(0, 80) + ')');
  }
  async function validateXlsxPackage(file) {
    var buf = new Uint8Array(await file.arrayBuffer());
    if (buf.length < 22 || buf[0] !== 0x50 || buf[1] !== 0x4B) throw typeMismatch(file.name, 'xlsx');
    var zip;
    try { zip = await zipOpen(buf); }
    catch (e) { throw xlsxZipError(file.name, e); }
    var names = zip.names();
    var lower = {};
    names.forEach(function (n) { lower[String(n).toLowerCase()] = n; });
    if (!lower['xl/workbook.xml']) {
      if (lower['word/document.xml']) throw excelFormatError('파일 내용이 .xlsx 형식이 아닙니다 — Word 문서(.docx)를 확장자만 .xlsx로 바꾼 파일로 보입니다. Excel 통합 문서(*.xlsx)로 저장해 올려 주세요.');
      throw excelFormatError('파일 내용이 .xlsx 형식이 아닙니다 — Excel 통합 문서 구조(xl/workbook.xml)가 없습니다. Excel에서 다시 저장해 올려 주세요.');
    }
    if (!lower['[content_types].xml']) throw excelFormatError('파일 내용이 .xlsx 형식이 아닙니다 — Excel 패키지 구성([Content_Types].xml)이 없습니다. Excel에서 다시 저장해 올려 주세요.');
    var wbxml = null;
    try { wbxml = await zip.bytes(lower['xl/workbook.xml']); }
    catch (e) { throw xlsxZipError(file.name, e); }
    if (!wbxml || wbxml.length < 20) throw excelFormatError('파일 내용이 .xlsx 형식이 아닙니다 — 통합 문서 정의(xl/workbook.xml)가 비어 있거나 손상되었습니다.');
    var head = decodeXmlEntities(UTF8_DEC.decode(wbxml.subarray(0, Math.min(wbxml.length, 8192))));
    if (!/<(?:[A-Za-z0-9_]+:)?workbook\b/i.test(head) || !/<(?:[A-Za-z0-9_]+:)?sheets\b/i.test(head)) {
      throw excelFormatError('파일 내용이 .xlsx 형식이 아닙니다 — xl/workbook.xml 이 Excel 통합 문서 구조가 아닙니다.');
    }
  }
  /* D13 — BOF 레코드 타입 ↔ 버전 허용 페어.
     BIFF2=opcode 0x0009/vers 0x0002, BIFF3=0x0209/0x0003, BIFF4=0x0409/0x0004,
     BIFF5·7·8=0x0809/0x0500·0x0600. (SheetJS 가 쓰는 78바이트 raw BIFF3/4 는 vers 0x0003/0x0004)
     기존에 허용하던 레거시 버전 표기(0x0000·0x0300·0x0400)는 같은 계열의 BOF 타입에만 남긴다. */
  var BIFF_BOF_VERS = {
    0x0009: [0x0000, 0x0002],
    0x0209: [0x0003, 0x0300],
    0x0409: [0x0004, 0x0400],
    0x0809: [0x0500, 0x0600]
  };
  /* raw BIFF 워크북 스트림인지 — 첫 BOF 레코드의 타입·버전 페어와 바로 뒤 레코드 헤더의 구조까지 확인한다. */
  function rawBiffCheck(u8) {
    try {
      if (!u8 || u8.length < 12) return { ok: false };
      var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
      var t0 = dv.getUint16(0, true);
      if (!Object.prototype.hasOwnProperty.call(BIFF_BOF_VERS, t0)) return { ok: false };
      var len0 = dv.getUint16(2, true);
      if (len0 < 4 || len0 > 64 || 4 + len0 + 4 > u8.length) return { ok: false };
      var vers = dv.getUint16(4, true);
      if (BIFF_BOF_VERS[t0].indexOf(vers) < 0) return { ok: false };
      var dt = dv.getUint16(6, true);
      if (dt < 1 || dt > 0x0010) return { ok: false };
      var p = 4 + len0;
      var t1 = dv.getUint16(p, true);
      var len1 = dv.getUint16(p + 2, true);
      if (t1 === 0 || t1 > 0x0FFF || len1 > 8224) return { ok: false };
      if (p + 4 + len1 > u8.length) return { ok: false };
      var kind = t0 === 0x0809 ? (vers === 0x0600 ? 'biff8' : 'biff5') : (t0 === 0x0409 ? 'biff4' : (t0 === 0x0209 ? 'biff3' : 'biff2'));
      return { ok: true, kind: kind };
    } catch (e) { return { ok: false }; }
  }
  var CFB_SIG_BYTES = [0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1];
  function hasCfbSig(u8) { for (var i = 0; i < 8; i++) if (u8[i] !== CFB_SIG_BYTES[i]) return false; return true; }
  async function validateXls(file, sig) {
    var u8 = new Uint8Array(await file.arrayBuffer());
    if (!u8.length) throw typeMismatch(file.name, 'xls');
    if (sig === 'ole') {
      var streams = null;
      try { streams = cfbStreams(u8); } catch (e) { streams = null; }
      if (!streams) throw excelFormatError('파일 내용이 .xls 형식이 아닙니다 — OLE 복합문서 구조를 읽지 못했습니다(손상되었거나 확장자만 바꾼 파일). Excel에서 .xlsx로 저장해 올려 주세요.');
      var hasBook = false;
      streams.forEach(function (v, k) { if (/^(workbook|book)$/i.test(String(k))) hasBook = true; });
      if (!hasBook) throw excelFormatError('파일 내용이 .xls 형식이 아닙니다 — OLE 안에 Excel 워크북 스트림(Workbook/Book)이 없습니다(Word 등 다른 문서일 수 있습니다). Excel에서 .xlsx로 저장해 올려 주세요.');
      return;
    }
    var bf = rawBiffCheck(u8);
    if (bf.ok) return;
    if (sig === 'text' || sig === 'html' || sig === 'text-utf16' || sig === 'rtf') {
      throw excelFormatError('파일 내용이 .xls 형식이 아닙니다 — CSV·HTML·텍스트를 .xls 확장자로 바꾼 파일은 지원하지 않습니다. Excel에서 「다른 이름으로 저장 → Excel 통합 문서(*.xlsx)」로 저장해 올려 주세요.');
    }
    if (sig === 'empty') throw typeMismatch(file.name, 'xls');
    throw typeMismatch(file.name, 'xls');
  }

  async function sheetText(file) {
    var lib = await loadSheetJs();
    var buf = await file.arrayBuffer();
    var wb = lib.read(new Uint8Array(buf), { type: 'array' });
    var names = wb.SheetNames || [];
    var parts = [];
    names.forEach(function (name) {
      var ws = wb.Sheets[name];
      if (!ws) return;
      var csv = lib.utils.sheet_to_csv(ws, { FS: '\t', blankrows: false });
      if (!csv || !csv.trim()) return;
      parts.push((names.length > 1 ? '[' + name + ']\n' : '') + csv);
    });
    if (!parts.length) throw new Error('시트에서 내용을 찾지 못했습니다. 빈 문서이거나 암호가 걸려 있을 수 있습니다.');
    return { text: parts.join('\n\f\n'), sheets: names.length };
  }

  /* ------------------------------- DOC (Word 97-2003 · RTF · HTML) */
  var CFB_SIG = [0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1];

  function isCfb(u8) {
    for (var i = 0; i < 8; i++) { if (u8[i] !== CFB_SIG[i]) return false; }
    return true;
  }

  function cfbStreams(u8) {
    if (!isCfb(u8)) throw new Error('Word 97-2003(OLE) 형식이 아닙니다.');
    var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    var sec = 1 << dv.getUint16(0x1E, true);
    var mini = 1 << dv.getUint16(0x20, true);
    var dirStart = dv.getUint32(0x30, true);
    var miniCutoff = dv.getUint32(0x38, true);
    var miniFatStart = dv.getUint32(0x3C, true);
    var numMiniFat = dv.getUint32(0x40, true);
    var difatStart = dv.getUint32(0x44, true);
    var numDifat = dv.getUint32(0x48, true);
    var END = 0xFFFFFFFA;

    function sector(i) { return u8.subarray((i + 1) * sec, (i + 1) * sec + sec); }
    function dvOf(a) { return new DataView(a.buffer, a.byteOffset, a.byteLength); }

    var fatSectors = [];
    for (var i = 0; i < 109; i++) {
      var v = dv.getUint32(0x4C + i * 4, true);
      if (v >= END) break;
      fatSectors.push(v);
    }
    var cur = difatStart, guard = 0;
    while (numDifat && cur < END && guard++ < 4096) {
      var sdv = dvOf(sector(cur));
      var n = (sec / 4) - 1;
      for (var j = 0; j < n; j++) {
        var dv2 = sdv.getUint32(j * 4, true);
        if (dv2 >= END) break;
        fatSectors.push(dv2);
      }
      cur = sdv.getUint32(n * 4, true);
    }
    var fat = [];
    fatSectors.forEach(function (fs) {
      var sdv2 = dvOf(sector(fs));
      for (var k = 0; k < sec / 4; k++) fat.push(sdv2.getUint32(k * 4, true));
    });

    function chain(start) {
      var out = [];
      var c = start, g = 0;
      while (c < END && g++ < 1000000) {
        out.push(c);
        if (c >= fat.length) break;
        c = fat[c];
      }
      return out;
    }
    function readStream(start, size) {
      var parts = chain(start).map(sector);
      var total = new Uint8Array(parts.reduce(function (nn, p) { return nn + p.length; }, 0));
      var o = 0;
      parts.forEach(function (p) { total.set(p, o); o += p.length; });
      return total.subarray(0, Math.min(size, total.length));
    }

    var dirData = readStream(dirStart, 1 << 24);
    var entries = [];
    for (var off = 0; off + 128 <= dirData.length; off += 128) {
      var e = dirData.subarray(off, off + 128);
      var edv = dvOf(e);
      var nlen = edv.getUint16(64, true);
      var name = nlen > 2 ? UTF16LE_DEC.decode(e.subarray(0, Math.min(nlen - 2, 62))) : '';
      entries.push({
        name: name,
        type: e[66],
        start: edv.getUint32(116, true),
        size: edv.getUint32(120, true)
      });
    }
    var root = entries.filter(function (x) { return x.type === 5; })[0];
    var ministream = root ? readStream(root.start, root.size) : new Uint8Array(0);
    var minifat = [];
    if (numMiniFat) {
      var mf = readStream(miniFatStart, numMiniFat * sec);
      var mdv = dvOf(mf);
      for (var mi = 0; mi + 4 <= mf.length; mi += 4) minifat.push(mdv.getUint32(mi, true));
    }
    function readMini(start, size) {
      var parts = [];
      var c = start, g = 0;
      while (c < END && g++ < 1000000) {
        parts.push(ministream.subarray(c * mini, c * mini + mini));
        if (c >= minifat.length) break;
        c = minifat[c];
      }
      var total = new Uint8Array(parts.reduce(function (nn, p) { return nn + p.length; }, 0));
      var o = 0;
      parts.forEach(function (p) { total.set(p, o); o += p.length; });
      return total.subarray(0, Math.min(size, total.length));
    }

    var streams = new Map();
    entries.forEach(function (ent) {
      if (ent.type !== 2) return;
      streams.set(ent.name, ent.size < miniCutoff ? readMini(ent.start, ent.size) : readStream(ent.start, ent.size));
    });
    return streams;
  }

  function cleanWordText(raw) {
    var s = '';
    for (var i = 0; i < raw.length; i++) {
      var ch = raw[i];
      var o = ch.charCodeAt(0);
      if (o === 0x0D || o === 0x0B || o === 0x0C) s += '\n';
      else if (o === 0x07) s += '\t';
      else if (o === 0x1E || o === 0x1F || o === 0x1C || o === 0x1D || o === 0x00) s += '';
      else s += ch;
    }
    /* 필드 코드(\x13 지시문 \x14 결과 \x15)에서 결과만 남긴다 */
    var out = '';
    var depth = 0;
    for (var k = 0; k < s.length; k++) {
      var c = s[k];
      if (c === '\u0013') { depth++; continue; }
      if (c === '\u0014') continue;
      if (c === '\u0015') { depth = Math.max(0, depth - 1); continue; }
      if (depth) continue;
      out += c;
    }
    return out.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n');
  }

  function docBinaryText(u8) {
    var streams = cfbStreams(u8);
    var wd = streams.get('WordDocument');
    if (!wd || wd.length < 0x200) throw new Error('WordDocument 스트림이 없습니다. Word 문서가 아니거나 손상된 파일입니다.');
    var dv = new DataView(wd.buffer, wd.byteOffset, wd.byteLength);
    var ident = dv.getUint16(0, true);
    var flags = dv.getUint16(0x0A, true);
    if (ident === 0xA5DC) throw new Error('Word 95 이전 형식입니다. Word에서 「다른 이름으로 저장 → Word 문서(.docx)」로 변환해 올려 주세요.');
    if (ident !== 0xA5EC) throw new Error('Word 97-2003 문서 헤더를 찾지 못했습니다. 확장자만 .doc인 파일일 수 있습니다.');
    if (flags & 0x0100) throw new Error('암호가 설정된 문서입니다. Word에서 암호를 해제하거나 PDF로 저장해 올려 주세요.');

    var fExtChar = !!(flags & 0x1000);
    var whichTbl = (flags & 0x0200) ? '1Table' : '0Table';
    var fcMin = dv.getUint32(0x18, true);
    var ccpText = dv.getInt32(0x4C, true) || 0;
    var table = streams.get(whichTbl);
    var text = '';

    var fcClx = dv.getUint32(0x01A2, true);
    var lcbClx = dv.getUint32(0x01A6, true);
    if (table && lcbClx && fcClx + lcbClx <= table.length) {
      var tdv = new DataView(table.buffer, table.byteOffset, table.byteLength);
      var p = fcClx;
      var end = fcClx + lcbClx;
      var pcdt = null;
      var guard = 0;
      while (p < end && guard++ < 1000) {
        var t = table[p];
        if (t === 0x01) p += 3 + tdv.getInt16(p + 1, true);       /* Prc 건너뛰기 */
        else if (t === 0x02) {                                      /* Pcdt 조각표 */
          var lcb = tdv.getUint32(p + 1, true);
          if (p + 5 + lcb > table.length) break;
          pcdt = table.subarray(p + 5, p + 5 + lcb);
          break;
        } else break;
      }
      if (pcdt && pcdt.length >= 16) {
        var pdv = new DataView(pcdt.buffer, pcdt.byteOffset, pcdt.byteLength);
        var n = Math.floor((pcdt.length - 4) / 12);
        var base = 4 * (n + 1);
        for (var i = 0; i < n; i++) {
          var cch = pdv.getUint32((i + 1) * 4, true) - pdv.getUint32(i * 4, true);
          if (cch <= 0 || cch > 0x4000000) continue;
          var fcRaw = pdv.getUint32(base + i * 8 + 2, true);
          var compressed = !!(fcRaw & 0x40000000);
          var off = compressed ? (fcRaw & 0x3FFFFFFF) / 2 : fcRaw;
          if (off + (compressed ? cch : cch * 2) > wd.length) continue;
          var piece;
          if (compressed) piece = CP949_DEC.decode(wd.subarray(off, off + cch));
          else piece = UTF16LE_DEC.decode(wd.subarray(off, off + cch * 2));
          text += piece.length > cch ? piece.slice(0, cch) : piece;
        }
      }
    }
    if (!text && ccpText > 0 && fcMin < wd.length) {
      var bytes = fExtChar ? wd.subarray(fcMin, fcMin + ccpText * 2) : wd.subarray(fcMin, fcMin + ccpText);
      text = fExtChar ? UTF16LE_DEC.decode(bytes) : CP949_DEC.decode(bytes);
      if (text.length > ccpText) text = text.slice(0, ccpText);
    }
    return cleanWordText(text);
  }

  function printableRuns(str) {
    var chunks = [];
    var cur = '';
    for (var i = 0; i < str.length; i++) {
      var ch = str[i];
      var o = ch.codePointAt(0);
      var ok = (o >= 0x20 && o <= 0x7E) || (o >= 0xAC00 && o <= 0xD7A3) || (o >= 0x3131 && o <= 0x318F) ||
        o === 0x00B7 || o === 0x3000 || o === 0x2022 || (o >= 0x2010 && o <= 0x201F) || (o >= 0x2030 && o <= 0x203B) ||
        o === 0x2103 || o === 0x2109 || (o >= 0x2460 && o <= 0x24FF);
      if (ok) cur += ch;
      else {
        if (cur.length >= 4) chunks.push(cur);
        cur = '';
      }
    }
    if (cur.length >= 4) chunks.push(cur);
    return chunks.join('\n');
  }

  function textScore(s) {
    if (!s) return -1;
    var hangul = (s.match(/[\uAC00-\uD7A3]/g) || []).length;
    var latin = (s.match(/[A-Za-z]/g) || []).length;
    return hangul * 3 + latin;
  }

  function docHeuristicText(u8) {
    var even = u8.subarray(0, u8.length - (u8.length % 2));
    var odd = u8.subarray(1, u8.length - ((u8.length - 1) % 2));
    var cands = [printableRuns(UTF16LE_DEC.decode(even)), printableRuns(UTF16LE_DEC.decode(odd)), printableRuns(CP949_DEC.decode(u8))];
    var best = '';
    var score = -1;
    cands.forEach(function (c) {
      var s = textScore(c);
      if (s > score) { score = s; best = c; }
    });
    return best;
  }

  /* .doc 확장자지만 RTF·HTML로 저장된 파일(국내 양식에서 흔함) */
  function rtfText(u8) {
    var src = CP949_DEC.decode(u8);
    var out = '';
    var i = 0;
    var depth = 0;
    var skipDepth = 0;
    while (i < src.length) {
      var ch = src[i];
      if (ch === '{') {
        depth++;
        if (skipDepth === 0 && src.slice(i + 1, i + 3) === '\\*') skipDepth = depth;
        i++;
        continue;
      }
      if (ch === '}') {
        if (skipDepth && depth === skipDepth) skipDepth = 0;
        depth = Math.max(0, depth - 1);
        i++;
        continue;
      }
      if (skipDepth) { i++; continue; }
      if (ch === '\\') {
        var hb = /^\\'([0-9a-fA-F]{2})/.exec(src.slice(i));
        if (hb) {
          var bytes = [];
          var j = i;
          while (j < src.length) {
            var hm = /^\\'([0-9a-fA-F]{2})/.exec(src.slice(j));
            if (!hm) break;
            bytes.push(parseInt(hm[1], 16));
            j += hm[0].length;
          }
          out += CP949_DEC.decode(new Uint8Array(bytes));
          i = j;
          continue;
        }
        var sym = /^\\([{}\\])/.exec(src.slice(i));
        if (sym) { out += sym[1]; i += 2; continue; }
        var m = /^\\([a-zA-Z]{1,32})(-?\d{1,10})? ?/.exec(src.slice(i));
        if (m) {
          var word = m[1];
          if (word === 'par' || word === 'line' || word === 'sect' || word === 'page' || word === 'row') out += '\n';
          else if (word === 'tab' || word === 'cell') out += '\t';
          else if (word === 'u' && m[2]) {
            var code = ((parseInt(m[2], 10) % 65536) + 65536) % 65536;
            out += String.fromCharCode(code);
            i += m[0].length;
            if (src[i] === '?') i++;
            continue;
          }
          i += m[0].length;
          continue;
        }
        i += 1;
        continue;
      }
      if (ch === '\r' || ch === '\n') { i++; continue; }
      out += ch;
      i++;
    }
    return out.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n');
  }

  function decodeTextBytes(buf) {
    var u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    if (u8[0] === 0xEF && u8[1] === 0xBB && u8[2] === 0xBF) return UTF8_DEC.decode(u8.subarray(3));
    if (u8[0] === 0xFF && u8[1] === 0xFE) return UTF16LE_DEC.decode(u8.subarray(2));
    if (u8[0] === 0xFE && u8[1] === 0xFF) {
      try { return new TextDecoder('utf-16be').decode(u8.subarray(2)); } catch (e) { /* noop */ }
    }
    var s = UTF8_DEC.decode(u8);
    var bad = (s.match(/\uFFFD/g) || []).length;
    if (bad > 2) {
      var k = CP949_DEC.decode(u8);
      if ((k.match(/\uFFFD/g) || []).length < bad) return k;
    }
    return s;
  }

  function htmlToText(u8) {
    var src = decodeTextBytes(u8);
    try {
      var doc = new DOMParser().parseFromString(src, 'text/html');
      Array.prototype.forEach.call(doc.querySelectorAll('td,th'), function (c) { c.appendChild(doc.createTextNode('\t')); });
      Array.prototype.forEach.call(doc.querySelectorAll('tr,li,h1,h2,h3,h4,h5,h6,p,div,br'), function (el) {
        el.appendChild(doc.createTextNode('\n'));
      });
      var body = doc.body ? doc.body.textContent : doc.documentElement.textContent;
      return (body || '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n');
    } catch (e) {
      return src.replace(/<[^>]+>/g, ' ');
    }
  }

  function plainLen(s) { return String(s || '').replace(/[\s\u0000]/g, '').length; }

  async function docText(file) {
    var u8 = new Uint8Array(await file.arrayBuffer());
    var head = UTF8_DEC.decode(u8.subarray(0, 1024));
    if (/^\s*\{\\rtf/i.test(head)) return { text: rtfText(u8), format: 'RTF' };
    if (/^\s*<(?:!doctype|html|\?xml|table|p\b)/i.test(head)) return { text: htmlToText(u8), format: 'HTML' };
    if (!isCfb(u8)) {
      throw new Error('.doc(Word 97-2003) 형식이 아닙니다. 확장자만 .doc인 파일이면 Word에서 .docx로 저장해 올려 주세요.');
    }
    var text = '';
    var failure = null;
    try { text = docBinaryText(u8); } catch (e) { failure = e; }
    if (plainLen(text) >= 60) return { text: text };
    var alt = docHeuristicText(u8);
    if (textScore(alt) > textScore(text)) return { text: alt };
    if (text) return { text: text };
    throw failure || new Error('문서에서 내용을 찾지 못했습니다. Word에서 .docx로 저장해 다시 시도하세요.');
  }

  /* ------------------------------------------------------------- 공개 API */
  function tidy(text) {
    return String(text == null ? '' : text)
      .replace(/\r\n?/g, '\n')
      .replace(/\u0000/g, '')
      .replace(/\u0001/g, '\t')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{4,}/g, '\n\n\n')
      .replace(/^\s+|\s+$/g, '');
  }

  /* 파일 앞부분 시그니처로 확장자와 실제 내용이 맞는지 확인한다(F34-02/F34-03).
     위조·손상·암호 파일은 본문 파서에 들어가기 전에 정확한 안내로 막는다. */
  async function readHead(u8n) {
    var file = u8n;
    try {
      if (file && typeof file.slice === 'function') {
        var b = file.slice(0, 64);
        if (b && b.arrayBuffer) return new Uint8Array(await b.arrayBuffer());
      }
      if (file && typeof file.arrayBuffer === 'function') return new Uint8Array(await file.arrayBuffer()).subarray(0, 64);
    } catch (e) { /* ignore */ }
    return new Uint8Array(0);
  }
  function sigOf(u8) {
    if (!u8 || !u8.length) return 'empty';
    function asc(a, b) { var s = ''; for (var i = a; i < b && i < u8.length; i++) s += String.fromCharCode(u8[i]); return s; }
    if (u8[0] === 0xFF && u8[1] === 0xD8 && u8[2] === 0xFF) return 'jpeg';
    if (u8[0] === 0x89 && u8[1] === 0x50 && u8[2] === 0x4E && u8[3] === 0x47) return 'png';
    if (asc(0, 4) === 'GIF8') return 'gif';
    if (asc(0, 2) === 'BM') return 'bmp';
    if (asc(0, 4) === 'RIFF' && asc(8, 12) === 'WEBP') return 'webp';
    if (asc(4, 8) === 'ftyp') return 'heic';
    if (u8[0] === 0x1A && u8[1] === 0x45 && u8[2] === 0xDF && u8[3] === 0xA3) return 'webm';
    if (asc(0, 5) === '%PDF-') return 'pdf';
    if (u8[0] === 0x50 && u8[1] === 0x4B) return 'zip';
    if (u8[0] === 0xD0 && u8[1] === 0xCF && u8[2] === 0x11 && u8[3] === 0xE0) return 'ole';
    if (asc(0, 5) === '{\\rtf') return 'rtf';
    var head = asc(0, Math.min(u8.length, 64));
    if (/^\s*<(?:!doctype|html|\?xml|table|p\b)/i.test(head)) return 'html';
    /* UTF-16 BOM 텍스트는 코드 단위마다 0 바이트가 섞여 있어 binary 로 보이기 쉽다 —
       여기서는 BOM 이 있으면 text-utf16 후보로 넘기고, 정확한 검증은 extract 의 utf16TextCheck 가 한다. */
    if (u8[0] === 0xFF && u8[1] === 0xFE && u8.length >= 2) return 'text-utf16';
    if (u8[0] === 0xFE && u8[1] === 0xFF && u8.length >= 2) return 'text-utf16';
    for (var z = 0; z < Math.min(u8.length, 64); z++) if (u8[z] === 0) return 'binary';
    return 'text';
  }
  /* UTF-16 BOM 파일 전체를 엄격히 검증한다(EncodingError·NUL·제어문자 과다 거부) —
     유효한 UTF-16LE BOM TXT · UTF-16BE BOM CSV 만 통과한다. 손상/잘린 파일은 계속 거부. */
  async function utf16TextCheck(file) {
    var buf = new Uint8Array(await file.arrayBuffer());
    if (buf.length < 4) return { ok: false };
    var le = buf[0] === 0xFF && buf[1] === 0xFE;
    var be = buf[0] === 0xFE && buf[1] === 0xFF;
    if ((!le && !be) || ((buf.length - 2) % 2) !== 0) return { ok: false };
    var dec;
    try { dec = new TextDecoder(le ? 'utf-16le' : 'utf-16be', { fatal: true }).decode(buf.subarray(2)); }
    catch (e) { return { ok: false }; }
    if (dec.indexOf('\u0000') >= 0) return { ok: false };
    var ctrl = (dec.match(/[\u0001-\u0008\u000E-\u001F]/g) || []).length;
    if (ctrl > Math.max(2, dec.length * 0.02)) return { ok: false };
    if (!dec.replace(/\s/g, '').length) return { ok: false };
    return { ok: true, text: dec };
  }
  function typeMismatch(name, ext) {
    var e = new Error(String(name || '파일') + ' — 확장자(.=' + ext + ')와 실제 파일 내용이 다릅니다(손상되었거나 확장자만 바뀐 파일). 원본에서 다시 저장해 올려 주세요.');
    /* 메시지에 이중 표기를 피하기 위해 호출부가 파일명을 붙이므로 짧은 문구로 */
    e.message = '파일 내용이 .' + ext + ' 형식이 아닙니다(손상되었거나 확장자만 바뀐 파일). 원본에서 다시 저장해 올려 주세요.';
    e.code = 'type_mismatch';
    return e;
  }

  async function extract(file) {
    if (!file) throw new Error('파일이 없습니다.');
    var ext = extOf(file.name);
    if (ext === 'hwp') {
      var e = new Error(HWP_GUIDE);
      e.code = 'hwp';
      throw e;
    }
    if (!EXT_RE.test(String(file.name || ''))) {
      throw new Error('지원하지 않는 형식입니다(' + (ext ? '.' + ext : '확장자 없음') + '). ' + LABEL + ' 파일을 올려 주세요.');
    }
    var sig = sigOf(await readHead(file));
    if (ext === 'pdf' && sig !== 'pdf') throw typeMismatch(file.name, 'pdf');
    if (ext === 'docx' || ext === 'hwpx' || ext === 'xlsx') {
      if (sig === 'ole') { var ee = new Error('암호가 걸린 Office 문서(또는 구형 .xls/.doc)로 보입니다 — 암호를 해제하거나 PDF로 저장해 올려 주세요.'); ee.code = 'encrypted'; throw ee; }
      if (sig !== 'zip') throw typeMismatch(file.name, ext);
    }
    if (ext === 'xls' && sig === 'zip') throw typeMismatch(file.name, 'xls');
    /* D13 — Excel 은 SheetJS 에 넘기기 전에 실제 패키지/워크북 구조를 먼저 검증한다.
       (가짜 PK 텍스트→.xlsx 텍스트 fallback, PDF·CSV·TSV→.xls 묵시 통과를 막는다.) */
    if (ext === 'xlsx') await validateXlsxPackage(file);
    if (ext === 'xls') await validateXls(file, sig);
    if (ext === 'txt' || ext === 'csv') {
      if (sig === 'text-utf16') {
        /* BOM 이 있어도 파일 전체가 유효한 UTF-16 텍스트인지 정확히 확인한 뒤에만 허용 */
        var u16 = await utf16TextCheck(file);
        if (!u16.ok) throw typeMismatch(file.name, ext);
      } else if (!/^(text|empty)$/.test(sig)) {
        throw typeMismatch(file.name, ext);
      }
    }
    var res;
    if (ext === 'pdf') res = await pdfText(file).catch(function (err) {
      if (err && /password|PasswordException/i.test(String(err.name || '') + ' ' + String(err.message || ''))) {
        var pe = new Error('암호가 걸린 PDF입니다 — 암호를 해제하거나 텍스트를 복사해 붙여넣어 주세요.');
        pe.code = 'encrypted'; throw pe;
      }
      var ne = new Error('PDF를 읽지 못했습니다(손상되었을 수 있습니다): ' + ((err && err.message) || err));
      ne.code = 'parse_failed'; throw ne;
    });
    else if (ext === 'docx') res = await docxText(file);
    else if (ext === 'doc') res = await docText(file);
    else if (ext === 'hwpx') res = await hwpxText(file);
    else if (ext === 'xlsx' || ext === 'xls') res = await sheetText(file);
    else res = { text: decodeTextBytes(await file.arrayBuffer()) };

    var text = tidy(res.text);
    var images = [];
    var scanned = false;
    var imageCandidatePages = [], missingImagePages = [];
    if (ext === 'pdf') {
      /* Averages hide image-only pages in otherwise textual documents. Inspect each page. */
      var pageChars = res.pageChars || [];
      pageChars.forEach(function (n, i) { if (n < SCAN_MIN_CHARS_PER_PAGE) imageCandidatePages.push(i + 1); });
      if (imageCandidatePages.length) {
        try {
          var rendered = await pdfPageImages(file, MAX_SCAN_PAGES, imageCandidatePages);
          images = rendered.images || [];
          scanned = images.length > 0;
        } catch (e) { /* Missing pages remain explicit. */ }
        var renderedPages = new Set(images.map(function (im) { return im.page; }));
        missingImagePages = imageCandidatePages.filter(function (p) { return !renderedPages.has(p); });
      }
    }

    if (!plainLen(text) && !images.length) {
      throw new Error('문서에서 글자를 찾지 못했습니다. 스캔 이미지 PDF이거나 빈 문서일 수 있습니다 — JSA 문서를 사진으로 찍어 올리거나 원문을 복사해 아래 칸에 붙여 넣어 주세요.');
    }
    return {
      name: String(file.name || ''),
      ext: ext,
      text: text,
      chars: text.length,
      pages: res.pages || 0,
      sheets: res.sheets || 0,
      truncated: !!res.truncated,
      format: res.format || '',
      scanned: scanned,          /* 스캔 이미지 PDF 로 판단해 페이지 이미지를 함께 돌려줌 */
      images: images,            /* [{name, mimeType, b64, w, h, page}] */
      imageCount: images.length, /* 실제로 그린 페이지 수 */
      imageCandidatePages: imageCandidatePages,
      missingImagePages: missingImagePages
    };
  }

  window.HSEDocExtract = {
    extract: extract,
    pdfPageImages: pdfPageImages,
    ACCEPT: ACCEPT,
    EXT_RE: EXT_RE,
    IMAGE_EXT_RE: IMAGE_EXT_RE,
    IMAGE_ACCEPT: IMAGE_ACCEPT,
    LABEL: LABEL,
    HWP_GUIDE: HWP_GUIDE,
    MAX_SCAN_PAGES: MAX_SCAN_PAGES,
    extOf: extOf,
    supports: function (name) { return EXT_RE.test(String(name || '')); },
    needsConversion: function (name) { return extOf(name) === 'hwp'; },
    isImage: function (name) { return IMAGE_EXT_RE.test(String(name || '')); }
  };
})();
