import express from 'express';
import dotenv from 'dotenv';
import multer from 'multer';
import mammoth from 'mammoth';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI, Type, ThinkingLevel } from '@google/genai';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import type {
  ParsedCurriculum,
  ParsedTemplate,
  ParsedReferenceOutline,
  ParsedReferenceTopic,
  GeneratedLessonPlan,
  GeneratedSection,
  TemplateSection,
  TeachingTimeMode,
  ChapterItem,
  LessonItem,
} from './src/types.ts';
import {
  appendLessonKindSuffix,
  computeLessonDuration,
  detectTemplateKind,
  findPreviousLessonLabel,
  formatChapterDisplayTitle,
  formatLessonDisplayTitle,
  getImplementationTargetMinutes,
  isClassStabilizationSection,
  isCoverPageDuplicateField,
  isImplementationSection,
  isPracticeLessonTitle,
  isSelfEvaluationSection,
  isTeachingOrgHeadingSection,
  normalizeImplementationTableRows,
  normalizeSectionListItems,
  normalizeSectionText,
  normalizeTableCellText,
  normalizeTextBlock,
  shouldUseDashBulletsOnly,
  STANDARD_CLASS_STABILIZATION_TEXT,
  STANDARD_SELF_EVALUATION_LINES,
  templateKindToLabel,
} from './src/utils/lessonFormatting.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(express.json({ limit: '50mb' }));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 50 * 1024 * 1024, // 50MB max
  },
});

const uploadSingleFile: express.RequestHandler = (req, res, next) => {
  upload.single('file')(req, res, (err: unknown) => {
    if (!err) {
      next();
      return;
    }
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({
          error: 'Tệp tải lên vượt quá dung lượng tối đa 50MB. Vui lòng nén hoặc chia nhỏ tệp trước khi tải.',
        });
        return;
      }
      res.status(400).json({ error: `Lỗi nhận tệp tải lên (${err.code}): ${err.message}` });
      return;
    }
    const msg = err instanceof Error ? err.message : 'Lỗi không xác định khi tải tệp.';
    res.status(400).json({ error: `Không thể tiếp nhận tệp tải lên: ${msg}` });
  });
};

function getAiClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('MISSING_API_KEY');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function withRetry<T>(fn: () => Promise<T>, maxRetries = 2): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err: unknown) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isTransient =
        msg.includes('503') ||
        msg.includes('500') ||
        msg.includes('UNAVAILABLE') ||
        msg.includes('ECONNRESET') ||
        msg.includes('timeout');
      if (!isTransient || attempt === maxRetries) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, 800 * Math.pow(2, attempt)));
    }
  }
  throw lastError;
}

const TEXT_MODEL_CANDIDATES = ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'] as const;

async function generateContentWithModelFallback(
  ai: GoogleGenAI,
  params: Omit<Parameters<GoogleGenAI['models']['generateContent']>[0], 'model'>
) {
  let lastError: unknown;
  for (let i = 0; i < TEXT_MODEL_CANDIDATES.length; i++) {
    const model = TEXT_MODEL_CANDIDATES[i];
    try {
      return await withRetry(
        () =>
          ai.models.generateContent({
            ...params,
            model,
          }),
        1
      );
    } catch (err: unknown) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      const shouldFallback =
        msg.includes('429') ||
        msg.includes('RESOURCE_EXHAUSTED') ||
        msg.includes('quota') ||
        msg.includes('NOT_FOUND') ||
        msg.includes('404') ||
        msg.includes('503') ||
        msg.includes('UNAVAILABLE');
      if (!shouldFallback || i === TEXT_MODEL_CANDIDATES.length - 1) {
        throw err;
      }
      console.warn(`Model ${model} unavailable (${msg.slice(0, 120)}), falling back to ${TEXT_MODEL_CANDIDATES[i + 1]}...`);
    }
  }
  throw lastError;
}

function formatAiError(err: unknown): { status: number; message: string } {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg === 'MISSING_API_KEY') {
    return {
      status: 500,
      message:
        'Chưa cấu hình khóa GEMINI_API_KEY trên máy chủ. Vui lòng kiểm tra phần Secrets trong cấu hình ứng dụng.',
    };
  }
  if (msg.includes('API_KEY_INVALID') || msg.includes('PERMISSION_DENIED') || msg.includes('403')) {
    return {
      status: 403,
      message: 'Khóa GEMINI_API_KEY không hợp lệ hoặc không có quyền truy cập. Vui lòng kiểm tra lại.',
    };
  }
  if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('429')) {
    return {
      status: 429,
      message: 'Hệ thống AI đang quá tải hoặc hết hạn mức tạm thời. Vui lòng thử lại sau ít phút.',
    };
  }
  return {
    status: 500,
    message: `Lỗi xử lý AI: ${msg}`,
  };
}

function decodeOriginalFilename(rawName: string, overrideName?: string): string {
  if (overrideName && overrideName.trim()) {
    return overrideName.trim();
  }
  try {
    // Multer/Busboy often decodes UTF-8 filenames as latin1
    const decoded = Buffer.from(rawName, 'latin1').toString('utf8');
    if (decoded && !decoded.includes('\ufffd')) {
      return decoded;
    }
  } catch {
    // fallback
  }
  return rawName;
}

function safeParseAiJson<T = Record<string, unknown>>(rawText: string | undefined | null): T {
  const cleaned = (rawText || '').trim();
  if (!cleaned) {
    throw new Error('AI không trả về dữ liệu JSON.');
  }

  const unfenced = cleaned
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  try {
    return JSON.parse(unfenced) as T;
  } catch {
    const firstBrace = unfenced.indexOf('{');
    const lastBrace = unfenced.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      const sliced = unfenced.slice(firstBrace, lastBrace + 1);
      return JSON.parse(sliced) as T;
    }
    throw new Error('Dữ liệu AI trả về không đúng định dạng JSON.');
  }
}

interface PdfPositionedItem {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

const PDF_STANDARD_FONTS_DIR = path.join(__dirname, 'node_modules/pdfjs-dist/standard_fonts');
const PDF_STANDARD_FONT_URL = fs.existsSync(PDF_STANDARD_FONTS_DIR)
  ? `${PDF_STANDARD_FONTS_DIR}${path.sep}`
  : undefined;

async function extractPdfText(buffer: Buffer): Promise<{ text: string; pageCount: number }> {
  const uint8 = new Uint8Array(buffer);
  const loadingTask = pdfjsLib.getDocument({
    data: uint8,
    useSystemFonts: true,
    disableFontFace: true,
    ...(PDF_STANDARD_FONT_URL ? { standardFontDataUrl: PDF_STANDARD_FONT_URL } : {}),
  });
  const pdfDoc = await loadingTask.promise;
  const pageCount = pdfDoc.numPages;
  const pages: string[] = [];

  for (let i = 1; i <= pageCount; i++) {
    const page = await pdfDoc.getPage(i);
    const textContent = await page.getTextContent();
    const items: PdfPositionedItem[] = [];

    for (const rawItem of textContent.items) {
      if ('str' in rawItem && rawItem.str && rawItem.str.trim()) {
        const transform = Array.isArray(rawItem.transform) ? rawItem.transform : [1, 0, 0, 1, 0, 0];
        const x = Number(transform[4]) || 0;
        const y = Number(transform[5]) || 0;
        const height = Math.abs(Number(rawItem.height) || Number(transform[3]) || 10);
        const width = Math.max(0, Number(rawItem.width) || rawItem.str.length * (height * 0.45));
        items.push({ str: rawItem.str, x, y, width, height });
      }
    }

    // Group items into visual rows by descending Y coordinate (top of page -> bottom)
    items.sort((a, b) => {
      if (Math.abs(b.y - a.y) > 4.5) return b.y - a.y;
      return a.x - b.x;
    });

    const rowBuckets: { anchorY: number; tol: number; items: PdfPositionedItem[] }[] = [];
    for (const item of items) {
      const tol = Math.max(3.5, Math.min(6.5, item.height * 0.5));
      const existing = rowBuckets.find((b) => Math.abs(b.anchorY - item.y) <= Math.max(b.tol, tol));
      if (existing) {
        existing.items.push(item);
      } else {
        rowBuckets.push({ anchorY: item.y, tol, items: [item] });
      }
    }

    rowBuckets.sort((a, b) => b.anchorY - a.anchorY);

    const lines: string[] = [];
    for (const bucket of rowBuckets) {
      bucket.items.sort((a, b) => a.x - b.x);
      const segments: string[] = [];
      let currentCell = '';
      let prevEnd = 0;
      let prevCharWidth = 5;

      for (let idx = 0; idx < bucket.items.length; idx++) {
        const it = bucket.items[idx];
        const text = it.str.replace(/\s+/g, ' ').trim();
        if (!text) continue;
        const avgCharW = Math.max(3, Math.min(10, it.width / Math.max(1, it.str.length)));

        if (idx === 0 || !currentCell) {
          currentCell = text;
        } else {
          const gap = it.x - prevEnd;
          const colThreshold = Math.max(16, Math.max(prevCharWidth, avgCharW) * 3.6);
          if (gap >= colThreshold) {
            segments.push(currentCell.trim());
            currentCell = text;
          } else if (gap > 1.2) {
            currentCell += ` ${text}`;
          } else {
            currentCell += text;
          }
        }
        prevEnd = Math.max(prevEnd, it.x + it.width);
        prevCharWidth = avgCharW;
      }
      if (currentCell.trim()) {
        segments.push(currentCell.trim());
      }

      if (segments.length > 1) {
        lines.push(`| ${segments.map((s) => s.replace(/\|/g, '/')).join(' | ')} |`);
      } else if (segments.length === 1) {
        lines.push(segments[0]);
      }
    }

    pages.push(`--- Trang ${i} ---\n${lines.join('\n')}`);
  }

  return {
    text: pages.join('\n\n').trim(),
    pageCount,
  };
}

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, num) => String.fromCharCode(Number(num)))
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

function htmlToStructuredText(html: string): string {
  // Convert HTML tables & headings into clear text preserving table structure for AI analysis
  const bodyMatch = html.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
  const workingHtml = (bodyMatch ? bodyMatch[1] : html)
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '');

  const output = decodeXmlEntities(
    workingHtml
      .replace(/<\/h[1-6]>/gi, '\n')
      .replace(/<h[1-6][^>]*>/gi, '\n### ')
      .replace(/<\/p>/gi, '\n')
      .replace(/<\/div>/gi, '\n')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/li>/gi, '\n')
      .replace(/<li[^>]*>/gi, '- ')
      .replace(/<table[^>]*>/gi, '\n[BẢNG BIỂU]\n')
      .replace(/<\/table>/gi, '\n[/BẢNG BIỂU]\n')
      .replace(/<tr[^>]*>/gi, '| ')
      .replace(/<\/tr>/gi, '\n')
      .replace(/<\/t[dh]>/gi, ' | ')
      .replace(/<[^>]+>/g, '')
  )
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\|\s+\|\s*\n/g, '|\n')
    .replace(/\n{3,}/g, '\n\n');
  return output.trim();
}

function decodeMhtmlOrHtmlBuffer(buffer: Buffer): string {
  const rawUtf8 = buffer.toString('utf8');
  if (/MIME-Version:/i.test(rawUtf8.slice(0, 1200)) || /Content-Type:\s*text\/html/i.test(rawUtf8.slice(0, 2000))) {
    // Extract HTML section from MHTML exported by Vietnamese portals / Word Web Archive
    const htmlPartMatch = rawUtf8.match(/Content-Type:\s*text\/html[\s\S]*?(?:\r?\n\r?\n)([\s\S]*?)(?:\r?\n--[A-Za-z0-9_=-]+|$)/i);
    let htmlChunk = htmlPartMatch ? htmlPartMatch[1] : rawUtf8;
    if (/Content-Transfer-Encoding:\s*quoted-printable/i.test(rawUtf8.slice(0, 3000))) {
      htmlChunk = htmlChunk
        .replace(/=\r?\n/g, '')
        .replace(/=([0-9A-F]{2})/gi, (_, hex) => `%${hex}`);
      try {
        htmlChunk = decodeURIComponent(htmlChunk);
      } catch {
        // fallback if partial byte sequences exist
      }
    }
    return htmlToStructuredText(htmlChunk);
  }
  return htmlToStructuredText(rawUtf8);
}

function extractWordXmlParagraphs(xml: string): string {
  const withStructure = xml
    .replace(/<w:tab\s*\/>/gi, ' ')
    .replace(/<w:br[^>]*\/>/gi, '\n')
    .replace(/<\/w:p>/gi, '\n')
    .replace(/<\/w:tc>/gi, ' | ')
    .replace(/<\/w:tr>/gi, '\n')
    .replace(/<w:tbl\b[^>]*>/gi, '\n[BẢNG BIỂU]\n')
    .replace(/<\/w:tbl>/gi, '\n[/BẢNG BIỂU]\n')
    .replace(/<[^>]+>/g, '');

  return decodeXmlEntities(withStructure)
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter((line) => line && line !== '|')
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

async function extractDocxTextEnhanced(buffer: Buffer): Promise<string> {
  const [rawResult, htmlResult] = await Promise.all([
    mammoth.extractRawText({ buffer }),
    mammoth.convertToHtml(
      { buffer },
      { convertImage: mammoth.images.imgElement(async () => ({ src: '' })) }
    ),
  ]);

  const rawText = (rawResult.value || '').trim();
  const structuredText = htmlToStructuredText(htmlResult.value || '');
  let baseText = structuredText.length > rawText.length * 0.7 ? structuredText : rawText;

  // Supplement with Word headers & textboxes (w:txbxContent) that mammoth often skips
  try {
    const zip = await JSZip.loadAsync(buffer);
    const headerNames = Object.keys(zip.files)
      .filter((name) => /^word\/header\d*\.xml$/i.test(name))
      .sort();

    const headerSnippets: string[] = [];
    for (const hName of headerNames) {
      const hXml = await zip.files[hName].async('text');
      const hText = extractWordXmlParagraphs(hXml);
      if (hText && hText.length > 3 && !baseText.includes(hText.slice(0, 40))) {
        headerSnippets.push(hText);
      }
    }

    const docFile = zip.file('word/document.xml');
    const textboxSnippets: string[] = [];
    if (docFile) {
      const docXml = await docFile.async('text');
      const txbxMatches = docXml.match(/<w:txbxContent[\s\S]*?<\/w:txbxContent>/gi) || [];
      for (const box of txbxMatches) {
        const boxText = extractWordXmlParagraphs(box);
        if (boxText && boxText.length >= 6 && !baseText.includes(boxText.slice(0, Math.min(35, boxText.length)))) {
          textboxSnippets.push(boxText);
        }
      }
      if (!baseText || baseText.replace(/\s+/g, '').length < 20) {
        const fullXmlFallback = extractWordXmlParagraphs(docXml);
        if (fullXmlFallback.length > baseText.length) {
          baseText = fullXmlFallback;
        }
      }
    }

    const parts: string[] = [];
    if (headerSnippets.length > 0) {
      parts.push(`[TIÊU ĐỀ ĐẦU TRANG]\n${headerSnippets.join('\n')}`);
    }
    if (baseText) {
      parts.push(baseText);
    }
    if (textboxSnippets.length > 0) {
      parts.push(`[HỘP VĂN BẢN BỔ SUNG]\n${textboxSnippets.join('\n')}`);
    }
    return parts.join('\n\n').trim();
  } catch {
    return baseText.trim();
  }
}

function formatExcelCellValue(val: ExcelJS.CellValue): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
    return String(val).trim();
  }
  if (val instanceof Date) {
    return val.toLocaleDateString('vi-VN');
  }
  if (typeof val === 'object') {
    if ('richText' in val && Array.isArray(val.richText)) {
      return val.richText.map((r) => r.text || '').join('').trim();
    }
    if ('result' in val && val.result !== undefined) {
      return formatExcelCellValue(val.result as ExcelJS.CellValue);
    }
    if ('text' in val && typeof val.text === 'string') {
      return val.text.trim();
    }
    if ('error' in val) {
      return '';
    }
  }
  return String(val).trim();
}

async function extractXlsxText(buffer: Buffer): Promise<string> {
  const workbook = new ExcelJS.Workbook();
  const loadData = new Uint8Array(buffer) as unknown as Parameters<typeof workbook.xlsx.load>[0];
  await workbook.xlsx.load(loadData);

  const sheetBlocks: string[] = [];
  for (const worksheet of workbook.worksheets) {
    const rowLines: string[] = [];
    const maxCols = Math.max(1, worksheet.actualColumnCount || worksheet.columnCount || 1);
    worksheet.eachRow({ includeEmpty: false }, (row) => {
      const cells: string[] = [];
      for (let c = 1; c <= maxCols; c++) {
        const cell = row.getCell(c);
        const raw = formatExcelCellValue(cell.value);
        cells.push(raw.replace(/\s*\n\s*/g, ' ').replace(/\|/g, '/'));
      }
      while (cells.length > 0 && cells[cells.length - 1] === '') {
        cells.pop();
      }
      if (cells.some((c) => c !== '')) {
        rowLines.push(`| ${cells.join(' | ')} |`);
      }
    });
    if (rowLines.length > 0) {
      sheetBlocks.push(`[BẢNG BIỂU - Sheet: ${worksheet.name}]\n${rowLines.join('\n')}\n[/BẢNG BIỂU]`);
    }
  }

  return sheetBlocks.join('\n\n').trim();
}

function sniffBufferKind(buffer: Buffer): 'zip' | 'pdf' | 'ole2' | 'html' | 'wordxml' | 'unknown' {
  if (buffer.length >= 4 && buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04) {
    return 'zip';
  }
  if (buffer.length >= 5 && buffer.subarray(0, 5).toString('ascii') === '%PDF-') {
    return 'pdf';
  }
  if (
    buffer.length >= 8 &&
    buffer[0] === 0xd0 &&
    buffer[1] === 0xcf &&
    buffer[2] === 0x11 &&
    buffer[3] === 0xe0
  ) {
    return 'ole2';
  }
  const head = buffer.subarray(0, Math.min(buffer.length, 2048)).toString('utf8').trimStart().toLowerCase();
  if (
    head.includes('<w:document') ||
    head.includes('<w:worddocument') ||
    head.includes('schemas.microsoft.com/office/word')
  ) {
    return 'wordxml';
  }
  if (
    head.startsWith('<!doctype') ||
    head.startsWith('<html') ||
    head.includes('<html') ||
    head.includes('<table') ||
    head.startsWith('mime-version:') ||
    head.includes('content-type: text/html')
  ) {
    return 'html';
  }
  return 'unknown';
}

// 1. Extract real text and structure from DOCX / PDF / XLSX (including disguised .doc HTML/XML/ZIP)
app.post('/api/documents/extract', uploadSingleFile, async (req, res) => {
  try {
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'Không tìm thấy tệp tải lên.' });
      return;
    }

    const fileName = decodeOriginalFilename(
      file.originalname,
      typeof req.body?.originalName === 'string' ? req.body.originalName : undefined
    );
    const ext = path.extname(fileName).toLowerCase();
    const sniffed = sniffBufferKind(file.buffer);

    if (ext === '.txt' || ext === '.md') {
      const txt = file.buffer.toString('utf8').replace(/\r\n/g, '\n').trim();
      if (txt.replace(/\s+/g, '').length < 20) {
        res.status(422).json({ error: `Tệp văn bản "${fileName}" bị trống hoặc quá ngắn.` });
        return;
      }
      res.json({
        fileName,
        fileType: 'txt',
        sizeBytes: file.size,
        rawText: txt,
      });
      return;
    }

    if (ext === '.doc') {
      if (sniffed === 'zip') {
        const docxText = await extractDocxTextEnhanced(file.buffer);
        if (docxText.replace(/\s+/g, '').length >= 20) {
          res.json({
            fileName,
            fileType: 'docx',
            sizeBytes: file.size,
            rawText: docxText,
          });
          return;
        }
      } else if (sniffed === 'html') {
        const htmlText = decodeMhtmlOrHtmlBuffer(file.buffer);
        if (htmlText.replace(/\s+/g, '').length >= 20) {
          res.json({
            fileName,
            fileType: 'docx',
            sizeBytes: file.size,
            rawText: htmlText,
          });
          return;
        }
      } else if (sniffed === 'wordxml') {
        const xmlText = extractWordXmlParagraphs(file.buffer.toString('utf8'));
        if (xmlText.replace(/\s+/g, '').length >= 20) {
          res.json({
            fileName,
            fileType: 'docx',
            sizeBytes: file.size,
            rawText: xmlText,
          });
          return;
        }
      }
      res.status(400).json({
        error: `Tệp Word định dạng nhị phân cũ (.doc) "${fileName}" chưa hỗ trợ đọc trực tiếp. Vui lòng mở tệp trong Word và chọn Save As -> .docx hoặc .pdf rồi tải lên lại.`,
      });
      return;
    }

    if (ext === '.xls') {
      if (sniffed === 'zip') {
        const xlsxText = await extractXlsxText(file.buffer);
        if (xlsxText.replace(/\s+/g, '').length >= 15) {
          res.json({
            fileName,
            fileType: 'xlsx',
            sizeBytes: file.size,
            rawText: xlsxText,
          });
          return;
        }
      } else if (sniffed === 'html') {
        const htmlText = decodeMhtmlOrHtmlBuffer(file.buffer);
        if (htmlText.replace(/\s+/g, '').length >= 15) {
          res.json({
            fileName,
            fileType: 'xlsx',
            sizeBytes: file.size,
            rawText: htmlText,
          });
          return;
        }
      }
      res.status(400).json({
        error: `Tệp Excel định dạng cũ (.xls) "${fileName}" chưa hỗ trợ đọc trực tiếp. Vui lòng mở tệp trong Excel và chọn Save As -> .xlsx hoặc .pdf rồi tải lên lại.`,
      });
      return;
    }

    if (ext !== '.docx' && ext !== '.pdf' && ext !== '.xlsx') {
      res.status(400).json({
        error: 'Định dạng không hỗ trợ. Vui lòng tải lên tệp Word (.docx), PDF (.pdf) hoặc Excel (.xlsx).',
      });
      return;
    }

    if (ext === '.xlsx') {
      const xlsxText = sniffed === 'html'
        ? decodeMhtmlOrHtmlBuffer(file.buffer)
        : await extractXlsxText(file.buffer);
      if (!xlsxText || xlsxText.replace(/\s+/g, '').length < 15) {
        res.status(422).json({
          error: `Tệp Excel "${fileName}" không có dữ liệu bảng biểu hoặc bị trống.`,
        });
        return;
      }

      res.json({
        fileName,
        fileType: 'xlsx',
        sizeBytes: file.size,
        rawText: xlsxText,
      });
      return;
    }

    if (ext === '.docx') {
      let finalText = '';
      if (sniffed === 'html') {
        finalText = decodeMhtmlOrHtmlBuffer(file.buffer);
      } else if (sniffed === 'wordxml') {
        finalText = extractWordXmlParagraphs(file.buffer.toString('utf8'));
      } else {
        finalText = await extractDocxTextEnhanced(file.buffer);
      }

      if (!finalText || finalText.replace(/\s+/g, '').length < 20) {
        res.status(422).json({
          error: `Tệp "${fileName}" không có nội dung văn bản hoặc bị lỗi cấu trúc DOCX.`,
        });
        return;
      }

      res.json({
        fileName,
        fileType: 'docx',
        sizeBytes: file.size,
        rawText: finalText,
      });
      return;
    }

    // PDF extraction
    const { text, pageCount } = await extractPdfText(file.buffer);
    const meaningfulChars = text.replace(/--- Trang \d+ ---/g, '').replace(/\s+/g, '').length;

    if (meaningfulChars < 30) {
      res.status(422).json({
        error: `Tệp PDF "${fileName}" không đọc được nội dung chữ (có thể là PDF dạng ảnh scan chưa OCR hoặc bị khóa). Vui lòng dùng tệp DOCX hoặc PDF có lớp văn bản.`,
      });
      return;
    }

    res.json({
      fileName,
      fileType: 'pdf',
      sizeBytes: file.size,
      rawText: text,
      pageCount,
    });
  } catch (err: unknown) {
    console.error('Extract error:', err);
    const message = err instanceof Error ? err.message : 'Lỗi không xác định khi đọc tệp.';
    res.status(500).json({
      error: `Không thể đọc nội dung tệp tải lên (${message}). Vui lòng kiểm tra lại tệp không bị hỏng hoặc mật khẩu.`,
    });
  }
});

// 2. Analyze Teaching Plan (Kế hoạch giảng dạy) — also exposed at /api/analyze/teaching-plan
const handleAnalyzeTeachingPlan: express.RequestHandler = async (req, res) => {
  try {
    const {
      curriculumText,
      referenceTexts,
      referenceOutlines,
      sourceDocId,
      sourceFileName,
    } = req.body as {
      curriculumText: string;
      referenceTexts?: { fileName: string; text: string }[];
      referenceOutlines?: ParsedReferenceOutline[];
      sourceDocId?: string;
      sourceFileName?: string;
    };

    if (!curriculumText || curriculumText.trim().length < 20) {
      res.status(400).json({ error: 'Nội dung kế hoạch giảng dạy quá ngắn hoặc chưa được tải lên.' });
      return;
    }

    const ai = getAiClient();
    const truncatedCurriculum = curriculumText.slice(0, 95000);
    const outlinesDigest = (referenceOutlines || [])
      .map((ro) => {
        const topicLines = (ro.topics || [])
          .map(
            (t) =>
              `- ${t.lessonLabel}: [${t.mainHeadings.join(' ; ')}]${t.detailsSummary ? ` -> ${t.detailsSummary}` : ''}`
          )
          .join('\n');
        return `[ĐỀ CƯƠNG ĐÃ PHÂN TÍCH: ${ro.documentTitle || ro.fileName}]\n${topicLines}`;
      })
      .join('\n\n');

    const rawRefsSnippet = (referenceTexts || [])
      .map((r) => `[Tài liệu tham khảo / Đề cương: ${r.fileName}]\n${r.text.slice(0, 50000)}`)
      .join('\n\n');

    const refsSnippet = [outlinesDigest, rawRefsSnippet].filter(Boolean).join('\n\n').slice(0, 105000);

    const prompt = `Bạn là chuyên gia quản lý đào tạo trình độ Cao đẳng và Trung cấp nghề tại Việt Nam (theo quy định của Tổng cục Giáo dục nghề nghiệp / Bộ Lao động - Thương binh và Xã hội).

Hãy đọc kỹ nội dung **KẾ HOẠCH GIẢNG DẠY** (lịch trình giảng dạy chi tiết từng buổi / bài học của môn học hoặc mô đun) dưới đây và trích xuất chính xác toàn bộ cấu trúc:
- Tên môn học / mô đun (courseName)
- Mã môn học / mô đun (courseCode, nếu không có thì để "Chưa rõ")
- Trình độ đào tạo (level: ví dụ "Cao đẳng", "Trung cấp", hoặc "Cao đẳng / Trung cấp")
- Tổng số giờ GIẢNG DẠY TRỰC TIẾP (totalHours = theoryHours + practiceHours), tổng số giờ lý thuyết (theoryHours), tổng số giờ thực hành/thảo luận/thí nghiệm/kiểm tra trên lớp (practiceHours)
- Danh sách tất cả các CHƯƠNG (chapters) và từng BÀI HỌC / BUỔI HỌC (lessons) có giờ giảng dạy trực tiếp theo đúng thứ tự trong Kế hoạch giảng dạy.

QUY TẮC BẮT BUỘC KHI ĐỌC KẾ HOẠCH GIẢNG DẠY:
1. BẮT BUỘC TÁCH RIÊNG TIẾT LÝ THUYẾT VÀ TIẾT THỰC HÀNH (QUAN TRỌNG NHẤT):
   - Mỗi mục \`lesson\` trong danh sách trích xuất CHỈ ĐƯỢC THUỘC MỘT LOẠI DUY NHẤT: hoặc là **buổi Lý thuyết** (\`theoryHours > 0, practiceHours = 0\`) hoặc là **buổi Thực hành** (\`theoryHours = 0, practiceHours > 0\`).
   - Nếu trong Kế hoạch giảng dạy, cùng một bài/chủ đề ĐÃ tách thành **nhiều dòng/buổi riêng** (1 dòng Lý thuyết và 1 dòng Thực hành), giữ tách riêng đúng từng buổi đó.
   - Nếu một dòng trong Kế hoạch giảng dạy ghi **CẢ** số tiết Lý thuyết lẫn số tiết Thực hành trên cùng một dòng (\`theoryHours > 0\` VÀ \`practiceHours > 0\`), **BẮT BUỘC TÁCH DÒNG ĐÓ THÀNH 2 PHẦN TỬ \`lesson\` RIÊNG BIỆT NỐI TIẾP NHAU**:
     * Phần tử 1 (Lý thuyết): đặt \`title\` có gắn rõ \`(Lý thuyết)\` ở cuối (VD: \`"Bài 1: Tổng quan về mạng máy tính (Lý thuyết)"\`), \`theoryHours = số tiết LT\`, \`practiceHours = 0\`, \`hours = theoryHours\`. Trong \`objectives\` và \`summary\`, CHỈ ghi mục tiêu kiến thức và các đề mục/nội dung lý thuyết (đối chiếu Đề cương bài giảng nếu có).
     * Phần tử 2 (Thực hành): đặt \`title\` có gắn rõ \`(Thực hành)\` ở cuối (VD: \`"Bài 1: Tổng quan về mạng máy tính (Thực hành)"\`), \`theoryHours = 0\`, \`practiceHours = số tiết TH\`, \`hours = practiceHours\`. Trong \`objectives\` và \`summary\`, CHỈ ghi mục tiêu kỹ năng thực hành, bài tập thực hành và quy trình thao tác kỹ thuật tương ứng của bài đó.
   - Với mọi bài chỉ có Lý thuyết (\`theoryHours > 0, practiceHours = 0\`), đặt tên kết thúc bằng \`(Lý thuyết)\`; với mọi bài chỉ có Thực hành (\`theoryHours = 0, practiceHours > 0\`), đặt tên kết thúc bằng \`(Thực hành)\` để đồng bộ phân loại ghép mẫu giáo án Lý thuyết (45 phút/tiết) và Thực hành (60 phút/tiết).
   - Đánh số \`order\` liên tục \`1, 2, 3...\` theo đúng thứ tự các buổi giảng dạy (vẫn giữ nguyên số bài gốc ở đầu chuỗi \`title\`, VD: \`Bài 1: ... (Lý thuyết)\`, \`Bài 1: ... (Thực hành)\`).
2. QUY TẮC KHÔNG TÍNH GIỜ TỰ HỌC (BẮT BUỘC):
   - Tiết/giờ **Tự học** (hoặc Tự nghiên cứu / Đọc tài liệu ở nhà) **TUYỆT ĐỐI KHÔNG** tính vào thời gian giảng dạy môn học!
   - Với môn học, mỗi chương và từng bài/buổi học: CHỈ lấy số tiết/giờ **Lý thuyết (theoryHours)** và **Thực hành / Thảo luận / Thí nghiệm / Kiểm tra trên lớp (practiceHours)**.
   - BẮT BUỘC đặt \`hours = theoryHours + practiceHours\`, \`chapter.totalHours\` = tổng \`hours\` giảng dạy của các bài trong chương, và \`totalHours\` của môn = tổng \`theoryHours + practiceHours\` toàn môn (KHÔNG cộng cột Tự học!).
   - Nếu trong bảng Kế hoạch giảng dạy có dòng chỉ dành cho **Tự học** (\`theoryHours = 0\` và \`practiceHours = 0\`), KHÔNG đưa thành bài cần soạn giáo án.
   - Nếu một dòng không ghi rõ cột LT/TH riêng mà chỉ ghi tổng số tiết và loại hình (LT hoặc TH/BT/Kiểm tra), hãy điền đúng vào \`theoryHours\` hoặc \`practiceHours\` tương ứng.
3. Mục tiêu bài học (objectives): lấy từ Kế hoạch giảng dạy hoặc đối chiếu Tài liệu tham khảo / Đề cương nếu có; tách rõ mục tiêu kiến thức cho buổi Lý thuyết và mục tiêu kỹ năng/thao tác cho buổi Thực hành.
4. Trường tóm tắt nội dung (summary): RÀ SOÁT CẨN THẬN cả Kế hoạch giảng dạy VÀ Tài liệu tham khảo / Đề cương bài giảng (nếu có):
   - Với buổi **Lý thuyết**: liệt kê ĐẦY ĐỦ và LẦN LƯỢT từng đề mục kiến thức lý thuyết với ĐÚNG KÝ HIỆU và ĐÚNG TÊN NGUYÊN VĂN (ví dụ: "1. ...; 1.1. ...; 1.2. ...; 2. ...").
   - Với buổi **Thực hành**: liệt kê rõ các nội dung/bài tập thực hành, quy trình thao tác trên thiết bị/phần mềm và yêu cầu kỹ thuật/an toàn tương ứng của bài.
5. Nếu Kế hoạch giảng dạy liệt kê các buổi/bài theo tuần mà không chia thành "Chương" rõ ràng, hãy nhóm thành 1 chương tổng hợp (hoặc theo từng phần lớn) để hiển thị mạch lạc và đánh số \`order\` liên tục 1, 2, 3... theo đúng thứ tự giảng dạy.

Tên tệp gốc: ${sourceFileName || 'Chưa rõ'}
NỘI DUNG KẾ HOẠCH GIẢNG DẠY:
${truncatedCurriculum}

${refsSnippet ? `TÀI LIỆU THAM KHẢO / ĐỀ CƯƠNG BÀI GIẢNG BỔ SUNG:\n${refsSnippet}` : ''}`;

    const response = await generateContentWithModelFallback(ai, {
      contents: prompt,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            courseName: { type: Type.STRING },
            courseCode: { type: Type.STRING },
            level: { type: Type.STRING },
            totalHours: { type: Type.NUMBER },
            theoryHours: { type: Type.NUMBER },
            practiceHours: { type: Type.NUMBER },
            chapters: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  order: { type: Type.INTEGER },
                  title: { type: Type.STRING },
                  totalHours: { type: Type.NUMBER },
                  lessons: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        order: { type: Type.INTEGER },
                        title: { type: Type.STRING },
                        hours: { type: Type.NUMBER },
                        theoryHours: { type: Type.NUMBER },
                        practiceHours: { type: Type.NUMBER },
                        objectives: { type: Type.STRING },
                        summary: { type: Type.STRING },
                      },
                      required: ['order', 'title', 'hours', 'objectives', 'summary'],
                    },
                  },
                },
                required: ['order', 'title', 'totalHours', 'lessons'],
              },
            },
          },
          required: ['courseName', 'courseCode', 'level', 'totalHours', 'chapters'],
        },
      },
    });

    const parsed = safeParseAiJson<Record<string, unknown>>(response.text);
    const now = new Date().toISOString();
    const isSelfStudyOnlyTitle = (t: string) =>
      /^\s*(?:tự\s*học|tự\s*nghiên\s*cứu|ôn\s*tập\s*tự\s*học|giờ\s*tự\s*học)\b/i.test(t || '');

    const parsedCourseTheory = Math.max(0, Number(parsed.theoryHours) || 0);
    const parsedCoursePractice = Math.max(0, Number(parsed.practiceHours) || 0);
    const nowMs = Date.now();
    let globalLessonSeq = 1;

    const rawChapters: Record<string, unknown>[] = Array.isArray(parsed.chapters)
      ? (parsed.chapters as Record<string, unknown>[])
      : [];
    const normalizedChapters: ChapterItem[] = rawChapters
      .map((ch, cIdx): ChapterItem => {
        const rawLessons: Record<string, unknown>[] = Array.isArray(ch.lessons)
          ? (ch.lessons as Record<string, unknown>[])
          : [];
        const lessons: LessonItem[] = [];

        rawLessons.forEach((ls, lIdx) => {
          const rawTitle = String(ls.title || `Bài ${lIdx + 1}`).trim();
          if (isSelfStudyOnlyTitle(rawTitle)) {
            return;
          }

          let th =
            ls.theoryHours !== undefined ? Math.max(0, Number(ls.theoryHours) || 0) : undefined;
          let pr =
            ls.practiceHours !== undefined
              ? Math.max(0, Number(ls.practiceHours) || 0)
              : undefined;

          if (th !== undefined && pr !== undefined && th + pr <= 0) {
            return;
          }

          const rawHours = Math.max(0, Number(ls.hours) || 0);
          if (th === undefined && pr === undefined) {
            if (rawHours <= 0) return;
            const inferredPractice =
              isPracticeLessonTitle(rawTitle) ||
              (parsedCourseTheory === 0 && parsedCoursePractice > 0);
            th = inferredPractice ? 0 : rawHours;
            pr = inferredPractice ? rawHours : 0;
          } else {
            th = th ?? 0;
            pr = pr ?? 0;
          }

          if (th + pr <= 0) {
            return;
          }

          const baseObjectives = String(ls.objectives || '').trim();
          const baseSummary = String(ls.summary || '').trim();

          // Always split combined Theory + Practice rows into two distinct lesson sessions
          if (th > 0 && pr > 0) {
            const theorySeq = globalLessonSeq++;
            lessons.push({
              id: `ls_${cIdx + 1}_${lessons.length + 1}_${nowMs}_${theorySeq}`,
              order: theorySeq,
              title: appendLessonKindSuffix(rawTitle, 'theory'),
              hours: Number(th.toFixed(2)),
              theoryHours: Number(th.toFixed(2)),
              practiceHours: 0,
              objectives:
                baseObjectives ||
                'Trình bày, phân tích được kiến thức lý thuyết trọng tâm của bài học.',
              summary: baseSummary || rawTitle,
            });

            const practiceSeq = globalLessonSeq++;
            lessons.push({
              id: `ls_${cIdx + 1}_${lessons.length + 1}_${nowMs}_${practiceSeq}`,
              order: practiceSeq,
              title: appendLessonKindSuffix(rawTitle, 'practice'),
              hours: Number(pr.toFixed(2)),
              theoryHours: 0,
              practiceHours: Number(pr.toFixed(2)),
              objectives: baseObjectives
                ? `Thực hành, vận dụng thành thạo kỹ năng nghề nghiệp: ${baseObjectives}`
                : 'Thực hiện đúng quy trình thao tác kỹ thuật, vận dụng thiết bị/phần mềm và đảm bảo an toàn thực hành.',
              summary: baseSummary
                ? `Thực hành bài tập, quy trình thao tác kỹ thuật gắn với nội dung: ${baseSummary}`
                : `Thực hành vận dụng kỹ năng theo nội dung ${rawTitle}`,
            });
            return;
          }

          const seq = globalLessonSeq++;
          const isPracticeOnly = pr > 0 && th === 0;
          lessons.push({
            id: `ls_${cIdx + 1}_${lessons.length + 1}_${nowMs}_${seq}`,
            order: seq,
            title: appendLessonKindSuffix(rawTitle, isPracticeOnly ? 'practice' : 'theory'),
            hours: Number((th + pr).toFixed(2)),
            theoryHours: Number(th.toFixed(2)),
            practiceHours: Number(pr.toFixed(2)),
            objectives: baseObjectives,
            summary: baseSummary,
          });
        });

        const chapterTeachingSum = Number(
          lessons.reduce((sum, l) => sum + (l.hours || 0), 0).toFixed(2)
        );
        return {
          id: `ch_${cIdx + 1}_${nowMs}`,
          order: Number(ch.order) || cIdx + 1,
          title: String(ch.title || `Chương ${cIdx + 1}`),
          totalHours: chapterTeachingSum > 0 ? chapterTeachingSum : Math.max(0, Number(ch.totalHours) || 0),
          lessons,
        };
      })
      .filter((ch) => ch.lessons.length > 0);

    if (normalizedChapters.length === 0) {
      res.status(422).json({
        error: `Không nhận diện được các buổi/bài giảng dạy có giờ Lý thuyết hoặc Thực hành trong tệp "${sourceFileName || 'Kế hoạch giảng dạy'}". Vui lòng kiểm tra lại nội dung bảng lịch trình hoặc chọn tệp đúng chuẩn.`,
      });
      return;
    }

    const sumCourseTeaching = Number(
      normalizedChapters.reduce((sum, ch) => sum + ch.totalHours, 0).toFixed(2)
    );
    const hasLessonSplit = normalizedChapters.some((ch) =>
      ch.lessons.some((l) => l.theoryHours !== undefined || l.practiceHours !== undefined)
    );
    const sumCourseTheory = Number(
      normalizedChapters
        .reduce((s, ch) => s + ch.lessons.reduce((a, l) => a + (l.theoryHours ?? 0), 0), 0)
        .toFixed(2)
    );
    const sumCoursePractice = Number(
      normalizedChapters
        .reduce((s, ch) => s + ch.lessons.reduce((a, l) => a + (l.practiceHours ?? 0), 0), 0)
        .toFixed(2)
    );

    const curriculum: ParsedCurriculum = {
      id: `curr_${Date.now()}`,
      courseName: String(parsed.courseName || 'Môn học chưa rõ tên'),
      courseCode: String(parsed.courseCode || 'Chưa rõ'),
      level: String(parsed.level || 'Cao đẳng / Trung cấp'),
      totalHours: sumCourseTeaching > 0 ? sumCourseTeaching : Math.max(0, Number(parsed.totalHours) || 0),
      theoryHours: hasLessonSplit ? sumCourseTheory : Math.max(0, Number(parsed.theoryHours) || 0),
      practiceHours: hasLessonSplit ? sumCoursePractice : Math.max(0, Number(parsed.practiceHours) || 0),
      chapters: normalizedChapters,
      sourceDocId,
      sourceFileName,
      updatedAt: now,
    };

    res.json({ curriculum });
  } catch (err: unknown) {
    console.error('Analyze teaching plan error:', err);
    const { status, message } = formatAiError(err);
    res.status(status).json({ error: message });
  }
};

app.post('/api/analyze/teaching-plan', handleAnalyzeTeachingPlan);
app.post('/api/analyze/curriculum', handleAnalyzeTeachingPlan);

// 3. Analyze Lesson Plan Template
app.post('/api/analyze/template', async (req, res) => {
  try {
    const { templateText, sourceDocId, sourceFileName } = req.body as {
      templateText: string;
      sourceDocId?: string;
      sourceFileName?: string;
    };

    if (!templateText || templateText.trim().length < 20) {
      res.status(400).json({ error: 'Nội dung mẫu giáo án quá ngắn hoặc chưa được tải lên.' });
      return;
    }

    const ai = getAiClient();
    const prompt = `Bạn là chuyên gia phân tích cấu trúc biểu mẫu giáo án chuẩn của các trường Cao đẳng và Trung cấp tại Việt Nam (như mẫu theo Thông tư 04/2017/TT-BLĐTBXH hoặc mẫu riêng của nhà trường).

Hãy đọc kỹ Tên tệp gốc và NỘI DUNG MẪU GIÁO ÁN dưới đây (các thẻ [BẢNG BIỂU]...[/BẢNG BIỂU] biểu thị bảng trong Word) và trích xuất chính xác 100% cấu trúc biểu mẫu:
1. templateName: Tên loại mẫu giáo án, BẮT BUỘC phân biệt rõ nếu là mẫu Lý thuyết, Thực hành hay Tích hợp (VD: "Mẫu giáo án lý thuyết", "Mẫu giáo án thực hành", "Mẫu giáo án tích hợp" — đối chiếu kỹ cả tiêu đề bên trong tài liệu lẫn tên tệp gốc "${sourceFileName || 'Chưa rõ'}").
2. institutionHeader: Tiêu đề cơ quan/biểu mẫu phía trên cùng nếu có (VD: "TRƯỜNG CAO ĐẲNG... / KHOA...").
3. headerFields: Danh sách các trường thông tin hành chính ở đầu giáo án (VD: ["Giáo án số", "Tên bài", "Thời gian thực hiện", "Lớp", "Ngày thực hiện", "Họ và tên giáo viên"]).
4. sections: Danh sách TẤT CẢ các đề mục chính trong mẫu giáo án theo ĐÚNG THỨ TỰ và ĐÚNG TÊN ĐỀ MỤC nguyên bản trong mẫu!
   Với mỗi đề mục:
   - order: Số thứ tự (1, 2, 3...)
   - title: Tên đề mục GIỮ NGUYÊN CHÍNH XÁC từng chữ, chữ hoa/thường và số La Mã/số thứ tự như trong mẫu (ví dụ: "I. MỤC TIÊU CỦA BÀI", "II. ĐỒ DÙNG VÀ TRANG THIẾT BỊ DẠY HỌC", "V. THỰC HIỆN BÀI HỌC").
   - type:
     * "table" nếu đề mục này trình bày dưới dạng bảng (ví dụ bảng thực hiện bài học gồm các cột TT, Nội dung, Hoạt động của GV, Hoạt động của HS, Thời gian; hoặc bảng đồ dùng thiết bị; hoặc bảng rút kinh nghiệm).
     * "list" nếu đề mục trình bày dạng gạch đầu dòng các ý.
     * "text" nếu đề mục trình bày dạng đoạn văn ngắn.
   - columns: BẮT BUỘC điền mảng tên các cột CHÍNH XÁC theo mẫu nếu type = "table". Nếu không phải bảng thì để mảng rỗng [].
   - guidance: Mô tả ngắn gọn nội dung cần viết trong đề mục này dựa theo gợi ý/chú thích trong mẫu giáo án.

LƯU Ý CỰC KỲ QUAN TRỌNG: Không được tự ý bỏ bớt, thêm mới, gộp hoặc đổi tên các đề mục và tên cột bảng biểu của mẫu gốc!

Tên tệp gốc: ${sourceFileName || 'Chưa rõ'}
NỘI DUNG MẪU GIÁO ÁN:
${templateText.slice(0, 60000)}`;

    const response = await generateContentWithModelFallback(ai, {
      contents: prompt,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            templateName: { type: Type.STRING },
            institutionHeader: { type: Type.STRING },
            headerFields: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
            sections: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  order: { type: Type.INTEGER },
                  title: { type: Type.STRING },
                  type: { type: Type.STRING },
                  columns: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                  guidance: { type: Type.STRING },
                },
                required: ['order', 'title', 'type', 'columns', 'guidance'],
              },
            },
          },
          required: ['templateName', 'headerFields', 'sections'],
        },
      },
    });

    const parsed = safeParseAiJson<Record<string, unknown>>(response.text);
    const now = new Date().toISOString();
    let normalizedTemplateName = String(parsed.templateName || '').trim() || 'Mẫu giáo án chuẩn';
    const aiKind = detectTemplateKind({ templateName: normalizedTemplateName, sourceFileName: '' });
    const fileKind = detectTemplateKind({ templateName: '', sourceFileName: sourceFileName || '' });
    const headerKind = detectTemplateKind({
      templateName: templateText.slice(0, 1500),
      sourceFileName: '',
    });
    const authoritativeKind =
      fileKind !== 'unknown' ? fileKind : headerKind !== 'unknown' ? headerKind : aiKind;

    if (authoritativeKind !== 'unknown' && aiKind !== authoritativeKind) {
      normalizedTemplateName =
        authoritativeKind === 'theory'
          ? 'Mẫu giáo án lý thuyết'
          : authoritativeKind === 'practice'
            ? 'Mẫu giáo án thực hành'
            : 'Mẫu giáo án tích hợp';
    }

    const parsedSections: TemplateSection[] = (Array.isArray(parsed.sections) ? parsed.sections : []).map(
      (sec: Record<string, unknown>, idx: number): TemplateSection => {
        const rawType = String(sec.type || 'text');
        const safeType: TemplateSection['type'] =
          rawType === 'table' || rawType === 'list' || rawType === 'text' ? rawType : 'text';
        const cols = Array.isArray(sec.columns) ? sec.columns.map(String).filter(Boolean) : [];
        const finalType: TemplateSection['type'] =
          safeType === 'table' && cols.length === 0 ? 'text' : safeType;
        return {
          id: `sec_${idx + 1}_${Date.now()}`,
          order: Number(sec.order) || idx + 1,
          title: String(sec.title || `Mục ${idx + 1}`),
          type: finalType,
          columns: cols,
          guidance: String(sec.guidance || ''),
        };
      }
    );

    if (parsedSections.length === 0) {
      res.status(422).json({
        error: `Không nhận diện được các đề mục trong mẫu giáo án "${sourceFileName || 'Mẫu giáo án'}". Vui lòng kiểm tra lại tệp mẫu.`,
      });
      return;
    }

    const template: ParsedTemplate = {
      id: `tpl_${Date.now()}`,
      templateName: normalizedTemplateName,
      institutionHeader: String(parsed.institutionHeader || ''),
      headerFields:
        Array.isArray(parsed.headerFields) && parsed.headerFields.length > 0
          ? parsed.headerFields.map(String)
          : ['Giáo án số', 'Tên bài', 'Thời gian thực hiện', 'Lớp', 'Ngày thực hiện', 'Giáo viên'],
      sections: parsedSections,
      sourceDocId,
      sourceFileName,
      updatedAt: now,
    };

    res.json({ template });
  } catch (err: unknown) {
    console.error('Analyze template error:', err);
    const { status, message } = formatAiError(err);
    res.status(status).json({ error: message });
  }
});

// 3b. Analyze Reference / Lecture Outline Document (Đề cương & Tài liệu tham khảo)
app.post('/api/analyze/reference', async (req, res) => {
  try {
    const { referenceText, sourceDocId, sourceFileName } = req.body as {
      referenceText: string;
      sourceDocId?: string;
      sourceFileName?: string;
    };

    if (!referenceText || referenceText.trim().length < 20) {
      res.status(400).json({ error: 'Nội dung đề cương / tài liệu tham khảo quá ngắn hoặc chưa được tải lên.' });
      return;
    }

    const ai = getAiClient();
    const prompt = `Bạn là chuyên gia phân tích Đề cương bài giảng, Giáo trình và Tài liệu tham khảo trình độ Cao đẳng / Trung cấp nghề tại Việt Nam.

Hãy đọc kỹ nội dung TÀI LIỆU ĐỀ CƯƠNG / GIÁO TRÌNH dưới đây và trích xuất CHÍNH XÁC cấu trúc từng Bài / Chương và toàn bộ hệ thống Đề mục lớn, Mục con nguyên bản của tài liệu để làm căn cứ đối chiếu khi soạn giáo án:
1. documentTitle: Tên tài liệu / Đề cương bài giảng / Giáo trình (VD: "Đề cương bài giảng Mạng máy tính").
2. summary: Tóm tắt ngắn gọn phạm vi kiến thức/kỹ năng chính của tài liệu (2-3 câu).
3. topics: Danh sách các Bài học / Chương / Chủ đề lớn theo đúng thứ tự trong tài liệu. Với mỗi phần tử:
   - order: Số thứ tự (1, 2, 3...)
   - lessonLabel: Tên bài / chương theo nguyên văn trong tài liệu (VD: "Bài 1: Tổng quan về mạng máy tính" hoặc "Chương 1: ...").
   - mainHeadings: Mảng liệt kê ĐẦY ĐỦ và LẦN LƯỢT từng mục lớn và toàn bộ mục con thuộc bài đó với ĐÚNG KÝ HIỆU GỐC và ĐÚNG TÊN NGUYÊN VĂN (VD: ["1. Một số khái niệm về mạng máy tính", "1.1. Định nghĩa mạng máy tính", "1.2. Phân loại mạng máy tính", "2. Các xu hướng mạng trong tương lai", "2.1. ...", "3. Một số công cụ mô phỏng mạng"]). TUYỆT ĐỐI KHÔNG tự đổi ký hiệu hay bỏ sót mục con nào có trong tài liệu!
   - detailsSummary: Tóm tắt súc tích các ý kiến thức / thao tác kỹ thuật trọng tâm của bài học này dựa trên tài liệu.

Tên tệp gốc: ${sourceFileName || 'Chưa rõ'}
NỘI DUNG ĐỀ CƯƠNG / TÀI LIỆU:
${referenceText.slice(0, 120000)}`;

    const response = await generateContentWithModelFallback(ai, {
      contents: prompt,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            documentTitle: { type: Type.STRING },
            summary: { type: Type.STRING },
            topics: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  order: { type: Type.INTEGER },
                  lessonLabel: { type: Type.STRING },
                  mainHeadings: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                  detailsSummary: { type: Type.STRING },
                },
                required: ['order', 'lessonLabel', 'mainHeadings', 'detailsSummary'],
              },
            },
          },
          required: ['documentTitle', 'summary', 'topics'],
        },
      },
    });

    const parsed = safeParseAiJson<Record<string, unknown>>(response.text);
    const now = new Date().toISOString();
    const rawTopics = Array.isArray(parsed.topics) ? (parsed.topics as Record<string, unknown>[]) : [];

    const topics: ParsedReferenceTopic[] = rawTopics
      .map((t, idx) => ({
        id: `ref_topic_${idx + 1}_${Date.now()}`,
        order: Number(t.order) || idx + 1,
        lessonLabel: String(t.lessonLabel || `Nội dung ${idx + 1}`).trim(),
        mainHeadings: Array.isArray(t.mainHeadings)
          ? t.mainHeadings.map((h) => String(h).trim()).filter(Boolean)
          : [],
        detailsSummary: String(t.detailsSummary || '').trim(),
      }))
      .filter((t) => Boolean(t.lessonLabel));

    if (topics.length === 0) {
      res.status(422).json({
        error: `Không trích xuất được cấu trúc bài học/đề mục từ tài liệu "${sourceFileName || 'Tài liệu tham khảo'}". Vui lòng kiểm tra lại nội dung tệp.`,
      });
      return;
    }

    const outline: ParsedReferenceOutline = {
      id: `ref_${Date.now()}`,
      sourceDocId: sourceDocId || `doc_${Date.now()}`,
      fileName: sourceFileName || 'Tài liệu tham khảo',
      documentTitle: String(parsed.documentTitle || sourceFileName || 'Đề cương / Tài liệu tham khảo').trim(),
      summary: String(parsed.summary || '').trim(),
      topics,
      updatedAt: now,
    };

    res.json({ outline });
  } catch (err: unknown) {
    console.error('Analyze reference error:', err);
    const { status, message } = formatAiError(err);
    res.status(status).json({ error: message });
  }
});

// 4. Generate a single lesson plan strictly adhering to Curriculum + Template + References
app.post('/api/lessons/generate', async (req, res) => {
  try {
    const {
      curriculum,
      curriculumRawText = '',
      chapter,
      lesson,
      template,
      referenceTexts,
      referenceOutlines,
      teachingMode = 'auto',
      lecturerName = '',
      className = '',
    } = req.body as {
      curriculum: ParsedCurriculum;
      curriculumRawText?: string;
      chapter: { id: string; order: number; title: string };
      lesson: {
        id: string;
        order: number;
        title: string;
        hours: number;
        theoryHours?: number;
        practiceHours?: number;
        objectives: string;
        summary: string;
      };
      template: ParsedTemplate;
      referenceTexts?: { fileName: string; text: string }[];
      referenceOutlines?: ParsedReferenceOutline[];
      teachingMode?: TeachingTimeMode;
      lecturerName?: string;
      className?: string;
    };

    if (!curriculum || !lesson || !template || !template.sections?.length) {
      res.status(400).json({
        error: 'Thiếu dữ liệu chương trình môn học hoặc mẫu giáo án. Vui lòng phân tích tài liệu trước khi soạn.',
      });
      return;
    }

    const duration = computeLessonDuration(lesson, {
      teachingMode,
      templateName: template.templateName,
      curriculumTheoryHours: curriculum.theoryHours,
      curriculumPracticeHours: curriculum.practiceHours,
    });

    if (!duration.isTeachable || duration.totalMinutes <= 0) {
      res.status(400).json({
        error: `Bài "${lesson.title}" không có giờ lý thuyết hoặc giờ thực hành theo chế độ đã chọn (giờ tự học không tính vào thời gian giảng dạy).`,
      });
      return;
    }

    const ai = getAiClient();
    const totalMinutes = duration.totalMinutes;
    const implTargetMinutes = getImplementationTargetMinutes(totalMinutes, template.sections);

    const stripPrefix = (t: string) =>
      (t || '').replace(/^(?:bài|chương)\s*\d+\s*[:.\-–]?\s*/i, '').trim();

    const extractOutlineDigest = (rawText: string, maxChars = 8000): string => {
      const headingLines: string[] = [];
      for (const rawLine of rawText.split('\n')) {
        const cleaned = rawLine
          .replace(/^\|+\s*/, '')
          .replace(/\|+\s*$/, '')
          .replace(/^(?:###\s*|[-–—•●◦▪○*+]\s+)/, '')
          .trim();
        if (!cleaned) continue;
        if (
          /^(?:chương\s+\d+|bài\s+\d+|phần\s+[IVX\d]+|(?:I|II|III|IV|V|VI|VII|VIII|IX|X)\.\s+\S|\d{1,2}(?:[.,]\d{1,2}){1,3}[.:)]?\s+\S|\d{1,2}[.)]\s+[A-ZÀÁẢÃẠĂẰẮẲẴẶÂẦẤẨẪẬÈÉẺẼẸÊỀẾỂỄỆÌÍỈĨỊÒÓỎÕỌÔỒỐỔỖỘƠỜỚỞỠỢÙÚỦŨỤƯỪỨỬỮỰỲÝỶỸỴĐ])/i.test(
            cleaned
          )
        ) {
          headingLines.push(cleaned);
        }
      }
      if (headingLines.length === 0) return '';
      return headingLines.join('\n').slice(0, maxChars);
    };

    const extractFocusedDocText = (
      rawText: string,
      specificTerms: string[],
      fallbackTerms: string[],
      maxLen: number
    ): string => {
      if (!rawText || !rawText.trim()) return '';
      if (rawText.length <= maxLen) return rawText;

      const lower = rawText.toLowerCase();
      const collectDistinctHits = (terms: string[]): number[] => {
        const allHits: number[] = [];
        for (const term of terms) {
          const t = term.trim().toLowerCase();
          if (t.length < 3) continue;
          let pos = lower.indexOf(t);
          while (pos !== -1) {
            if (!allHits.some((h) => Math.abs(h - pos) < 6000)) {
              allHits.push(pos);
            }
            pos = lower.indexOf(t, pos + t.length);
            if (allHits.length >= 6) break;
          }
        }
        return allHits.sort((a, b) => a - b);
      };

      const matches = collectDistinctHits(specificTerms);
      const effectiveMatches = matches.length > 0 ? matches : collectDistinctHits(fallbackTerms);

      const digest = extractOutlineDigest(rawText, 7500);
      const introCap = Math.min(6000, Math.floor(maxLen * 0.14));
      const intro = rawText.slice(0, introCap);

      if (effectiveMatches.length === 0) {
        const rest = rawText.slice(0, maxLen - (digest ? digest.length + 60 : 0));
        return digest ? `[MỤC LỤC / CÁC ĐỀ MỤC CHÍNH]\n${digest}\n\n[NỘI DUNG]\n${rest}` : rest;
      }

      const firstHit = effectiveMatches[0];
      const laterHit = effectiveMatches.find((idx) => idx > firstHit + 14000);
      const budgetForWindows = maxLen - introCap - (digest ? digest.length + 100 : 0);

      const chunks: string[] = [];
      if (digest) {
        chunks.push(`[MỤC LỤC / TOÀN BỘ CÁC ĐỀ MỤC TRÍCH TỪ TÀI LIỆU]\n${digest}`);
      }
      chunks.push(`[PHẦN MỞ ĐẦU]\n${intro}`);

      if (laterHit !== undefined && laterHit > introCap) {
        const win1Cap = Math.floor(budgetForWindows * 0.5);
        const win2Cap = budgetForWindows - win1Cap;
        const s1 = Math.max(introCap, firstHit - 1200);
        const s2 = Math.max(s1 + win1Cap, laterHit - 1500);
        chunks.push(`[TRÍCH ĐOẠN KHỚP BÀI HỌC - VỊ TRÍ 1]\n${rawText.slice(s1, s1 + win1Cap)}`);
        chunks.push(`[TRÍCH ĐOẠN KHỚP BÀI HỌC - VỊ TRÍ 2]\n${rawText.slice(s2, s2 + win2Cap)}`);
      } else {
        const s1 = Math.max(0, firstHit - 1500);
        chunks.push(`[TRÍCH ĐOẠN NỘI DUNG CHI TIẾT CỦA BÀI]\n${rawText.slice(s1, s1 + budgetForWindows)}`);
      }

      return chunks.join('\n\n...\n\n').slice(0, maxLen);
    };

    const baseLessonTitle = (lesson.title || '')
      .replace(/\s*\((?:lý\s*thuyết|thực\s*hành|tích\s*hợp)\)\s*$/i, '')
      .trim();
    const cleanLessonTitle = stripPrefix(baseLessonTitle);
    const cleanChapterTitle = stripPrefix(chapter.title);

    const specificSearchTerms = Array.from(
      new Set(
        [
          baseLessonTitle,
          cleanLessonTitle ? `Bài ${lesson.order}: ${cleanLessonTitle}` : '',
          cleanLessonTitle ? `Bài ${lesson.order}. ${cleanLessonTitle}` : '',
          cleanLessonTitle ? `Bài ${lesson.order} - ${cleanLessonTitle}` : '',
          cleanLessonTitle,
          lesson.title,
          `Bài ${lesson.order}:`,
          `Bài ${lesson.order}.`,
          `Bài ${lesson.order}`,
        ].filter((s) => s.trim().length >= 4)
      )
    );
    const fallbackSearchTerms = Array.from(
      new Set(
        [
          `Chương ${chapter.order}: ${cleanChapterTitle}`,
          cleanChapterTitle,
          chapter.title,
          `Chương ${chapter.order}`,
        ].filter((s) => s.trim().length >= 4)
      )
    );

    const curriculumSnippet = extractFocusedDocText(
      curriculumRawText,
      specificSearchTerms,
      fallbackSearchTerms,
      45000
    );

    const currentChapterObj = curriculum.chapters?.find((c) => c.id === chapter.id);
    const chapterLessonsOutline = currentChapterObj?.lessons?.length
      ? currentChapterObj.lessons
          .map(
            (l) =>
              `  - Bài ${l.order}: ${l.title} (${l.hours} giờ)${l.summary ? ` | Nội dung CT: ${l.summary}` : ''}`
          )
          .join('\n')
      : '';

    const outlineDigestSnippet = (referenceOutlines || [])
      .map((ro) => {
        const topicsBlock = (ro.topics || [])
          .map(
            (t) =>
              `- ${t.lessonLabel}\n  Các đề mục nguyên văn: ${t.mainHeadings.join(' | ')}${t.detailsSummary ? `\n  Trọng tâm: ${t.detailsSummary}` : ''}`
          )
          .join('\n');
        return `[CẤU TRÚC ĐỀ CƯƠNG ĐÃ PHÂN TÍCH: ${ro.documentTitle || ro.fileName}]\n${topicsBlock}`;
      })
      .join('\n\n');

    const rawRefsSnippet = (referenceTexts || [])
      .map((r) => {
        const isOutlineDoc = /đề\s*cương|bài\s*giảng|giáo\s*trình/i.test(
          `${r.fileName} ${r.text.slice(0, 600)}`
        );
        const label = isOutlineDoc
          ? `ĐỀ CƯƠNG BÀI GIẢNG / TÀI LIỆU CHÍNH: ${r.fileName}`
          : `Tài liệu tham khảo: ${r.fileName}`;
        return `[${label}]\n${extractFocusedDocText(
          r.text,
          specificSearchTerms,
          fallbackSearchTerms,
          55000
        )}`;
      })
      .join('\n\n');

    const refsSnippet = [outlineDigestSnippet, rawRefsSnippet]
      .filter(Boolean)
      .join('\n\n')
      .slice(0, 115000);

    const templateSectionsPrompt = template.sections
      .map((s, idx) => {
        if (s.type === 'table') {
          return `${idx + 1}. [sectionId="${s.id}"] Tên đề mục: "${s.title}" | Kiểu: BẢNG (table) | Các cột BẮT BUỘC: [${(s.columns || []).join(' | ')}] | Hướng dẫn: ${s.guidance}`;
        }
        return `${idx + 1}. [sectionId="${s.id}"] Tên đề mục: "${s.title}" | Kiểu: ${s.type === 'list' ? 'DANH SÁCH (list)' : 'ĐOẠN VĂN (text)'} | Hướng dẫn: ${s.guidance}`;
      })
      .join('\n');

    const tplKind = detectTemplateKind(template);
    const lessonTypeLabel =
      tplKind !== 'unknown'
        ? templateKindToLabel(tplKind)
        : duration.practiceHours > 0 && duration.theoryHours === 0
          ? 'THỰC HÀNH'
          : duration.theoryHours > 0 && duration.practiceHours > 0
            ? 'TÍCH HỢP'
            : 'LÝ THUYẾT';

    const isPracticeLesson = lessonTypeLabel === 'THỰC HÀNH';
    const isTheoryLesson = lessonTypeLabel === 'LÝ THUYẾT';

    const implTableSection = template.sections.find(
      (s) => s.type === 'table' && isImplementationSection(s.title)
    );
    const practiceTemplateUsesCustomPhases =
      isPracticeLesson &&
      Boolean(implTableSection?.guidance) &&
      /hướng dẫn mở đầu|hướng dẫn ban đầu|hướng dẫn thường xuyên|hướng dẫn kết thúc/i.test(
        implTableSection?.guidance || ''
      );

    const kindSpecificPedagogyGuide = isPracticeLesson
      ? `ĐỊNH HƯỚNG NỘI DUNG BẮT BUỘC CHO GIÁO ÁN THỰC HÀNH (60 phút/tiết — KHỚP ĐÚNG MẪU GIÁO ÁN THỰC HÀNH):
- Toàn bộ nội dung giáo án (Mục tiêu, Đồ dùng/Trang thiết bị, Hình thức tổ chức, Tiến trình thực hiện bài học) PHẢI mang bản chất **GIỜ DẠY THỰC HÀNH NGHỀ NGHIỆP** theo đúng mẫu giáo án thực hành đã tải lên:
  * **Mục tiêu**:
    + 1. Kiến thức: kiến thức kỹ thuật, quy trình thực hiện, tiêu chuẩn kỹ thuật và quy tắc an toàn phục vụ trực tiếp cho bài thực hành.
    + 2. Kỹ năng: sử dụng thành thạo dụng cụ/thiết bị/phần mềm, thực hiện đúng quy trình thao tác kỹ thuật, kiểm tra, đo kiểm và khắc phục lỗi sai thường gặp.
    + 3. Năng lực tự chủ và trách nhiệm: rèn luyện tác phong công nghiệp, tuân thủ nghiêm quy định **an toàn điện, an toàn thiết bị, bảo hộ và vệ sinh công nghiệp**.
  * **Đồ dùng, trang thiết bị, học liệu thực hành**: liệt kê đầy đủ máy tính/thiết bị thực hành, dụng cụ chuyên dùng, vật tư thực hành, phần mềm/công cụ mô phỏng, phiếu hướng dẫn thực hành, bảng kiểm đánh giá kỹ năng.
  * **Nội dung hoạt động dạy học trong bảng Thực hiện bài học**: KHÔNG chép lan man lý thuyết thuần túy; tập trung vào hướng dẫn quy trình thực hành, thao tác mẫu chuẩn xác của giảng viên, hướng dẫn HSSV thực hành luyện tập trực tiếp trên máy/thiết bị/phần mềm, theo dõi uốn nắn sai sót, kiểm tra đánh giá kết quả thực hành và thu dọn vệ sinh/an toàn cuối giờ.`
      : isTheoryLesson
        ? `ĐỊNH HƯỚNG NỘI DUNG BẮT BUỘC CHO GIÁO ÁN LÝ THUYẾT (45 phút/tiết — KHỚP ĐÚNG MẪU GIÁO ÁN LÝ THUYẾT):
- Toàn bộ nội dung giáo án PHẢI mang bản chất **GIỜ DẠY LÝ THUYẾT CHUYÊN MÔN** theo đúng mẫu giáo án lý thuyết đã tải lên:
  * **Mục tiêu**:
    + 1. Kiến thức: trình bày, giải thích, phân tích, phân biệt được các khái niệm, nguyên lý, cấu trúc, mô hình lý thuyết theo đề cương bài giảng.
    + 2. Kỹ năng: nhận diện, vận dụng kiến thức lý thuyết vào phân tích tình huống/sơ đồ/bài toán chuyên môn (KHÔNG đưa bài thực hành tay nghề của buổi Thực hành sang buổi Lý thuyết).
    + 3. Năng lực tự chủ và trách nhiệm: chủ động nghe giảng, ghi chép, thảo luận và tự nghiên cứu tài liệu.
  * **Đồ dùng, trang thiết bị và học liệu**: giáo trình, đề cương bài giảng, máy tính và máy chiếu, slide bài giảng, bảng phấn, phiếu câu hỏi thảo luận.
  * **Nội dung giảng bài mới**: trình bày đầy đủ và chính xác các mục lớn và mục con lý thuyết nguyên văn từ Đề cương bài giảng; GV thuyết trình, phân tích, nêu ví dụ minh họa, đặt câu hỏi vấn đáp; HSSV lắng nghe, quan sát, ghi chép và thảo luận.`
        : `ĐỊNH HƯỚNG NỘI DUNG CHO GIÁO ÁN TÍCH HỢP:
- Kết hợp hài hòa giữa truyền đạt kiến thức lý thuyết nền tảng (45p/tiết LT) và hướng dẫn thao tác thực hành mẫu (60p/tiết TH) bám sát cấu trúc mẫu tích hợp đã tải lên.`;

    const tableRulesPrompt = practiceTemplateUsesCustomPhases
      ? `4. Quy tắc trình bày bảng "${implTableSection?.title || 'THỰC HIỆN BÀI HỌC'}" (kiểu "table" theo ĐÚNG MẪU GIÁO ÁN THỰC HÀNH):
   - Mỗi hàng (row) trong "rows" PHẢI có số phần tử ĐÚNG BẰNG số cột đã khai báo trong template ([${(implTableSection?.columns || []).join(' | ')}]).
   - BẮT BUỘC giữ ĐÚNG các giai đoạn/bước thực hành theo hướng dẫn của mẫu thực hành (${implTableSection?.guidance || 'Hướng dẫn mở đầu / Hướng dẫn thường xuyên / Hướng dẫn kết thúc'}), trình bày bằng chữ thường (chỉ viết hoa đầu câu/đầu mục, không in hoa toàn bộ).
   - Điền vào trường JSON "syllabusSubtopics" các công việc/bước quy trình thực hành chính của bài học dựa theo đề cương và kế hoạch giảng dạy.
   - Trong mỗi bước thực hành: cột Hoạt động của GV và cột Hoạt động của HSSV mỗi cột có **3–5 ý gạch đầu dòng ("- ")** rõ ràng, cụ thể hóa thao tác mẫu của GV, thực hành của HSSV, sai hỏng thường gặp & cách khắc phục, và an toàn lao động.
   - Cột Thời gian: phân bổ số phút **là bội của 5** cho từng hàng sao cho tổng thời gian toàn bảng CỘNG LẠI ĐÚNG BẰNG **${implTargetMinutes} phút** (cộng với 5 phút của mục Ổn định lớp học bằng đúng tổng ${totalMinutes} phút toàn buổi thực hành)!`
      : `4. Quy tắc trình bày bảng "THỰC HIỆN BÀI HỌC" (kiểu "table"):
   - Mỗi hàng (row) trong "rows" PHẢI có số phần tử ĐÚNG BẰNG số cột đã khai báo trong template.
   - Cột "Nội dung" trình bày hoàn toàn bằng CHỮ THƯỜNG (chỉ viết hoa chữ cái đầu câu/đầu mục, TUYỆT ĐỐI KHÔNG viết chữ in hoa toàn bộ và KHÔNG bọc **...** in đậm). KHÔNG đặt dấu "-" trước A., B., C., D. hay trước các ký hiệu mục như 1., 2., 3., 1.1., 1.2., 1.3.
   - Trong bảng "THỰC HIỆN BÀI HỌC", cột "Nội dung" CHỈ theo dõi theo 4 bước chính sau và quy tắc cột "TT" (Số thứ tự) BẮT BUỘC như sau:
     * **A. Dẫn nhập/khởi động**: cột TT ghi đúng số **"1"**; cột Nội dung ghi "A. Dẫn nhập/khởi động" (kèm 3 ý gạch đầu dòng ngắn phù hợp loại bài ${lessonTypeLabel}: ${isPracticeLesson ? 'kiểm tra kiến thức lý thuyết liên quan, phổ biến mục tiêu bài thực hành và nhắc quy định an toàn thiết bị/phòng máy' : 'kết nối tâm thế, kiểm tra kiến thức cũ, giới thiệu bài mới'}), cột Hoạt động của GV và HSSV mỗi cột có **3–5 ý gạch đầu dòng ("- ")** rõ ràng; Thời gian **thống nhất cố định là "10 phút"** cho tất cả các giáo án.
     * **B. ${isPracticeLesson ? 'Giảng bài mới (hoặc Hướng dẫn thực hành)' : 'Giảng bài mới'}** (CHỈ 1 HÀNG TIÊU ĐỀ DUY NHẤT ở hàng thứ 2 của bảng):
       + Cột TT: ghi đúng số **"2"**.
       + Cột Nội dung: **CHỈ ghi duy nhất 1 dòng "B. Giảng bài mới"** (KHÔNG viết thêm nội dung tóm tắt hay gạch đầu dòng nào khác trong hàng 2 này, để trống bên dưới và chuyển ngay sang các hàng đề mục ở dòng tiếp theo).
       + Cột Hoạt động của GV, Cột Hoạt động của HSSV và Cột Thời gian: **ĐỂ TRỐNG ""** (hàng tiêu đề B. Giảng bài mới **KHÔNG có thời gian**; thời gian được tính trực tiếp vào từng hàng đề mục bên dưới).
     * **CÁC HÀNG ĐỀ MỤC NỘI DUNG TIẾP THEO NGAY BÊN DƯỚI HÀNG 2** (${
       isPracticeLesson
         ? `ÁP DỤNG CHO BÀI THỰC HÀNH: trích từ ĐỀ CƯƠNG BÀI GIẢNG / KẾ HOẠCH GIẢNG DẠY các nội dung thực hành, công việc hoặc bước quy trình thao tác cụ thể của bài (VD: "1. Chuẩn bị thiết bị, dụng cụ và kiểm tra an toàn", "2. Trình tự thao tác thực hiện...", "3. Thực hành luyện tập xử lý tình huống..." hoặc đúng đề mục thực hành trong đề cương)`
         : `ƯU TIÊN SỐ 1: đối chiếu trực tiếp phần **ĐỀ CƯƠNG BÀI GIẢNG** nếu có, kết hợp Kế hoạch giảng dạy để lấy ĐÚNG cấu trúc các mục lớn và ĐẦY ĐỦ tất cả các mục con lý thuyết của bài`
     }):
       + Trước tiên, điền vào trường JSON **"syllabusSubtopics"** danh sách đầy đủ từng **mục lớn** của bài theo đúng thứ tự từ trên xuống dưới trong đề cương/kế hoạch, giữ **NGUYÊN VĂN ĐÚNG KÝ HIỆU GỐC và ĐÚNG TÊN NGUYÊN VĂN** (ví dụ "1. ...", "2. ...", "3. ..."; nếu đề cương gốc ghi "1.1., 1.2." thì giữ nguyên "1.1., 1.2.").
       + Trong bảng "THỰC HIỆN BÀI HỌC", mỗi **mục lớn** trong "syllabusSubtopics" là **1 hàng riêng biệt** (tạo ĐÚNG số hàng khớp lần lượt 1-1 với từng mục lớn):
       + Cột TT: **BẮT BUỘC ĐỂ TRỐNG ""** (TUYỆT ĐỐI KHÔNG lặp lại số "2" và KHÔNG ghi số thứ tự ở các hàng đề mục này).
       + Cột Nội dung: **TUYỆT ĐỐI KHÔNG lặp lại chữ "B. Giảng bài mới"**, **TUYỆT ĐỐI KHÔNG ghi dấu gạch đầu dòng "-" (kể cả trước ký hiệu mục lẫn ngay sau ký hiệu mục)** hay từ "Nội dung" / "- Nội dung" trước tên đề mục.
         • Dòng đầu tiên: chép **CHÍNH XÁC NGUYÊN VĂN** ký hiệu và tên của mục lớn đó.
         • Ngay bên dưới trong cùng ô đó: **LIỆT KÊ ĐẦY ĐỦ VÀ LẦN LƯỢT TẤT CẢ CÁC MỤC CON** nằm trong mục lớn đó đúng theo đề cương/kế hoạch (giữ đúng ký hiệu mục con, KHÔNG thêm dấu \`-\` trước ký hiệu mục con), và ngay dưới mỗi mục con dùng gạch đầu dòng \`- \` để tóm tắt ngắn gọn ${isPracticeLesson ? 'thao tác kỹ thuật, yêu cầu cần đạt và lưu ý an toàn' : 'nội dung kiến thức CỤ THỂ cần trình bày'} của đúng mục con đó.
       + Cột Hoạt động của GV: trình bày **3 đến 5 ý gạch đầu dòng ("- ")** cụ thể hoạt động của giảng viên (${isPracticeLesson ? 'hướng dẫn quy trình, làm thao tác mẫu chuẩn, phân công vị trí máy/thiết bị, quan sát uốn nắn lỗi sai và kiểm tra an toàn' : 'truyền đạt, phân tích, trình chiếu minh họa, đặt câu hỏi vấn đáp'}), mỗi ý một dòng riêng.
       + Cột Hoạt động của HSSV: trình bày **3 đến 5 ý gạch đầu dòng ("- ")** cụ thể hoạt động của HSSV (${isPracticeLesson ? 'quan sát thao tác mẫu, thực hành trực tiếp theo quy trình, ghi chép thông số/kết quả và tuân thủ an toàn' : 'lắng nghe, quan sát, ghi chép và trả lời câu hỏi'}), mỗi ý một dòng riêng.
       + Cột Thời gian: phân bổ số phút **là bội của 5** (ví dụ: "10 phút", "15 phút", "40 phút", "45 phút", "50 phút"...) phù hợp với dung lượng từng đề mục.
     * **C. Luyện tập/củng cố**: cột TT ghi đúng số **"3"**; cột Nội dung ghi "C. Luyện tập/củng cố" (kèm 3 ý ngắn: ${isPracticeLesson ? 'kiểm tra đánh giá sản phẩm/kết quả thực hành, nhận xét sai hỏng thường gặp, thu dọn thiết bị & vệ sinh an toàn phòng máy/xưởng' : 'hệ thống hóa trọng tâm bài, giải đáp thắc mắc, câu hỏi kiểm tra nhanh kiến thức'}), cột GV và HSSV mỗi cột có **3–5 ý gạch đầu dòng ("- ")** rõ ràng, mỗi ý trên 1 dòng riêng; cột Thời gian ghi số phút **là bội của 5** (ví dụ "10 phút", "15 phút", "20 phút"...).
     * **D. Hướng dẫn tự học**:
       + Cột TT: ghi đúng số **"4"**.
       + Cột Nội dung: ghi "D. Hướng dẫn tự học" (kèm 3 ý dặn dò ngắn ${isPracticeLesson ? 'về hoàn thiện báo cáo thực hành và ôn luyện quy trình thao tác' : 'về ôn tập lý thuyết và đọc trước tài liệu'}).
       + Cột Hoạt động của GV: mỗi ý hướng dẫn (ví dụ "(1) ...", "(2) ...", "(3) ..." hoặc "- ...") **BẮT BUỘC đặt trên một dòng riêng biệt** (xuống dòng bằng \\n sau mỗi ý, TUYỆT ĐỐI KHÔNG viết liền (1)... (2)... (3)... trên cùng 1 dòng).
       + Cột Hoạt động của HSSV: tách các ý tương ứng với hoạt động của GV sao cho **mỗi ý nằm trên một dòng riêng biệt** và dùng **dấu gạch đầu dòng ("- ")** đánh dấu riêng từng ý (không gộp nhiều ý vào cùng 1 dòng).
       + Cột Thời gian: **thống nhất cố định là "5 phút"** cho tất cả các giáo án.
   - Lưu ý cộng thời gian BẮT BUỘC: Tổng thời gian của **A (10 phút) + tất cả các hàng đề mục con + C (luyện tập/củng cố) + D (5 phút)** PHẢI CỘNG LẠI ĐÚNG BẰNG **${implTargetMinutes} phút** (tất cả từng mục đều là số chia hết cho 5; cộng với 5 phút của mục I. Ổn định lớp học bằng đúng tổng ${totalMinutes} phút toàn buổi học)! Hàng "B. Giảng bài mới" để trống thời gian để không cộng trùng.`;

    const prompt = `Bạn là giảng viên giàu kinh nghiệm tại trường Cao đẳng / Trung cấp ở Việt Nam. Hãy soạn một GIÁO ÁN CHI TIẾT, ĐẦY ĐỦ TÍNH SƯ PHẠM cho bài học dưới đây.

THÔNG TIN MÔN HỌC & BÀI HỌC (THAM CHIẾU CHUẨN TỪ KẾ HOẠCH GIẢNG DẠY — TUYỆT ĐỐI KHÔNG THAY ĐỔI THỜI LƯỢNG):
- Môn học / Mô đun: ${curriculum.courseName} (Mã: ${curriculum.courseCode})
- Loại giáo án / Mẫu áp dụng: GIÁO ÁN ${lessonTypeLabel} (${template.templateName})
- Trình độ: ${curriculum.level}
- ${formatChapterDisplayTitle(chapter.order, chapter.title)}
- ${formatLessonDisplayTitle(lesson.order, lesson.title)} (Giáo án số ${String(lesson.order).padStart(2, '0')})
- Thời lượng giảng dạy quy định theo Kế hoạch giảng dạy (CHỈ tính giờ Lý thuyết × 45 phút + Thực hành × 60 phút, KHÔNG tính giờ tự học): ${duration.teachingHours} giờ/tiết = ${totalMinutes} phút (${duration.breakdownLabel})
- Mục tiêu bài học: ${lesson.objectives || 'Đạt chuẩn kiến thức, kỹ năng nghề nghiệp của bài.'}
- Nội dung / đề mục của bài theo Kế hoạch giảng dạy: ${lesson.summary || lesson.title}
${chapterLessonsOutline ? `- Tổng quan các bài trong ${formatChapterDisplayTitle(chapter.order, chapter.title)}:\n${chapterLessonsOutline}` : ''}
${lecturerName ? `- Họ và tên giảng viên: ${lecturerName}` : ''}
${className ? `- Lớp giảng dạy: ${className}` : ''}

${kindSpecificPedagogyGuide}

${curriculumSnippet ? `TRÍCH ĐOẠN KẾ HOẠCH GIẢNG DẠY GỐC:\n${curriculumSnippet}\n` : ''}
${refsSnippet ? `ĐỀ CƯƠNG BÀI GIẢNG / GIÁO TRÌNH / TÀI LIỆU CHUYÊN MÔN (NGUỒN CHUẨN ĐỂ LẤY ĐÚNG CÁC MỤC LỚN, MỤC CON VÀ NỘI DUNG CHI TIẾT CỦA BÀI):\n${refsSnippet}\n` : ''}

CẤU TRÚC MẪU GIÁO ÁN BẮT BUỘC (KHÔNG ĐƯỢC THÊM, BỚT, HOẶC ĐỔI TÊN/THỨ TỰ ĐỀ MỤC):
- Các trường đầu trang (headerFields): ${template.headerFields.join(', ')}
- Danh sách đúng ${template.sections.length} đề mục phải trả về theo đúng thứ tự:
${templateSectionsPrompt}

YÊU CẦU SƯ PHẠM & QUY CÁCH TRÌNH BÀY BẮT BUỘC:
1. Trả về đúng ${template.sections.length} phần tử trong mảng "sections", khớp chính xác "sectionId" và thứ tự như trên.
2. Không tự ý thay đổi thời lượng bài học (${duration.teachingHours} giờ/tiết = ${totalMinutes} phút, không tính giờ tự học).${
      implTargetMinutes !== totalMinutes
        ? ` Riêng mục "I. ỔN ĐỊNH LỚP HỌC" chiếm 5 phút, tổng số phút phân bổ trong bảng "THỰC HIỆN BÀI HỌC" PHẢI CỘNG LẠI ĐÚNG BẰNG ${implTargetMinutes} phút (để 5 + ${implTargetMinutes} = ${totalMinutes} phút)!`
        : ` Tổng số phút phân bổ cho tất cả các bước trong bảng "THỰC HIỆN BÀI HỌC" PHẢI CỘNG LẠI ĐÚNG BẰNG ${totalMinutes} phút!`
    }
3. Quy tắc trình bày đề mục và gạch đầu dòng (ÁP DỤNG CHO TẤT CẢ CÁC MỤC):
   - Đối với đề mục lớn **"TỔ CHỨC CÁC HOẠT ĐỘNG DẠY - HỌC"** (ví dụ E. TỔ CHỨC CÁC HOẠT ĐỘNG DẠY - HỌC): đây chỉ là tiêu đề nhóm mục bên dưới, BẮT BUỘC để contentText = "" và listItems = [] (TUYỆT ĐỐI KHÔNG viết đoạn văn giới thiệu vào mục này!).
   - Đối với mục **"I. ỔN ĐỊNH LỚP HỌC"** (hoặc mục Ổn định lớp): chỉ để đúng định dạng 5 phút chuẩn sau, không tự bịa nội dung khác:
     Thời gian: 5 phút
     - Điểm danh: Kiểm tra sĩ số HSSV tham dự, ghi sổ lên lớp
     - Kiểm tra chuẩn bị/an toàn: Kiểm tra vở ghi, giáo trình; nhắc nội quy an toàn điện phòng máy.
   - Tất cả các đề mục lớn/nhỏ như A., B., C., D., I., II., 1., 2., 3., 1.1., 1.2.,... (ví dụ: "A. Dẫn nhập/khởi động", "B. Giảng bài mới", "C. Luyện tập/củng cố", "D. Hướng dẫn tự học", "1. Kiến thức", "2. Kỹ năng", "1. Một số khái niệm...", "1.1. ..."): TUYỆT ĐỐI KHÔNG đặt ký hiệu đầu dòng (-, •, *) đứng trước A., B., C., D. hay 1., 2., 3., 1.1., 1.2.
   - Riêng trong phần **Mục tiêu bài học** (ví dụ A. Mục tiêu bài học / I. Mục tiêu): VẪN GIỮ CÁC MỤC CON ĐÁNH SỐ "1. Kiến thức", "2. Kỹ năng", "3. Năng lực tự chủ và trách nhiệm" (không có dấu ":" ở cuối, viết chữ thường, không tô đậm, không có dấu "-" trước số). Bên dưới MỖI mục con này BẮT BUỘC tách rõ thành **3 đến 5 ý gạch đầu dòng ("- ")** riêng biệt (tuyệt đối không gộp nhiều ý vào cùng 1 dòng bằng dấu ";"), trình bày chuẩn như ví dụ sau:
     1. Kiến thức
     - Trình bày được khái niệm... và vai trò của...
     - Phân biệt được... thông qua đặc điểm và ví dụ thực tế.
     - Trình bày được các thành phần cơ bản / nguyên lý hoạt động...
     - Nhận biết được các mô hình / xu hướng / ứng dụng thực tiễn...
     (Tương tự với 2. Kỹ năng và 3. Năng lực tự chủ và trách nhiệm, mỗi mục đều có 3–5 ý gạch đầu dòng "- ").
   - Riêng trong phần **Dự liệu các vấn đề phát sinh và giải pháp**: KHÔNG đánh số 1., 2., 3., 4.; tách rõ thành **3 đến 5 ý gạch đầu dòng ("- ")**, mỗi ý một dòng riêng, viết chữ thường, không tô đậm.
   - Riêng trong phần **Đồ dùng, trang thiết bị và học liệu** (ví dụ B. Đồ dùng, trang thiết bị và học liệu): tách rõ từng ý thành **3 đến 5 gạch đầu dòng ("- ")** (hoặc dưới mỗi tiểu mục con là 3–5 gạch đầu dòng "- "), viết chữ thường, không tô đậm.
   - Riêng trong phần **III. Rút kinh nghiệm sau giờ dạy** (hoặc Tự nhận xét / Rút kinh nghiệm): giữ nguyên đúng 5 dòng để trống dấu chấm sau đây để giảng viên tự ghi sau giờ dạy (không tự bịa nội dung):
     1. Nội dung: ...............................................................................................................
     2. Hình thức tổ chức: ....................................................................................................
     3. Phương pháp: ..........................................................................................................
     4. Phương tiện, thời gian: .............................................................................................
     5. Điều chỉnh cho lần dạy sau: .....................................................................................
   - Trong TẤT CẢ các mục có liệt kê chi tiết khác, luôn tách rõ từng ý thành **3 đến 5 gạch đầu dòng ("- ")**, mỗi ý một dòng riêng. TUYỆT ĐỐI KHÔNG dùng dấu chấm tròn (•, ●, ◦) ở đầu dòng.
   - Trường "Thực hiện ngày/từ ngày" trong headerEntries để chuỗi rỗng "" để giáo viên tự điền khi in giáo án.
${tableRulesPrompt}
5. Đối với mục kiểu "list": Trả về các phần tử sạch trong "listItems" (nếu là đề mục con thì ghi "1. ...", "2. ..."; nếu là ý chi tiết thì ghi nội dung thuần không cần chèn chấm tròn "•").
6. Đối với mục kiểu "text": Trả về nội dung tách dòng rõ ràng, đề mục con "1. ...", "2. ..." nằm trên 1 dòng riêng không có ký hiệu đầu dòng, các ý bên dưới dùng "- ".
7. Ngôn ngữ tiếng Việt chuẩn mực sư phạm giáo dục nghề nghiệp (Cao đẳng / Trung cấp).`;

    const response = await generateContentWithModelFallback(ai, {
      contents: prompt,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.HIGH },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            headerEntries: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  field: { type: Type.STRING },
                  value: { type: Type.STRING },
                },
                required: ['field', 'value'],
              },
            },
            syllabusSubtopics: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
            sections: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  sectionId: { type: Type.STRING },
                  contentText: { type: Type.STRING },
                  listItems: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                  rows: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                    },
                  },
                },
                required: ['sectionId'],
              },
            },
          },
          required: ['headerEntries', 'syllabusSubtopics', 'sections'],
        },
      },
    });

    const parsed = safeParseAiJson<Record<string, unknown>>(response.text);

    // Enforce standard lesson header fields cleanly
    const prevLessonLabel = findPreviousLessonLabel(curriculum, lesson.id);
    const entryMap = new Map<string, string>();
    if (Array.isArray(parsed.headerEntries)) {
      for (const item of parsed.headerEntries) {
        if (item?.field) {
          entryMap.set(String(item.field).trim().toLowerCase(), String(item.value || ''));
        }
      }
    }

    const headerValues: Record<string, string> = {
      'GIÁO ÁN SỐ':
        entryMap.get('giáo án số') ||
        entryMap.get('số giáo án') ||
        String(lesson.order).padStart(2, '0'),
      'Thời gian thực hiện': `${duration.teachingHours} giờ (${totalMinutes} phút)`,
      'Tên chương/bài học trước':
        entryMap.get('tên chương/bài học trước') || prevLessonLabel,
      'Thực hiện ngày/từ ngày': '',
      'TÊN BÀI': formatLessonDisplayTitle(lesson.order, lesson.title),
    };

    const standardKeySet = new Set([
      'giáo án số',
      'số giáo án',
      'thời gian thực hiện',
      'tên chương/bài học trước',
      'thực hiện ngày/từ ngày',
      'ngày thực hiện',
      'tên bài',
    ]);

    for (const hf of template.headerFields) {
      const lower = hf.trim().toLowerCase();
      if (
        standardKeySet.has(lower) ||
        lower.includes('thời gian') ||
        lower.includes('tên bài') ||
        isCoverPageDuplicateField(hf)
      ) {
        continue;
      }
      const matched = entryMap.get(lower);
      if (matched) {
        headerValues[hf] = matched;
      } else {
        headerValues[hf] = '';
      }
    }

    // Strictly lock section titles, order, types, and table columns to the original template
    const aiSections: Record<string, unknown>[] = Array.isArray(parsed.sections)
      ? parsed.sections
      : [];

    const finalSections: GeneratedSection[] = template.sections.map((tplSec: TemplateSection, idx: number) => {
      const matched =
        aiSections.find((s) => String(s.sectionId) === tplSec.id) || aiSections[idx] || {};

      if (isTeachingOrgHeadingSection(tplSec.title) && tplSec.type !== 'table') {
        return {
          sectionId: tplSec.id,
          order: tplSec.order,
          title: tplSec.title,
          type: tplSec.type,
          ...(tplSec.type === 'list' ? { listItems: [] } : { contentText: '' }),
        };
      }

      if (isClassStabilizationSection(tplSec.title) && tplSec.type !== 'table') {
        return {
          sectionId: tplSec.id,
          order: tplSec.order,
          title: tplSec.title,
          type: 'text',
          contentText: STANDARD_CLASS_STABILIZATION_TEXT,
        };
      }

      if (isSelfEvaluationSection(tplSec.title)) {
        if (tplSec.type === 'list') {
          return {
            sectionId: tplSec.id,
            order: tplSec.order,
            title: tplSec.title,
            type: 'list',
            listItems: [...STANDARD_SELF_EVALUATION_LINES],
          };
        }
        return {
          sectionId: tplSec.id,
          order: tplSec.order,
          title: tplSec.title,
          type: 'text',
          contentText: STANDARD_SELF_EVALUATION_LINES.join('\n'),
        };
      }

      const dashOnly = shouldUseDashBulletsOnly(tplSec.title);

      if (tplSec.type === 'table') {
        const cols = tplSec.columns && tplSec.columns.length > 0 ? tplSec.columns : ['Nội dung'];
        const rawRows = Array.isArray(matched.rows) ? matched.rows : [];
        const normalizedRows: string[][] = rawRows.map((r: unknown) => {
          const arr = Array.isArray(r)
            ? r.map((c, cIdx) =>
                dashOnly
                  ? normalizeTextBlock(String(c ?? ''), true)
                  : normalizeTableCellText(String(c ?? ''), cols[cIdx] || '', tplSec.title)
              )
            : [
                dashOnly
                  ? normalizeTextBlock(String(r ?? ''), true)
                  : normalizeTableCellText(String(r ?? ''), cols[0] || '', tplSec.title),
              ];
          while (arr.length < cols.length) arr.push('');
          return arr.slice(0, cols.length);
        });
        const finalRows = normalizeImplementationTableRows(
          normalizedRows.length > 0 ? normalizedRows : [cols.map(() => '')],
          cols,
          tplSec.title,
          implTargetMinutes
        );
        return {
          sectionId: tplSec.id,
          order: tplSec.order,
          title: tplSec.title,
          type: 'table',
          columns: cols,
          rows: finalRows,
        };
      }

      if (tplSec.type === 'list') {
        const rawItems = Array.isArray(matched.listItems)
          ? matched.listItems.map(String)
          : matched.contentText
            ? String(matched.contentText).split('\n')
            : [];
        const items = normalizeSectionListItems(rawItems, tplSec.title);
        return {
          sectionId: tplSec.id,
          order: tplSec.order,
          title: tplSec.title,
          type: 'list',
          listItems: items,
        };
      }

      const rawTextVal =
        typeof matched.contentText === 'string' && matched.contentText.trim()
          ? matched.contentText.trim()
          : Array.isArray(matched.listItems)
            ? matched.listItems.map(String).join('\n')
            : '';

      return {
        sectionId: tplSec.id,
        order: tplSec.order,
        title: tplSec.title,
        type: 'text',
        contentText: normalizeSectionText(rawTextVal, tplSec.title),
      };
    });

    const now = new Date().toISOString();
    const lessonPlan: GeneratedLessonPlan = {
      id: `lp_${curriculum.id}_${lesson.id}`,
      curriculumId: curriculum.id,
      chapterId: chapter.id,
      chapterTitle: formatChapterDisplayTitle(chapter.order, chapter.title),
      lessonId: lesson.id,
      lessonOrder: lesson.order,
      lessonTitle: lesson.title,
      courseName: curriculum.courseName,
      courseCode: curriculum.courseCode,
      templateId: template.id,
      templateName: template.templateName,
      lessonTypeLabel,
      durationHours: duration.teachingHours,
      durationMinutes: totalMinutes,
      headerValues,
      sections: finalSections,
      createdAt: now,
      updatedAt: now,
    };

    res.json({ lessonPlan });
  } catch (err: unknown) {
    console.error('Generate lesson error:', err);
    const { status, message } = formatAiError(err);
    res.status(status).json({ error: message });
  }
});

// Ensure all /api errors (e.g. PayloadTooLargeError) always return JSON rather than HTML
app.use('/api', (err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error('API middleware error:', err);
  const status =
    typeof err === 'object' && err !== null && 'status' in err && typeof (err as { status: unknown }).status === 'number'
      ? (err as { status: number }).status
      : 500;
  const msg = err instanceof Error ? err.message : 'Lỗi máy chủ khi xử lý yêu cầu.';
  res.status(status).json({ error: msg });
});

// Setup Vite middleware in dev or static serving in production
async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`VKTECH-LessonPro server listening on http://localhost:${PORT}`);
  });
}

startServer();
