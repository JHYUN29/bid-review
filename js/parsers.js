/**
 * window.BidReview.Parsers
 * 100% 브라우저 로컬 파일 파서 (.pdf, .hwpx, .hwp v5 OLE2, .txt)
 * 외부 API 전송 없음
 */
(function (global) {
  'use strict';

  global.BidReview = global.BidReview || {};

  let docSeq = 1;

  function makeId(prefix) {
    docSeq += 1;
    return `${prefix || 'doc'}_${Date.now().toString(36)}_${docSeq}`;
  }

  function getExtension(fileName) {
    const idx = (fileName || '').lastIndexOf('.');
    return idx >= 0 ? fileName.slice(idx + 1).toLowerCase() : '';
  }

  function normalizeText(raw) {
    if (!raw) return '';
    return String(raw)
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n')
      .replace(/\u00a0/g, ' ')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  function getCharCount(text) {
    return (text || '').replace(/\s+/g, '').length;
  }

  function ensurePdfWorker() {
    if (global.pdfjsLib && global.pdfjsLib.GlobalWorkerOptions) {
      if (!global.pdfjsLib.GlobalWorkerOptions.workerSrc) {
        global.pdfjsLib.GlobalWorkerOptions.workerSrc =
          'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js';
      }
    }
  }

  function reconstructLinesFromPdfItems(items) {
    if (!items || !items.length) return '';
    const positioned = [];
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (!item || typeof item.str !== 'string') continue;
      const str = item.str;
      if (str.length === 0) continue;
      const tx = item.transform || [1, 0, 0, 1, 0, 0];
      const x = tx[4] || 0;
      const y = tx[5] || 0;
      const width = item.width || 0;
      const height = Math.abs(item.height || tx[3] || 10);
      positioned.push({ str, x, y, width, height });
    }
    if (!positioned.length) return '';

    // Group by Y coordinate (top to bottom) within ~3.5px tolerance
    positioned.sort(function (a, b) {
      if (Math.abs(a.y - b.y) > 3.5) return b.y - a.y;
      return a.x - b.x;
    });

    const lines = [];
    let currentLine = [];
    let currentY = positioned[0].y;

    for (let i = 0; i < positioned.length; i += 1) {
      const it = positioned[i];
      if (Math.abs(it.y - currentY) <= 3.5) {
        currentLine.push(it);
      } else {
        lines.push(currentLine);
        currentLine = [it];
        currentY = it.y;
      }
    }
    if (currentLine.length) lines.push(currentLine);

    const outLines = [];
    for (let l = 0; l < lines.length; l += 1) {
      const lineItems = lines[l].sort(function (a, b) { return a.x - b.x; });
      let lineText = '';
      for (let j = 0; j < lineItems.length; j += 1) {
        const cur = lineItems[j];
        if (j === 0) {
          lineText += cur.str;
        } else {
          const prev = lineItems[j - 1];
          const gap = cur.x - (prev.x + prev.width);
          const avgH = Math.max(prev.height || 10, cur.height || 10);
          if (gap > avgH * 1.4 && !lineText.endsWith(' ') && !cur.str.startsWith(' ')) {
            lineText += '  ' + cur.str;
          } else if (gap > avgH * 0.2 && !lineText.endsWith(' ') && !cur.str.startsWith(' ')) {
            lineText += ' ' + cur.str;
          } else {
            lineText += cur.str;
          }
        }
      }
      const trimmed = lineText.trim();
      if (trimmed) outLines.push(trimmed);
    }

    return outLines.join('\n');
  }

  async function parsePdf(file) {
    ensurePdfWorker();
    const warnings = [];
    if (!global.pdfjsLib) {
      throw new Error('PDF.js 라이브러리를 불러오지 못했습니다. 인터넷 연결을 확인한 뒤 새로고침해 주세요.');
    }

    const arrayBuffer = await file.arrayBuffer();
    const loadingTask = global.pdfjsLib.getDocument({
      data: arrayBuffer,
      cMapUrl: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/cmaps/',
      cMapPacked: true
    });

    const pdfDoc = await loadingTask.promise;
    const pages = [];
    const scannedPages = [];
    const fullParts = [];

    for (let p = 1; p <= pdfDoc.numPages; p += 1) {
      const page = await pdfDoc.getPage(p);
      const textContent = await page.getTextContent({ normalizeWhitespace: true });
      const pageText = normalizeText(reconstructLinesFromPdfItems(textContent.items));
      const charCount = getCharCount(pageText);
      const isScanned = charCount < 25;
      if (isScanned) scannedPages.push(p);
      pages.push({ pageNumber: p, text: pageText, charCount, isScanned });
      fullParts.push(pageText ? `[${p}쪽]\n${pageText}` : `[${p}쪽] (텍스트 미감지 - 스캔 이미지 가능)`);
    }

    const hasScannedContent = scannedPages.length > 0;
    if (hasScannedContent) {
      warnings.push(
        `총 ${pdfDoc.numPages}쪽 중 ${scannedPages.length}쪽(${scannedPages.slice(0, 8).join(', ')}${scannedPages.length > 8 ? ' 등' : ''}쪽)에서 텍스트가 거의 감지되지 않았습니다. 스캔 이미지 PDF인 경우 '원문/스캔 보기'에서 육안 확인해 주세요.`
      );
    }

    return {
      id: makeId('pdf'),
      fileName: file.name,
      ext: 'pdf',
      fileSize: file.size || 0,
      text: normalizeText(fullParts.join('\n\n')),
      pages,
      pageCount: pdfDoc.numPages,
      scannedPages,
      hasScannedContent,
      pdfDoc,
      warnings
    };
  }

  function localTagName(node) {
    return (node && (node.localName || node.nodeName || '')).replace(/^.*:/, '').toLowerCase();
  }

  function extractHwpxTable(tblNode) {
    const rowLines = [];
    const children = tblNode.childNodes || [];
    for (let i = 0; i < children.length; i += 1) {
      const child = children[i];
      if (child.nodeType !== 1) continue;
      if (localTagName(child) === 'tr') {
        const cellTexts = [];
        const trKids = child.childNodes || [];
        for (let j = 0; j < trKids.length; j += 1) {
          const tc = trKids[j];
          if (tc.nodeType !== 1 || localTagName(tc) !== 'tc') continue;
          const inner = extractHwpxNodeText(tc).replace(/\s*\n\s*/g, ' / ').trim();
          cellTexts.push(inner);
        }
        if (cellTexts.some(Boolean)) {
          rowLines.push(cellTexts.join(' | '));
        }
      }
    }
    return rowLines.join('\n');
  }

  function extractHwpxParagraph(pNode) {
    const parts = [];
    function walk(node) {
      const kids = node.childNodes || [];
      for (let i = 0; i < kids.length; i += 1) {
        const child = kids[i];
        if (child.nodeType !== 1) continue;
        const name = localTagName(child);
        if (name === 'tbl') {
          const tblText = extractHwpxTable(child);
          if (tblText) parts.push('\n' + tblText + '\n');
        } else if (name === 't') {
          parts.push(child.textContent || '');
        } else if (name === 'tab') {
          parts.push('\t');
        } else if (name === 'linebreak') {
          parts.push('\n');
        } else {
          walk(child);
        }
      }
    }
    walk(pNode);
    return parts.join('');
  }

  function extractHwpxNodeText(rootNode) {
    const lines = [];
    function walk(node) {
      const kids = node.childNodes || [];
      for (let i = 0; i < kids.length; i += 1) {
        const child = kids[i];
        if (child.nodeType !== 1) continue;
        const name = localTagName(child);
        if (name === 'p') {
          const t = extractHwpxParagraph(child).trim();
          if (t) lines.push(t);
        } else if (name === 'tbl') {
          const tblText = extractHwpxTable(child);
          if (tblText) lines.push(tblText);
        } else {
          walk(child);
        }
      }
    }
    walk(rootNode);
    return lines.join('\n');
  }

  async function parseHwpx(file) {
    const warnings = [];
    if (!global.JSZip) {
      throw new Error('JSZip 라이브러리를 불러오지 못했습니다. 인터넷 연결을 확인한 뒤 새로고침해 주세요.');
    }

    const arrayBuffer = await file.arrayBuffer();
    const zip = await global.JSZip.loadAsync(arrayBuffer);

    const sectionPaths = Object.keys(zip.files)
      .filter(function (name) { return /^Contents\/section\d+\.xml$/i.test(name); })
      .sort(function (a, b) {
        const na = parseInt((a.match(/(\d+)/) || [0, '0'])[1], 10);
        const nb = parseInt((b.match(/(\d+)/) || [0, '0'])[1], 10);
        return na - nb;
      });

    const pages = [];
    const sections = [];
    const domParser = new DOMParser();

    for (let i = 0; i < sectionPaths.length; i += 1) {
      const xmlStr = await zip.files[sectionPaths[i]].async('string');
      const xmlDoc = domParser.parseFromString(xmlStr, 'application/xml');
      const text = normalizeText(extractHwpxNodeText(xmlDoc.documentElement || xmlDoc));
      if (text) {
        sections.push(text);
        pages.push({ pageNumber: i + 1, text, charCount: getCharCount(text), isScanned: false });
      }
    }

    let fullText = normalizeText(sections.join('\n\n'));
    if (!fullText) {
      const prv = zip.files['Preview/PrvText.txt'];
      if (prv) {
        fullText = normalizeText(await prv.async('string'));
        if (fullText) {
          warnings.push('HWPX 본문 XML이 비어 있어 미리보기 텍스트(PrvText.txt)로 대체 추출했습니다.');
          pages.push({ pageNumber: 1, text: fullText, charCount: getCharCount(fullText), isScanned: false });
        }
      }
    }

    if (!fullText) {
      warnings.push('HWPX 파일에서 추출된 텍스트가 없습니다. PDF로 변환하여 업로드해 보세요.');
    }

    return {
      id: makeId('hwpx'),
      fileName: file.name,
      ext: 'hwpx',
      fileSize: file.size || 0,
      text: fullText,
      pages: pages.length ? pages : [{ pageNumber: 1, text: fullText, charCount: getCharCount(fullText), isScanned: false }],
      pageCount: Math.max(1, pages.length),
      scannedPages: [],
      hasScannedContent: false,
      pdfDoc: null,
      warnings
    };
  }

  /**
   * HWP 5.0 HWPTAG_PARA_TEXT (tagId 67) UTF-16LE 디코더
   * 컨트롤 문자 크기 규격 준수 (확장/인라인 컨트롤은 16바이트 = uint16 8개 소비)
   */
  function decodeHwpParaText(bytes, offset, length) {
    const view = new DataView(bytes.buffer, bytes.byteOffset + offset, length);
    const unitCount = Math.floor(length / 2);
    const chars = [];
    // HWP 5.0 inline & extended control codes (16 bytes total: code + 6 uint16 + trailing code)
    const extOrInlineCodes = new Set([1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23]);

    let i = 0;
    while (i < unitCount) {
      const code = view.getUint16(i * 2, true);
      if (extOrInlineCodes.has(code)) {
        if (code === 9) chars.push('\t');
        else if (code === 11) chars.push(' ');
        i += 8; // skip current + 7 extra UTF-16 units
        continue;
      }
      if (code === 0) {
        i += 1;
        continue;
      }
      if (code === 10 || code === 13) {
        chars.push('\n');
        i += 1;
        continue;
      }
      if (code === 24) {
        chars.push('-');
        i += 1;
        continue;
      }
      if (code === 30 || code === 31) {
        chars.push(' ');
        i += 1;
        continue;
      }
      if (code >= 32) {
        chars.push(String.fromCharCode(code));
      }
      i += 1;
    }

    return chars.join('');
  }

  function decodeHwpSectionStream(rawBytes) {
    const lines = [];
    const view = new DataView(rawBytes.buffer, rawBytes.byteOffset, rawBytes.byteLength);
    let pos = 0;
    const len = rawBytes.byteLength;

    while (pos + 4 <= len) {
      const header = view.getUint32(pos, true);
      pos += 4;
      const tagId = header & 0x3FF;
      let size = (header >>> 20) & 0xFFF;
      if (size === 0xFFF) {
        if (pos + 4 > len) break;
        size = view.getUint32(pos, true);
        pos += 4;
      }
      if (pos + size > len) break;

      // HWPTAG_PARA_TEXT = 67
      if (tagId === 67 && size >= 2) {
        const para = decodeHwpParaText(rawBytes, pos, size).trim();
        if (para) lines.push(para);
      }
      pos += size;
    }

    return lines.join('\n');
  }

  function decodeUtf16Le(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const count = Math.floor(bytes.byteLength / 2);
    const chars = [];
    for (let i = 0; i < count; i += 1) {
      const code = view.getUint16(i * 2, true);
      if (code === 0) continue;
      chars.push(String.fromCharCode(code));
    }
    return chars.join('');
  }

  function toUint8Array(data) {
    if (!data) return new Uint8Array(0);
    if (data instanceof Uint8Array) return data;
    if (Array.isArray(data)) return new Uint8Array(data);
    return new Uint8Array(data);
  }

  function inflateStream(compressedBytes) {
    if (!global.pako) {
      throw new Error('pako 압축 해제 라이브러리를 불러오지 못했습니다.');
    }
    try {
      return global.pako.inflateRaw(compressedBytes);
    } catch (e1) {
      return global.pako.inflate(compressedBytes);
    }
  }

  function checkAsciiPrefix(bytes, prefix) {
    if (bytes.length < prefix.length) return false;
    for (let i = 0; i < prefix.length; i += 1) {
      if (bytes[i] !== prefix.charCodeAt(i)) return false;
    }
    return true;
  }

  async function parseHwp(file) {
    const warnings = [];
    const arrayBuffer = await file.arrayBuffer();
    const uint8 = new Uint8Array(arrayBuffer);

    if (checkAsciiPrefix(uint8, 'HWP Document File')) {
      warnings.push(
        '구버전 HWP 3.0 파일은 브라우저에서 직접 해석할 수 없습니다. 한글(Hancom)에서 HWP 5.0, HWPX 또는 PDF로 다시 저장하여 업로드해 주세요.'
      );
      return {
        id: makeId('hwp'),
        fileName: file.name,
        ext: 'hwp',
        fileSize: file.size || 0,
        text: '',
        pages: [{ pageNumber: 1, text: '', charCount: 0, isScanned: false }],
        pageCount: 1,
        scannedPages: [],
        hasScannedContent: false,
        pdfDoc: null,
        warnings
      };
    }

    if (!global.CFB) {
      throw new Error('CFB(OLE2) 라이브러리를 불러오지 못했습니다. 인터넷 연결을 확인한 뒤 새로고침해 주세요.');
    }

    const cfb = global.CFB.read(uint8, { type: 'array' });
    const fullPaths = cfb.FullPaths || [];

    const headerEntry = global.CFB.find(cfb, 'FileHeader');
    let isCompressed = true;
    let isEncrypted = false;
    if (headerEntry && headerEntry.content) {
      const hdr = toUint8Array(headerEntry.content);
      if (hdr.length >= 40) {
        const view = new DataView(hdr.buffer, hdr.byteOffset, hdr.byteLength);
        const flags = view.getUint32(36, true);
        isCompressed = (flags & 1) !== 0;
        isEncrypted = (flags & 2) !== 0;
      }
    }

    if (isEncrypted) {
      warnings.push('암호 설정된 HWP 파일은 브라우저에서 읽을 수 없습니다. 암호를 해제하거나 PDF로 저장해 업로드해 주세요.');
      return {
        id: makeId('hwp'),
        fileName: file.name,
        ext: 'hwp',
        fileSize: file.size || 0,
        text: '',
        pages: [{ pageNumber: 1, text: '', charCount: 0, isScanned: false }],
        pageCount: 1,
        scannedPages: [],
        hasScannedContent: false,
        pdfDoc: null,
        warnings
      };
    }

    const sectionMatches = [];
    for (let i = 0; i < fullPaths.length; i += 1) {
      const p = fullPaths[i];
      const m = p.match(/BodyText\/Section(\d+)$/i);
      if (m) {
        sectionMatches.push({ path: p, index: parseInt(m[1], 10) });
      }
    }
    sectionMatches.sort(function (a, b) { return a.index - b.index; });

    const sectionTexts = [];
    const pages = [];

    for (let i = 0; i < sectionMatches.length; i += 1) {
      const entry = global.CFB.find(cfb, sectionMatches[i].path);
      if (!entry || !entry.content) continue;
      let raw = toUint8Array(entry.content);
      if (isCompressed) {
        try {
          raw = inflateStream(raw);
        } catch (err) {
          warnings.push(`HWP 섹션 ${sectionMatches[i].index} 압축 해제 중 오류: ${err.message}`);
          continue;
        }
      }
      const txt = normalizeText(decodeHwpSectionStream(raw));
      if (txt) {
        sectionTexts.push(txt);
        pages.push({ pageNumber: i + 1, text: txt, charCount: getCharCount(txt), isScanned: false });
      }
    }

    let fullText = normalizeText(sectionTexts.join('\n\n'));
    if (!fullText) {
      const prvEntry = global.CFB.find(cfb, 'PrvText');
      if (prvEntry && prvEntry.content) {
        const prvText = normalizeText(decodeUtf16Le(toUint8Array(prvEntry.content)));
        if (prvText) {
          fullText = prvText;
          pages.push({ pageNumber: 1, text: prvText, charCount: getCharCount(prvText), isScanned: false });
          warnings.push('HWP 본문 섹션 추출에 실패하여 미리보기 텍스트(PrvText)로 대체했습니다.');
        }
      }
    }

    if (!fullText) {
      warnings.push('HWP 파일에서 텍스트를 추출하지 못했습니다. 한글에서 HWPX 또는 PDF로 저장 후 업로드해 보세요.');
    }

    return {
      id: makeId('hwp'),
      fileName: file.name,
      ext: 'hwp',
      fileSize: file.size || 0,
      text: fullText,
      pages: pages.length ? pages : [{ pageNumber: 1, text: fullText, charCount: getCharCount(fullText), isScanned: false }],
      pageCount: Math.max(1, pages.length),
      scannedPages: [],
      hasScannedContent: false,
      pdfDoc: null,
      warnings
    };
  }

  async function parseTxt(file) {
    const warnings = [];
    const buffer = await file.arrayBuffer();
    let text = new TextDecoder('utf-8').decode(buffer);
    const badCount = (text.match(/\uFFFD/g) || []).length;
    if (badCount > 2) {
      try {
        const eucText = new TextDecoder('euc-kr').decode(buffer);
        const eucBad = (eucText.match(/\uFFFD/g) || []).length;
        if (eucBad < badCount) {
          text = eucText;
          warnings.push('EUC-KR 인코딩으로 자동 변환하여 읽었습니다.');
        }
      } catch (err) {
        // ignore if euc-kr unsupported
      }
    }
    const clean = normalizeText(text);
    return {
      id: makeId('txt'),
      fileName: file.name,
      ext: 'txt',
      fileSize: file.size || 0,
      text: clean,
      pages: [{ pageNumber: 1, text: clean, charCount: getCharCount(clean), isScanned: false }],
      pageCount: 1,
      scannedPages: [],
      hasScannedContent: false,
      pdfDoc: null,
      warnings
    };
  }

  function createVirtualDoc(fileName, text, options) {
    const opts = options || {};
    const clean = normalizeText(text);
    const pageTexts = Array.isArray(opts.pages) ? opts.pages : [clean];
    const pages = pageTexts.map(function (pt, idx) {
      const normalized = normalizeText(pt);
      const charCount = getCharCount(normalized);
      return { pageNumber: idx + 1, text: normalized, charCount, isScanned: charCount < 25 };
    });
    return {
      id: makeId('sample'),
      fileName: fileName,
      ext: getExtension(fileName) || 'txt',
      fileSize: new Blob([clean]).size,
      text: clean,
      pages,
      pageCount: opts.pageCount || pages.length,
      scannedPages: [],
      hasScannedContent: false,
      pdfDoc: null,
      warnings: opts.warnings || []
    };
  }

  async function parseFile(file) {
    const ext = getExtension(file.name);
    if (ext === 'pdf') return parsePdf(file);
    if (ext === 'hwpx') return parseHwpx(file);
    if (ext === 'hwp') return parseHwp(file);
    if (ext === 'txt' || ext === 'md' || ext === 'csv') return parseTxt(file);
    throw new Error(`지원하지 않는 파일 형식입니다: .${ext || '없음'} (.hwp, .hwpx, .pdf, .txt 만 지원)`);
  }

  async function parseFiles(fileList) {
    const files = Array.from(fileList || []);
    const results = [];
    const errors = [];
    for (let i = 0; i < files.length; i += 1) {
      try {
        const parsed = await parseFile(files[i]);
        results.push(parsed);
      } catch (err) {
        errors.push({ fileName: files[i].name, message: err.message || '파일 분석 중 오류' });
      }
    }
    return { docs: results, errors };
  }

  async function renderPdfPageToCanvas(pdfDoc, pageNumber, canvas, scale) {
    if (!pdfDoc || !canvas) return null;
    const page = await pdfDoc.getPage(pageNumber);
    const viewport = page.getViewport({ scale: scale || 1.4 });
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    const ctx = canvas.getContext('2d');
    await page.render({ canvasContext: ctx, viewport }).promise;
    return { width: viewport.width, height: viewport.height };
  }

  global.BidReview.Parsers = {
    parseFile,
    parseFiles,
    createVirtualDoc,
    renderPdfPageToCanvas,
    decodeHwpParaText,
    decodeHwpSectionStream,
    normalizeText
  };
})(window);
