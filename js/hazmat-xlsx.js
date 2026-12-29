/* ============================================================
   HSE-Hub — 위험물 계산기용 초경량 XLSX · CSV 읽기/쓰기 (무료·무의존성)
   ------------------------------------------------------------
   · .xlsx 읽기  : ZIP(중앙디렉터리) → deflate 해제(브라우저 DecompressionStream / Node zlib)
                   → sharedStrings · sheet XML 파싱 (inlineStr·s·str·b·숫자·수식 결과)
   · .xlsx 쓰기  : OOXML 최소 구성 + ZIP(무압축 store) — Excel·한셀·구글시트·openpyxl 호환
   · .csv  읽기  : UTF-8(BOM) · UTF-16 · EUC-KR(CP949) 자동 판별, 구분자(, ; TAB) 자동 감지
   · .csv  쓰기  : RFC 4180 따옴표 처리, UTF-8 BOM은 호출부에서 추가
   라이브러리(SheetJS 등)나 외부 CDN 없이 오프라인에서도 동작한다.
   (구형 .xls 바이너리만은 브라우저에서 읽지 않으며 SheetJS CDN을 선택적으로 시도한다 — UI 담당)
   ============================================================ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.HazmatXlsx = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var te = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;
  function utf8(s) {
    if (te) return te.encode(String(s));
    var out = [];
    var str = unescape(encodeURIComponent(String(s)));
    for (var i = 0; i < str.length; i++) out.push(str.charCodeAt(i));
    return new Uint8Array(out);
  }
  function decodeUtf8(u8) {
    return new TextDecoder('utf-8').decode(u8);
  }

  /* ---------------- CRC32 ---------------- */
  var CRC_TABLE = (function () {
    var t = new Uint32Array(256);
    for (var n = 0; n < 256; n++) {
      var c = n;
      for (var k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      t[n] = c >>> 0;
    }
    return t;
  })();
  function crc32(u8) {
    var c = 0xFFFFFFFF;
    for (var i = 0; i < u8.length; i++) c = CRC_TABLE[(c ^ u8[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  /* ---------------- ZIP 쓰기 (store) ---------------- */
  function u16(n) { return [n & 255, (n >>> 8) & 255]; }
  function u32(n) { return [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255]; }
  function dosDateTime(d) {
    var t = (d.getHours() << 11) | (d.getMinutes() << 5) | (Math.floor(d.getSeconds() / 2));
    var dt = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    return { t: t, d: dt };
  }
  function zipStore(files) {
    var chunks = [];
    var central = [];
    var offset = 0;
    var now = dosDateTime(new Date());
    files.forEach(function (f) {
      var nameBytes = utf8(f.name);
      var data = f.data instanceof Uint8Array ? f.data : utf8(f.data);
      var crc = crc32(data);
      var local = [].concat(
        u32(0x04034b50), u16(20), u16(0x0800), u16(0), u16(now.t), u16(now.d),
        u32(crc), u32(data.length), u32(data.length), u16(nameBytes.length), u16(0)
      );
      var lh = new Uint8Array(local.length + nameBytes.length);
      lh.set(local, 0); lh.set(nameBytes, local.length);
      chunks.push(lh, data);
      var cd = [].concat(
        u32(0x02014b50), u16(20), u16(20), u16(0x0800), u16(0), u16(now.t), u16(now.d),
        u32(crc), u32(data.length), u32(data.length), u16(nameBytes.length), u16(0), u16(0),
        u16(0), u16(0), u32(0), u32(offset)
      );
      var cdb = new Uint8Array(cd.length + nameBytes.length);
      cdb.set(cd, 0); cdb.set(nameBytes, cd.length);
      central.push(cdb);
      offset += lh.length + data.length;
    });
    var cdSize = central.reduce(function (a, b) { return a + b.length; }, 0);
    var eocd = new Uint8Array(22);
    var eocdFields = [].concat(u32(0x06054b50), u16(0), u16(0), u16(files.length), u16(files.length), u32(cdSize), u32(offset), u16(0));
    eocd.set(eocdFields, 0);
    var total = offset + cdSize + 22;
    var out = new Uint8Array(total);
    var p = 0;
    chunks.forEach(function (c) { out.set(c, p); p += c.length; });
    central.forEach(function (c) { out.set(c, p); p += c.length; });
    out.set(eocd, p);
    return out;
  }

  /* ---------------- ZIP 읽기 ---------------- */
  function findEOCD(u8) {
    for (var i = u8.length - 22; i >= Math.max(0, u8.length - 22 - 65535); i--) {
      if (u8[i] === 0x50 && u8[i + 1] === 0x4B && u8[i + 2] === 0x05 && u8[i + 3] === 0x06) return i;
    }
    return -1;
  }
  function rd16(u8, i) { return u8[i] | (u8[i + 1] << 8); }
  function rd32(u8, i) { return (u8[i] | (u8[i + 1] << 8) | (u8[i + 2] << 16) | (u8[i + 3] << 24)) >>> 0; }
  function inflateRaw(u8) {
    if (typeof DecompressionStream === 'function') {
      var ds = new DecompressionStream('deflate-raw');
      var stream = new Blob([u8]).stream().pipeThrough(ds);
      return new Response(stream).arrayBuffer().then(function (ab) { return new Uint8Array(ab); });
    }
    if (typeof require === 'function') {
      try {
        var zlib = require('zlib');
        return Promise.resolve(new Uint8Array(zlib.inflateRawSync(Buffer.from(u8))));
      } catch (e) { return Promise.reject(new Error('압축 해제 모듈을 불러오지 못했습니다.')); }
    }
    return Promise.reject(new Error('이 브라우저에서는 압축된 .xlsx를 해제할 수 없습니다. 최신 브라우저를 사용하거나 CSV로 올려 주세요.'));
  }
  function unzip(u8) {
    var e = findEOCD(u8);
    if (e < 0) return Promise.reject(new Error('xlsx(ZIP) 파일 형식이 아닙니다.'));
    var count = rd16(u8, e + 10);
    var cdOff = rd32(u8, e + 16);
    var entries = [];
    var p = cdOff;
    for (var i = 0; i < count; i++) {
      if (rd32(u8, p) !== 0x02014b50) break;
      var method = rd16(u8, p + 10);
      var csize = rd32(u8, p + 20);
      var nlen = rd16(u8, p + 28);
      var elen = rd16(u8, p + 30);
      var clen = rd16(u8, p + 32);
      var loff = rd32(u8, p + 42);
      var name = decodeUtf8(u8.subarray(p + 46, p + 46 + nlen));
      var lfn = rd16(u8, loff + 26);
      var lef = rd16(u8, loff + 28);
      var ds = loff + 30 + lfn + lef;
      entries.push({ name: name, method: method, data: u8.subarray(ds, ds + csize) });
      p += 46 + nlen + elen + clen;
    }
    var map = {};
    var jobs = entries.map(function (en) {
      if (!/\.(xml|rels)$/i.test(en.name)) return Promise.resolve();
      var pr = en.method === 0 ? Promise.resolve(en.data)
        : en.method === 8 ? inflateRaw(en.data)
          : Promise.reject(new Error('지원하지 않는 ZIP 압축 방식입니다: ' + en.method));
      return pr.then(function (bytes) { map[en.name] = decodeUtf8(bytes); });
    });
    return Promise.all(jobs).then(function () { return map; });
  }

  /* ---------------- XML 파싱 도우미 ---------------- */
  function decodeXml(s) {
    return String(s == null ? '' : s)
      .replace(/&#x([0-9a-fA-F]+);/g, function (_, h) { return String.fromCodePoint(parseInt(h, 16)); })
      .replace(/&#(\d+);/g, function (_, d) { return String.fromCodePoint(parseInt(d, 10)); })
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
      .replace(/&amp;/g, '&');
  }
  function escXml(s) {
    return String(s == null ? '' : s)
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function attr(tag, name) {
    var m = new RegExp('\\b' + name + '="([^"]*)"').exec(tag);
    return m ? decodeXml(m[1]) : null;
  }
  function colIndex(ref) {
    var letters = String(ref || '').replace(/[^A-Za-z]/g, '').toUpperCase();
    var n = 0;
    for (var i = 0; i < letters.length; i++) n = n * 26 + (letters.charCodeAt(i) - 64);
    return Math.max(0, n - 1);
  }
  function colLetter(i) {
    var s = '';
    i = i + 1;
    while (i > 0) { var m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); }
    return s;
  }
  function parseSharedStrings(xml) {
    var out = [];
    if (!xml) return out;
    var sis = xml.match(/<si\b[^>]*>[\s\S]*?<\/si>|<si\b[^>]*\/>/g) || [];
    sis.forEach(function (si) {
      var body = si.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '');
      var ts = body.match(/<t\b[^>]*>[\s\S]*?<\/t>|<t\b[^>]*\/>/g) || [];
      out.push(ts.map(function (t) {
        var inner = t.replace(/^<t\b[^>]*>/, '').replace(/<\/t>$/, '');
        return decodeXml(t.indexOf('/>') > -1 && !inner ? '' : inner);
      }).join(''));
    });
    return out;
  }
  function parseSheetXml(xml, shared) {
    var rows = [];
    if (!xml) return rows;
    var rowRe = /<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g;
    var m;
    var lastRow = -1;
    while ((m = rowRe.exec(xml))) {
      var rattrs = m[1] || '';
      var rnum = parseInt(attr(rattrs, 'r') || '', 10);
      var rowIdx = isFinite(rnum) && rnum > 0 ? rnum - 1 : lastRow + 1;
      lastRow = rowIdx;
      var body = m[2] || '';
      var cells = [];
      var cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
      var cm;
      var nextCol = 0;
      while ((cm = cellRe.exec(body))) {
        var cattrs = cm[1] || '';
        var ref = attr(cattrs, 'r');
        var ci = ref ? colIndex(ref) : nextCol;
        nextCol = ci + 1;
        var type = attr(cattrs, 't') || 'n';
        var inner = cm[2] || '';
        var val = null;
        if (type === 'inlineStr') {
          var isM = /<is\b[^>]*>([\s\S]*?)<\/is>/.exec(inner);
          var tsM = (isM ? isM[1] : inner).match(/<t\b[^>]*>([\s\S]*?)<\/t>/g) || [];
          val = tsM.map(function (t) { return decodeXml(t.replace(/^<t\b[^>]*>/, '').replace(/<\/t>$/, '')); }).join('');
        } else {
          var vM = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(inner);
          var raw = vM ? decodeXml(vM[1]) : '';
          if (type === 's') {
            var idx = parseInt(raw, 10);
            val = shared[idx] != null ? shared[idx] : '';
          } else if (type === 'str' || type === 'e') {
            val = raw;
          } else if (type === 'b') {
            val = raw === '1' ? 'TRUE' : 'FALSE';
          } else {
            if (raw === '') val = null;
            else {
              var num = Number(raw);
              val = isFinite(num) ? num : raw;
            }
          }
        }
        if (val !== null && val !== '') cells[ci] = val;
      }
      for (var k = 0; k < cells.length; k++) if (cells[k] === undefined) cells[k] = '';
      rows[rowIdx] = cells;
    }
    for (var r = 0; r < rows.length; r++) if (!rows[r]) rows[r] = [];
    return rows;
  }
  function parseWorkbookSheets(map) {
    var names = [];
    var rels = {};
    var wb = map['xl/workbook.xml'] || '';
    var relXml = map['xl/_rels/workbook.xml.rels'] || '';
    var rm;
    var relRe = /<Relationship\b[^>]*\/?>/g;
    while ((rm = relRe.exec(relXml))) {
      var id = attr(rm[0], 'Id');
      var target = attr(rm[0], 'Target') || '';
      if (id) rels[id] = target.replace(/^\//, '');
    }
    var sm;
    var sheetRe = /<sheet\b[^>]*\/?>/g;
    while ((sm = sheetRe.exec(wb))) {
      var nm = attr(sm[0], 'name') || ('Sheet' + (names.length + 1));
      var rid = (attr(sm[0], 'r:id') || attr(sm[0], 'id') || '');
      var target = rels[rid];
      if (!target) target = 'worksheets/sheet' + (names.length + 1) + '.xml';
      var path = target.indexOf('xl/') === 0 ? target : ('xl/' + target.replace(/^\.\//, ''));
      names.push({ name: nm, path: path });
    }
    if (!names.length) {
      Object.keys(map).filter(function (k) { return /^xl\/worksheets\/sheet\d+\.xml$/.test(k); }).sort().forEach(function (k, i) {
        names.push({ name: 'Sheet' + (i + 1), path: k });
      });
    }
    return names;
  }

  /* xlsx(Uint8Array|ArrayBuffer|Buffer) → Promise<{sheets:[{name, rows}]}> */
  function readXlsx(input) {
    var u8 = input instanceof Uint8Array ? input : new Uint8Array(input);
    if (u8.length >= 2 && u8[0] === 0x50 && u8[1] === 0x4B) {
      return unzip(u8).then(function (map) {
        var shared = parseSharedStrings(map['xl/sharedStrings.xml'] || '');
        var sheets = parseWorkbookSheets(map).map(function (s) {
          var xml = map[s.path] || '';
          if (!xml) {
            /* permalink fallback: 대소문자/경로 형식 차이 방어 */
            var key = Object.keys(map).find(function (k) { return k.toLowerCase() === s.path.toLowerCase(); });
            xml = key ? map[key] : '';
          }
          return { name: s.name, rows: parseSheetXml(xml, shared) };
        });
        return { sheets: sheets };
      });
    }
    /* SpreadsheetML 2003 (XML) 간이 지원 */
    var txt = decodeUtf8(u8);
    if (/<Workbook\b[^>]*urn:schemas-microsoft-com:office:spreadsheet/.test(txt)) {
      var shts = [];
      var sre = /<Worksheet\b[^>]*ss:Name="([^"]*)"[^>]*>([\s\S]*?)<\/Worksheet>/g;
      var sm2;
      while ((sm2 = sre.exec(txt))) {
        var rows = [];
        var rre = /<Row\b[^>]*>([\s\S]*?)<\/Row>/g;
        var rm2;
        while ((rm2 = rre.exec(sm2[2]))) {
          var cells = [];
          var cre = /<Cell\b[^>]*>([\s\S]*?)<\/Cell>/g;
          var cm2;
          while ((cm2 = cre.exec(rm2[1]))) {
            var dm = /<Data\b[^>]*>([\s\S]*?)<\/Data>/.exec(cm2[1]);
            cells.push(dm ? decodeXml(dm[1]) : '');
          }
          rows.push(cells);
        }
        shts.push({ name: decodeXml(sm2[1]), rows: rows });
      }
      return Promise.resolve({ sheets: shts });
    }
    return Promise.reject(new Error('이 파일은 .xlsx 형식이 아닙니다. 구형 .xls는 Excel에서 .xlsx로 저장한 뒤 올려 주세요.'));
  }

  /* ---------------- XLSX 쓰기 ---------------- */
  function sheetXml(rows, opts) {
    opts = opts || {};
    var widths = opts.colWidths || [];
    var header = opts.header !== false;
    var maxCols = 0;
    rows.forEach(function (r) { if (r && r.length > maxCols) maxCols = r.length; });
    var out = [];
    out.push('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>');
    out.push('<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">');
    out.push('<sheetViews><sheetView workbookViewId="0">');
    if (header) out.push('<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>');
    out.push('</sheetView></sheetViews>');
    if (widths.length) {
      out.push('<cols>');
      widths.forEach(function (w, i) {
        if (w == null) return;
        out.push('<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + Number(w) + '" customWidth="1"/>');
      });
      out.push('</cols>');
    }
    out.push('<sheetData>');
    rows.forEach(function (r, ri) {
      r = r || [];
      var rn = ri + 1;
      out.push('<row r="' + rn + '">');
      for (var ci = 0; ci < r.length; ci++) {
        var v = r[ci];
        var ref = colLetter(ci) + rn;
        if (v === null || v === undefined || v === '') {
          if (header && ri === 0) out.push('<c r="' + ref + '" s="1"/>');
          continue;
        }
        if (typeof v === 'number' && isFinite(v)) {
          out.push('<c r="' + ref + '"' + (header && ri === 0 ? ' s="1"' : '') + '><v>' + v + '</v></c>');
        } else if (typeof v === 'boolean') {
          out.push('<c r="' + ref + '" t="b"' + (header && ri === 0 ? ' s="1"' : '') + '><v>' + (v ? 1 : 0) + '</v></c>');
        } else {
          var s = String(v);
          out.push('<c r="' + ref + '" t="inlineStr" xml:space="preserve"' + (header && ri === 0 ? ' s="1"' : '') + '><is><t xml:space="preserve">' + escXml(s) + '</t></is></c>');
        }
      }
      out.push('</row>');
    });
    out.push('</sheetData></worksheet>');
    return out.join('');
  }
  function safeSheetName(name, used) {
    var n = String(name || 'Sheet').replace(/[\[\]:*?\/\\]/g, ' ').trim().slice(0, 31) || 'Sheet';
    var base = n; var i = 2;
    while (used[n]) { n = (base.slice(0, 28) + ' ' + i); i++; }
    used[n] = true;
    return n;
  }
  function buildXlsx(sheets) {
    /* sheet 이름은 한 번만 정해 XML·파일에 같은 이름을 쓴다 */
    var used = {};
    var nameList = sheets.map(function (s) { return safeSheetName(s.name, used); });
    var sheetFiles = sheets.map(function (s, i) {
      return {
        name: 'xl/worksheets/sheet' + (i + 1) + '.xml',
        data: sheetXml(s.rows || [], { header: s.header, colWidths: s.colWidths })
      };
    });
    var wbSheets = sheets.map(function (s, i) {
      return '<sheet name="' + escXml(nameList[i]) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>';
    });
    var wb = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
      '<sheets>' + wbSheets.join('') + '</sheets></workbook>';
    var wbRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      sheets.map(function (s, i) {
        return '<Relationship Id="rId' + (i + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>';
      }).join('') +
      '<Relationship Id="rId' + (sheets.length + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
      '</Relationships>';
    var rootRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
      '</Relationships>';
    var types = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
      sheets.map(function (s, i) {
        return '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>';
      }).join('') +
      '</Types>';
    var styles = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<fonts count="2"><font><sz val="10"/><name val="맑은 고딕"/></font><font><b/><sz val="10"/><name val="맑은 고딕"/></font></fonts>' +
      '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
      '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      '<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>' +
      '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
      '</styleSheet>';
    var files = [
      { name: '[Content_Types].xml', data: types },
      { name: '_rels/.rels', data: rootRels },
      { name: 'xl/workbook.xml', data: wb },
      { name: 'xl/_rels/workbook.xml.rels', data: wbRels },
      { name: 'xl/styles.xml', data: styles }
    ].concat(sheetFiles);
    return zipStore(files);
  }

  /* ---------------- CSV ---------------- */
  function decodeCsvBuffer(input) {
    var u8 = input instanceof Uint8Array ? input : new Uint8Array(input);
    if (u8.length >= 3 && u8[0] === 0xEF && u8[1] === 0xBB && u8[2] === 0xBF) return decodeUtf8(u8.subarray(3));
    if (u8.length >= 2 && u8[0] === 0xFF && u8[1] === 0xFE) return new TextDecoder('utf-16le').decode(u8.subarray(2));
    if (u8.length >= 2 && u8[0] === 0xFE && u8[1] === 0xFF) return new TextDecoder('utf-16be').decode(u8.subarray(2));
    try { return new TextDecoder('utf-8', { fatal: true }).decode(u8); } catch (e) { /* EUC-KR 등 */ }
    try { return new TextDecoder('euc-kr').decode(u8); } catch (e2) { /* fall through */ }
    return decodeUtf8(u8);
  }
  function sniffDelimiter(text) {
    var line = '';
    var q = false;
    for (var i = 0; i < text.length; i++) {
      var ch = text[i];
      if (ch === '"') q = !q;
      if ((ch === '\n' || ch === '\r') && !q) break;
      line += ch;
    }
    var counts = { ',': 0, ';': 0, '\t': 0 };
    var q2 = false;
    for (var j = 0; j < line.length; j++) {
      var c = line[j];
      if (c === '"') { q2 = !q2; continue; }
      if (!q2 && counts[c] !== undefined) counts[c]++;
    }
    var best = ',';
    Object.keys(counts).forEach(function (k) { if (counts[k] > counts[best]) best = k; });
    return best;
  }
  function parseCsv(text, opts) {
    var s = String(text == null ? '' : text);
    if (s.charCodeAt(0) === 0xFEFF) s = s.slice(1);
    var delim = (opts && opts.delimiter) || sniffDelimiter(s);
    var rows = [];
    var row = [];
    var cell = '';
    var inQ = false;
    for (var i = 0; i < s.length; i++) {
      var ch = s[i];
      if (inQ) {
        if (ch === '"') {
          if (s[i + 1] === '"') { cell += '"'; i++; }
          else inQ = false;
        } else cell += ch;
      } else if (ch === '"' && cell === '') {
        inQ = true;
      } else if (ch === delim) {
        row.push(cell); cell = '';
      } else if (ch === '\r' || ch === '\n') {
        if (ch === '\r' && s[i + 1] === '\n') i++;
        row.push(cell); cell = '';
        rows.push(row); row = [];
      } else {
        cell += ch;
      }
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    /* 완전히 빈 줄 제거 */
    rows = rows.filter(function (r) { return r.some(function (c) { return String(c).trim() !== ''; }); });
    return rows;
  }
  function csvCell(v) {
    var s = String(v == null ? '' : v);
    if (/[",\r\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  }
  function rowsToCsv(rows, delimiter) {
    var d = delimiter || ',';
    return (rows || []).map(function (r) {
      return (r || []).map(function (c) {
        var s = String(c == null ? '' : c);
        if (d === ',' ? /[",\r\n]/.test(s) : (s.indexOf(d) > -1 || /["\r\n]/.test(s))) return '"' + s.replace(/"/g, '""') + '"';
        return s;
      }).join(d);
    }).join('\r\n');
  }

  return {
    readXlsx: readXlsx,
    buildXlsx: buildXlsx,
    parseCsv: parseCsv,
    decodeCsvBuffer: decodeCsvBuffer,
    rowsToCsv: rowsToCsv,
    csvCell: csvCell,
    sniffDelimiter: sniffDelimiter,
    crc32: crc32,
    _zipStore: zipStore
  };
});
