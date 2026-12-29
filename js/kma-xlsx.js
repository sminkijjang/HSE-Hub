/* ============================================================
   HSE-Hub — 가벼운 .xlsx(Excel) 생성기 (외부 라이브러리 0)
   ------------------------------------------------------------
   · 기상청 기상정보 다운로드처럼 작은 표 1~2개를 Excel 파일(.xlsx)로
     바로 내려받기 위해 만든 최소 OOXML(ZIP) 작성기다.
   · ZIP 은 압축하지 않는 STORE 방식(CRC32 계산)으로 쓴다 — Excel·한컴오피스·
     Numbers·Google Sheets 에서 모두 열린다.
   · 문자열은 inlineStr 로 기록하므로 sharedStrings 가 필요 없다.
   · 브라우저에서는 window.HKMAXlsx, Node 에서는 module.exports 로 쓴다.
   ============================================================ */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.HKMAXlsx = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ------------------------------ CRC32 · ZIP(STORE) ------------------------------ */
  var CRC_TABLE = null;
  function crcTable() {
    if (CRC_TABLE) return CRC_TABLE;
    var t = new Uint32Array(256);
    for (var n = 0; n < 256; n++) {
      var c = n;
      for (var k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      t[n] = c >>> 0;
    }
    CRC_TABLE = t;
    return t;
  }
  function crc32(bytes) {
    var t = crcTable();
    var c = 0xFFFFFFFF;
    for (var i = 0; i < bytes.length; i++) c = t[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }
  function utf8(str) {
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(String(str));
    var out = [];
    var s = unescape(encodeURIComponent(String(str)));
    for (var i = 0; i < s.length; i++) out.push(s.charCodeAt(i));
    return new Uint8Array(out);
  }
  function concatBytes(parts) {
    var total = 0;
    for (var i = 0; i < parts.length; i++) total += parts[i].length;
    var out = new Uint8Array(total);
    var off = 0;
    for (var j = 0; j < parts.length; j++) { out.set(parts[j], off); off += parts[j].length; }
    return out;
  }
  function u16(n) { return new Uint8Array([n & 0xFF, (n >>> 8) & 0xFF]); }
  function u32(n) { return new Uint8Array([n & 0xFF, (n >>> 8) & 0xFF, (n >>> 16) & 0xFF, (n >>> 24) & 0xFF]); }
  function dosDateTime(d) {
    var dt = d || new Date();
    var y = Math.max(1980, dt.getFullYear());
    var date = ((y - 1980) << 9) | ((dt.getMonth() + 1) << 5) | dt.getDate();
    var time = (dt.getHours() << 11) | (dt.getMinutes() << 5) | Math.floor(dt.getSeconds() / 2);
    return { date: date & 0xFFFF, time: time & 0xFFFF };
  }

  /* files: [{ name:string, data:Uint8Array }] → ZIP Uint8Array */
  function makeZip(files, when) {
    var dt = dosDateTime(when);
    var locals = [];
    var centrals = [];
    var offset = 0;
    for (var i = 0; i < files.length; i++) {
      var f = files[i];
      var nameBytes = utf8(f.name);
      var data = f.data instanceof Uint8Array ? f.data : utf8(f.data);
      var crc = crc32(data);
      var local = concatBytes([
        u32(0x04034b50), u16(20), u16(0x0800), u16(0), u16(dt.time), u16(dt.date),
        u32(crc), u32(data.length), u32(data.length), u16(nameBytes.length), u16(0),
        nameBytes, data
      ]);
      locals.push(local);
      var central = concatBytes([
        u32(0x02014b50), u16(20), u16(20), u16(0x0800), u16(0), u16(dt.time), u16(dt.date),
        u32(crc), u32(data.length), u32(data.length), u16(nameBytes.length), u16(0), u16(0),
        u16(0), u16(0), u32(0), u32(offset), nameBytes
      ]);
      centrals.push(central);
      offset += local.length;
    }
    var cd = concatBytes(centrals);
    var end = concatBytes([
      u32(0x06054b50), u16(0), u16(0), u16(files.length), u16(files.length),
      u32(cd.length), u32(offset), u16(0)
    ]);
    return concatBytes(locals.concat([cd, end]));
  }

  /* ------------------------------ XML helpers ------------------------------ */
  function xmlEsc(v) {
    return String(v === null || v === undefined ? '' : v)
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function colLetters(idx) {
    var s = '';
    var n = idx + 1;
    while (n > 0) {
      var m = (n - 1) % 26;
      s = String.fromCharCode(65 + m) + s;
      n = Math.floor((n - m) / 26);
    }
    return s;
  }
  function safeSheetName(name, idx) {
    var s = String(name || ('시트' + (idx + 1))).replace(/[\[\]:*?\/\\]/g, ' ').replace(/^'+|'+$/g, '').trim();
    if (!s) s = '시트' + (idx + 1);
    return s.slice(0, 31);
  }
  function isNumericCell(v) {
    return typeof v === 'number' && isFinite(v);
  }

  /* ------------------------------ styles.xml ------------------------------ */
  var STYLES_XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<fonts count="3">' +
      '<font><sz val="11"/><name val="맑은 고딕"/><family val="2"/></font>' +
      '<font><b/><sz val="11"/><name val="맑은 고딕"/><family val="2"/></font>' +
      '<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="맑은 고딕"/><family val="2"/></font>' +
    '</fonts>' +
    '<fills count="3">' +
      '<fill><patternFill patternType="none"/></fill>' +
      '<fill><patternFill patternType="gray125"/></fill>' +
      '<fill><patternFill patternType="solid"><fgColor rgb="FF0F172A"/><bgColor indexed="64"/></patternFill></fill>' +
    '</fills>' +
    '<borders count="2">' +
      '<border><left/><right/><top/><bottom/><diagonal/></border>' +
      '<border><left style="thin"><color rgb="FFCBD5E1"/></left><right style="thin"><color rgb="FFCBD5E1"/></right><top style="thin"><color rgb="FFCBD5E1"/></top><bottom style="thin"><color rgb="FFCBD5E1"/></bottom><diagonal/></border>' +
    '</borders>' +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    '<cellXfs count="3">' +
      '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
      '<xf numFmtId="0" fontId="2" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>' +
      '<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>' +
    '</cellXfs>' +
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
    '</styleSheet>';

  /* ------------------------------ sheet XML ------------------------------ */
  function buildSheetXml(sheet) {
    var rows = (sheet && sheet.rows) || [];
    var cols = (sheet && sheet.cols) || [];
    var freeze = !sheet || sheet.freezeHeader !== false;
    var xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">';
    if (freeze && rows.length) {
      xml += '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>';
    } else {
      xml += '<sheetViews><sheetView workbookViewId="0"/></sheetViews>';
    }
    if (cols.length) {
      xml += '<cols>';
      for (var c = 0; c < cols.length; c++) {
        if (!cols[c]) continue;
        xml += '<col min="' + (c + 1) + '" max="' + (c + 1) + '" width="' + Number(cols[c]) + '" customWidth="1"/>';
      }
      xml += '</cols>';
    }
    xml += '<sheetData>';
    for (var r = 0; r < rows.length; r++) {
      var row = rows[r] || [];
      var rowNum = r + 1;
      var style = r === 0 ? 1 : 2;
      xml += '<row r="' + rowNum + '">';
      for (var i = 0; i < row.length; i++) {
        var v = row[i];
        if (v === null || v === undefined) continue;
        var ref = colLetters(i) + rowNum;
        if (isNumericCell(v)) {
          xml += '<c r="' + ref + '" s="' + style + '"><v>' + String(v) + '</v></c>';
        } else {
          xml += '<c r="' + ref + '" s="' + style + '" t="inlineStr"><is><t xml:space="preserve">' + xmlEsc(v) + '</t></is></c>';
        }
      }
      xml += '</row>';
    }
    xml += '</sheetData></worksheet>';
    return xml;
  }

  /* ------------------------------ workbook ------------------------------ */
  /**
   * buildWorkbook(sheets) → Uint8Array (.xlsx)
   *   sheets: [{ name, rows: [[cell,...],...], cols?: [width,...], freezeHeader?: true }]
   */
  function buildWorkbook(sheets) {
    var list = (sheets && sheets.length ? sheets : [{ name: 'Sheet1', rows: [] }]);
    var files = [];
    var contentTypes = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>';
    var wbSheets = '';
    var wbRels = '';
    var seenNames = {};
    for (var i = 0; i < list.length; i++) {
      var nm = safeSheetName(list[i].name, i);
      var base = nm, k = 2;
      while (seenNames[nm]) { nm = base.slice(0, 28) + '_' + (k++); }
      seenNames[nm] = true;
      var n = i + 1;
      contentTypes += '<Override PartName="/xl/worksheets/sheet' + n + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>';
      wbSheets += '<sheet name="' + xmlEsc(nm) + '" sheetId="' + n + '" r:id="rId' + n + '"/>';
      wbRels += '<Relationship Id="rId' + n + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + n + '.xml"/>';
      files.push({ name: 'xl/worksheets/sheet' + n + '.xml', data: utf8(buildSheetXml(list[i])) });
    }
    contentTypes += '</Types>';
    var styleRelId = 'rId' + (list.length + 1);
    wbRels += '<Relationship Id="' + styleRelId + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>';

    files.push({ name: '[Content_Types].xml', data: utf8(contentTypes) });
    files.push({ name: '_rels/.rels', data: utf8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
      '</Relationships>') });
    files.push({ name: 'xl/workbook.xml', data: utf8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
      '<sheets>' + wbSheets + '</sheets></workbook>') });
    files.push({ name: 'xl/_rels/workbook.xml.rels', data: utf8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + wbRels + '</Relationships>') });
    files.push({ name: 'xl/styles.xml', data: utf8(STYLES_XML) });
    return makeZip(files, new Date());
  }

  return {
    buildWorkbook: buildWorkbook,
    buildSheetXml: buildSheetXml,
    makeZip: makeZip,
    crc32: crc32,
    colLetters: colLetters,
    xmlEsc: xmlEsc
  };
});
