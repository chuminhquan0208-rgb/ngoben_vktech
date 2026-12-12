import type {
  CoverPageInfo,
  GeneratedLessonPlan,
  ParsedCurriculum,
  ParsedTemplate,
  TeachingTimeMode,
} from '../types';

export interface ParsedFormattedLine {
  kind: 'subheading' | 'bullet' | 'plain';
  text: string;
  isBold: boolean;
}

const LEADING_BULLET_RE = /^\s*(?:[-–—•●◦▪○*+]\s+)+/;
const NUMBERED_SUBHEADING_RE =
  /^(?:\d{1,2}(?:[.,]\d{1,2}){0,3}[.:)]\s*\S|[1-9]\d?(?:[.,]\d{1,2})+\s+(?:[-–—]\s*)?[A-ZÀÁẢÃẠĂẰẮẲẴẶÂẦẤẨẪẬÈÉẺẼẸÊỀẾỂỄỆÌÍỈĨỊÒÓỎÕỌÔỒỐỔỖỘƠỜỚỞỠỢÙÚỦŨỤƯỪỨỬỮỰỲÝỶỸỴĐ])/;
const ROMAN_SUBHEADING_RE = /^(?:I|II|III|IV|V|VI|VII|VIII|IX|X)\.\s+\S/;
const LETTER_SUBHEADING_RE = /^[A-ZĐ](?:\.\s+(?![A-Z]\.)|\)\s+|\s+-\s+)\S/;
const LOWER_LETTER_PAREN_RE = /^[a-dđ][.)]\s+\S/;
const BOLD_WRAPPED_RE = /^\*\*(.+)\*\*$/;

function canonicalizeSubheading(raw: string): string | null {
  const noBold = (raw || '').replace(/\*\*/g, '').trim();
  if (!noBold) return null;

  // Strip leading bullet even if stuck directly before multi-level numbers like "-1.1. ..." or "- 1.1. ..."
  const stripped = noBold
    .replace(/^\s*[-–—•●◦▪○*+]\s*(?=\d{1,2}[.,]\d{1,2}|[A-ZĐ]\.\s|\d{1,2}[.)]\s|[a-dđ][.)]\s)/, '')
    .replace(LEADING_BULLET_RE, '')
    .trim();

  // Multi-level subheading with dot/colon/paren: 1.1. Tên, 1.1.Tên, 1.1: Tên, 1.1) Tên, 1.1. - Tên
  const multiDotMatch = stripped.match(
    /^(\d{1,2}(?:[.,]\d{1,2}){1,3})\s*([.:)])\s*(?:[-–—]\s*)?(.+)$/
  );
  if (multiDotMatch) {
    const nums = multiDotMatch[1].replace(/,/g, '.');
    const punct = multiDotMatch[2] === ')' ? ')' : '.';
    const title = multiDotMatch[3].replace(LEADING_BULLET_RE, '').trim();
    if (title) return `${nums}${punct} ${title}`;
  }

  // Multi-level subheading without trailing dot: 1.1 Tên, 1.1 - Tên
  const multiSpaceMatch = stripped.match(
    /^(\d{1,2}(?:[.,]\d{1,2}){1,3})\s+(?:[-–—]\s*)?([A-ZÀÁẢÃẠĂẰẮẲẴẶÂẦẤẨẪẬÈÉẺẼẸÊỀẾỂỄỆÌÍỈĨỊÒÓỎÕỌÔỒỐỔỖỘƠỜỚỞỠỢÙÚỦŨỤƯỪỨỬỮỰỲÝỶỸỴĐ].*)$/
  );
  if (multiSpaceMatch) {
    const nums = multiSpaceMatch[1].replace(/,/g, '.');
    const title = multiSpaceMatch[2].replace(LEADING_BULLET_RE, '').trim();
    if (title) return `${nums}. ${title}`;
  }

  // Single-level numbered subheading: 1. Kiến thức, 1) Kiến thức, 1. - Kiến thức
  const singleNumMatch = stripped.match(/^(\d{1,2})([.)])\s*(?:[-–—]\s*)?(\S.*)$/);
  if (singleNumMatch) {
    return `${singleNumMatch[1]}${singleNumMatch[2]} ${singleNumMatch[3].trim()}`;
  }

  if (
    ROMAN_SUBHEADING_RE.test(stripped) ||
    LETTER_SUBHEADING_RE.test(stripped) ||
    LOWER_LETTER_PAREN_RE.test(stripped)
  ) {
    return stripped;
  }

  return null;
}

function stripNoiDungPrefix(line: string): string {
  const cleaned = (line || '').replace(/\*\*/g, '').trim();
  if (!cleaned) return '';
  if (/^(?:[-–—•●◦▪○*+]\s*)?nội\s*dung(?:\s+chính)?\s*:?\s*$/i.test(cleaned)) {
    return '';
  }
  const matched = cleaned.match(
    /^(?:[-–—•●◦▪○*+]\s*)?nội\s*dung(?:\s+chính)?\s*(?:[:\-–—]\s*|\s+(?=\d{1,2}(?:[.,]\d{1,2})*[.:]?\s*))(.+)$/i
  );
  if (matched && matched[1]) {
    return matched[1].replace(LEADING_BULLET_RE, '').trim();
  }
  return line;
}

function matchesAnySubheading(cleanText: string): boolean {
  return (
    NUMBERED_SUBHEADING_RE.test(cleanText) ||
    ROMAN_SUBHEADING_RE.test(cleanText) ||
    LETTER_SUBHEADING_RE.test(cleanText) ||
    LOWER_LETTER_PAREN_RE.test(cleanText)
  );
}

export function isObjectivesSection(sectionTitle: string): boolean {
  return sectionTitle.toLowerCase().includes('mục tiêu');
}

export function shouldKeepSubheadingsRegular(sectionTitle: string): boolean {
  const lower = sectionTitle.toLowerCase();
  return (
    lower.includes('mục tiêu') ||
    lower.includes('đồ dùng') ||
    lower.includes('trang thiết bị') ||
    lower.includes('học liệu') ||
    lower.includes('phương tiện') ||
    lower.includes('dự liệu') ||
    lower.includes('phát sinh') ||
    lower.includes('rút kinh nghiệm')
  );
}

export function shouldUseDashBulletsOnly(sectionTitle: string): boolean {
  const lower = (sectionTitle || '').toLowerCase();
  return lower.includes('dự liệu') || lower.includes('phát sinh');
}

export function isTeachingOrgHeadingSection(sectionTitle: string): boolean {
  const lower = (sectionTitle || '').toLowerCase();
  return (
    lower.includes('tổ chức các hoạt động dạy') ||
    lower.includes('tổ chức hoạt động dạy')
  );
}

export function isClassStabilizationSection(sectionTitle: string): boolean {
  const lower = (sectionTitle || '').toLowerCase();
  return lower.includes('ổn định lớp');
}

export function cleanClassStabilizationTitle(sectionTitle: string): string {
  const cleaned = (sectionTitle || '')
    .replace(/\s*(?:\(|-|–)?\s*thời\s*gian\s*:?[^)]*\)?$/i, '')
    .replace(/\s*\(\s*\d+\s*phút\s*\)\s*$/i, '')
    .trim();
  return cleaned || sectionTitle || 'I. ỔN ĐỊNH LỚP HỌC';
}

export const CLASS_STABILIZATION_MINUTES = 5;
export const CLASS_STABILIZATION_TIME_LABEL = 'Thời gian: 5 phút';
export const CLASS_STABILIZATION_ATTENDANCE_FIELD =
  '- Điểm danh: Kiểm tra sĩ số HSSV tham dự, ghi sổ lên lớp';
export const CLASS_STABILIZATION_PPE_FIELD =
  '- Kiểm tra chuẩn bị/an toàn: Kiểm tra vở ghi, giáo trình; nhắc nội quy an toàn điện phòng máy.';
export const STANDARD_CLASS_STABILIZATION_TEXT = `${CLASS_STABILIZATION_TIME_LABEL}\n${CLASS_STABILIZATION_ATTENDANCE_FIELD}\n${CLASS_STABILIZATION_PPE_FIELD}`;

export const THEORY_MINUTES_PER_PERIOD = 45;
export const PRACTICE_MINUTES_PER_PERIOD = 60;

export interface ComputedLessonDuration {
  theoryHours: number;
  practiceHours: number;
  teachingHours: number;
  theoryMinutes: number;
  practiceMinutes: number;
  totalMinutes: number;
  breakdownLabel: string;
  isTeachable: boolean;
}

const SELF_STUDY_ONLY_TITLE_RE =
  /^\s*(?:tự\s*học|tự\s*nghiên\s*cứu|ôn\s*tập\s*tự\s*học|giờ\s*tự\s*học)\b/i;
const PRACTICE_TITLE_HINT_RE =
  /(?:thực\s*hành|thực\s*tập|thí\s*nghiệm|xưởng|lab\b|bài\s*tập\s*lớn|đồ\s*án)/i;

export function isPracticeLessonTitle(title: string): boolean {
  return PRACTICE_TITLE_HINT_RE.test(title || '');
}

export function appendLessonKindSuffix(title: string, kind: 'theory' | 'practice'): string {
  const clean = (title || '').trim();
  if (!clean) {
    return kind === 'theory' ? 'Bài học (Lý thuyết)' : 'Bài học (Thực hành)';
  }
  const hasTheorySuffix =
    /\(\s*l[ýy]\s*thuy[ếe]t[^)]*\)/i.test(clean) || /[-–:]\s*l[ýy]\s*thuy[ếe]t\s*$/i.test(clean);
  const hasPracticeSuffix =
    /\(\s*th[ựu]c\s*h[àa]nh[^)]*\)/i.test(clean) ||
    /[-–:]\s*th[ựu]c\s*h[àa]nh\s*$/i.test(clean);

  if (kind === 'theory') {
    if (hasTheorySuffix) return clean;
    const stripped = clean
      .replace(/\s*\(\s*th[ựu]c\s*h[àa]nh[^)]*\)\s*/gi, ' ')
      .replace(/\s*[-–]\s*th[ựu]c\s*h[àa]nh\s*$/i, '')
      .trim();
    return `${stripped} (Lý thuyết)`;
  }

  if (hasPracticeSuffix) return clean;
  const stripped = clean
    .replace(/\s*\(\s*l[ýy]\s*thuy[ếe]t[^)]*\)\s*/gi, ' ')
    .replace(/\s*[-–]\s*l[ýy]\s*thuy[ếe]t\s*$/i, '')
    .trim();
  return `${stripped} (Thực hành)`;
}

export function computeLessonDuration(
  lesson: {
    title?: string;
    hours: number;
    theoryHours?: number;
    practiceHours?: number;
  },
  options?: {
    teachingMode?: TeachingTimeMode;
    templateName?: string;
    curriculumTheoryHours?: number;
    curriculumPracticeHours?: number;
  }
): ComputedLessonDuration {
  const mode: TeachingTimeMode = options?.teachingMode || 'auto';
  const title = lesson.title || '';

  if (SELF_STUDY_ONLY_TITLE_RE.test(title)) {
    return {
      theoryHours: 0,
      practiceHours: 0,
      teachingHours: 0,
      theoryMinutes: 0,
      practiceMinutes: 0,
      totalMinutes: 0,
      breakdownLabel: 'Tiết tự học (không tính vào thời gian giảng dạy)',
      isTeachable: false,
    };
  }

  const hasSplit = lesson.theoryHours !== undefined || lesson.practiceHours !== undefined;
  let effectiveTh = 0;
  let effectivePr = 0;

  if (hasSplit) {
    const rawTh = Math.max(0, Number(lesson.theoryHours ?? 0) || 0);
    const rawPr = Math.max(0, Number(lesson.practiceHours ?? 0) || 0);
    if (mode === 'theory_only') {
      effectiveTh = rawTh;
      effectivePr = 0;
    } else if (mode === 'practice_only') {
      effectiveTh = 0;
      effectivePr = rawPr;
    } else {
      effectiveTh = rawTh;
      effectivePr = rawPr;
    }
  } else {
    const rawHours = Math.max(0, Number(lesson.hours) || 0);
    if (rawHours > 0) {
      const tplLower = (options?.templateName || '').toLowerCase();
      const currTh = options?.curriculumTheoryHours;
      const currPr = options?.curriculumPracticeHours;
      const inferredPractice =
        PRACTICE_TITLE_HINT_RE.test(title) ||
        (currTh === 0 && (currPr ?? 0) > 0) ||
        tplLower.includes('thực hành');

      if (mode === 'theory_only') {
        if (!inferredPractice) {
          effectiveTh = rawHours;
        }
      } else if (mode === 'practice_only') {
        if (inferredPractice || tplLower.includes('thực hành') || !(currPr === 0 && (currTh ?? 0) > 0)) {
          effectivePr = rawHours;
        }
      } else if (inferredPractice) {
        effectivePr = rawHours;
      } else {
        effectiveTh = rawHours;
      }
    }
  }

  const teachingHours = Number((effectiveTh + effectivePr).toFixed(2));
  const theoryMinutes = Math.round(effectiveTh * THEORY_MINUTES_PER_PERIOD);
  const practiceMinutes = Math.round(effectivePr * PRACTICE_MINUTES_PER_PERIOD);
  const totalMinutes = theoryMinutes + practiceMinutes;

  let breakdownLabel = 'Không có giờ giảng (tiết tự học không tính)';
  if (effectiveTh > 0 && effectivePr > 0) {
    breakdownLabel = `${effectiveTh} tiết LT × 45' + ${effectivePr} tiết TH × 60' = ${totalMinutes} phút`;
  } else if (effectiveTh > 0) {
    breakdownLabel = `${effectiveTh} tiết LT × 45' = ${totalMinutes} phút`;
  } else if (effectivePr > 0) {
    breakdownLabel = `${effectivePr} tiết TH × 60' = ${totalMinutes} phút`;
  }

  return {
    theoryHours: effectiveTh,
    practiceHours: effectivePr,
    teachingHours,
    theoryMinutes,
    practiceMinutes,
    totalMinutes,
    breakdownLabel,
    isTeachable: totalMinutes > 0,
  };
}

export function getImplementationTargetMinutes(
  durationMinutes: number,
  sections: { title: string }[]
): number {
  const hasStabilization = (sections || []).some((s) =>
    isClassStabilizationSection(s.title)
  );
  if (hasStabilization && durationMinutes > CLASS_STABILIZATION_MINUTES + 10) {
    return durationMinutes - CLASS_STABILIZATION_MINUTES;
  }
  return durationMinutes;
}

export function isSelfEvaluationSection(sectionTitle: string): boolean {
  const lower = (sectionTitle || '').toLowerCase();
  return (
    lower.includes('rút kinh nghiệm') ||
    lower.includes('tự nhận xét') ||
    lower.includes('tự đánh giá') ||
    lower.includes('đánh giá sau giờ')
  );
}

export const STANDARD_SELF_EVALUATION_LINES = [
  '1. Nội dung: ...............................................................................................................',
  '2. Hình thức tổ chức: ....................................................................................................',
  '3. Phương pháp: ..........................................................................................................',
  '4. Phương tiện, thời gian: .............................................................................................',
  '5. Điều chỉnh cho lần dạy sau: .....................................................................................',
];

export function isBlankDottedSelfEvaluationLines(lines: string[]): boolean {
  const trimmed = lines.map((l) => l.trim()).filter(Boolean);
  return (
    trimmed.length === 5 &&
    /^\s*1\.\s*nội dung\s*:\s*[.…_\s]{8,}$/i.test(trimmed[0] || '') &&
    /^\s*2\.\s*hình thức[^:]*:\s*[.…_\s]{8,}$/i.test(trimmed[1] || '') &&
    /^\s*3\.\s*phương pháp\s*:\s*[.…_\s]{8,}$/i.test(trimmed[2] || '') &&
    /^\s*4\.\s*phương tiện[^:]*:\s*[.…_\s]{8,}$/i.test(trimmed[3] || '') &&
    /^\s*5\.\s*điều chỉnh[^:]*:\s*[.…_\s]{8,}$/i.test(trimmed[4] || '')
  );
}

export function getSelfEvaluationLines(sec: {
  type: string;
  contentText?: string;
  listItems?: string[];
}): string[] {
  const rawLines =
    sec.type === 'list'
      ? (sec.listItems || []).map(String)
      : (sec.contentText || '').split('\n');
  const trimmed = rawLines.map((l) => l.trim()).filter(Boolean);
  if (isBlankDottedSelfEvaluationLines(trimmed)) {
    return trimmed;
  }
  return [...STANDARD_SELF_EVALUATION_LINES];
}

export function isNumberedSubHeading(line: string): boolean {
  const cleaned = line.trim().replace(LEADING_BULLET_RE, '').replace(/\*\*/g, '').trim();
  return matchesAnySubheading(cleaned);
}

export function normalizeLineText(line: string): string {
  const trimmed = line.trim();
  if (!trimmed) return '';

  // Check if line is wrapped in **...**
  const boldMatch = trimmed.match(BOLD_WRAPPED_RE);
  if (boldMatch) {
    const canonBold = canonicalizeSubheading(boldMatch[1]);
    if (canonBold) return canonBold;
    const inner = boldMatch[1].trim().replace(LEADING_BULLET_RE, '');
    return `**${inner}**`;
  }

  // Strip any accidental leading bullet before a numbered/lettered/Roman subheading
  const canon = canonicalizeSubheading(trimmed);
  if (canon) {
    return canon;
  }

  // Replace any round bullet symbols (•, ●, ◦, ▪, ○, *) with hyphen dash "- "
  if (/^[•●◦▪○*+]\s+/.test(trimmed)) {
    return `- ${trimmed.replace(/^[•●◦▪○*+]+\s*/, '')}`;
  }
  if (/^[–—]\s+/.test(trimmed)) {
    return `- ${trimmed.replace(/^[–—]+\s*/, '')}`;
  }

  return trimmed;
}

export function normalizeTextBlock(text: string, dashOnly = false): string {
  // Split inline "; - " or ". - " bullet chains onto separate lines
  const preSplit = (text || '').replace(/([.;:])\s+-\s+/g, '$1\n- ');
  const lines = preSplit
    .split('\n')
    .map((line) => normalizeLineText(line))
    .filter((line, idx, arr) => line !== '' || (idx > 0 && arr[idx - 1] !== ''));

  if (!dashOnly) {
    return lines.join('\n').trim();
  }

  // Convert numbered items (1., 2., 3., 4.) and plain lines into clean "- " bullet points
  const out: string[] = [];
  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const clean = trimmed
      .replace(LEADING_BULLET_RE, '')
      .replace(/\*\*/g, '')
      .replace(/^\d{1,2}(?:\.\d{1,2})?[.)]\s+/, '')
      .trim();
    if (!clean) continue;
    const parts = splitSentencesSafe(clean);
    for (const p of parts) {
      out.push(`- ${p}`);
    }
  }
  return out.join('\n').trim();
}

export function normalizeObjectivesText(text: string): string {
  const base = normalizeTextBlock(text, false);
  if (!base) return '';
  const lines = base
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  const out: string[] = [];
  for (const line of lines) {
    const cleanNoBold = line.replace(/\*\*/g, '').trim();
    const cleanNoBullet = cleanNoBold.replace(LEADING_BULLET_RE, '').trim();

    if (NUMBERED_SUBHEADING_RE.test(cleanNoBullet) || LETTER_SUBHEADING_RE.test(cleanNoBullet)) {
      const colonIdx = cleanNoBullet.indexOf(':');
      if (colonIdx !== -1 && colonIdx < 55) {
        const headingPart = cleanNoBullet.slice(0, colonIdx).trim();
        const restPart = cleanNoBullet.slice(colonIdx + 1).trim();
        out.push(headingPart);
        if (restPart) {
          for (const p of splitSentencesSafe(restPart)) {
            out.push(`- ${p}`);
          }
        }
      } else {
        out.push(cleanNoBullet.replace(/:$/, '').trim());
      }
      continue;
    }

    if (/^-\s+/.test(line)) {
      const body = line.replace(/^-\s+/, '').replace(/\*\*/g, '').trim();
      for (const p of splitSentencesSafe(body)) {
        out.push(`- ${p}`);
      }
      continue;
    }

    for (const p of splitSentencesSafe(cleanNoBold)) {
      out.push(`- ${p}`);
    }
  }
  return out.join('\n').trim();
}

export function normalizeSectionText(text: string, sectionTitle: string): string {
  if (shouldUseDashBulletsOnly(sectionTitle)) {
    return normalizeTextBlock(text, true);
  }
  if (isObjectivesSection(sectionTitle)) {
    return normalizeObjectivesText(text);
  }
  return normalizeTextBlock(text, false);
}

export function normalizeSectionListItems(items: string[], sectionTitle: string): string[] {
  const dashOnly = shouldUseDashBulletsOnly(sectionTitle);
  if (dashOnly) {
    const out: string[] = [];
    for (const raw of items) {
      const normalized = normalizeTextBlock(String(raw || ''), true);
      for (const line of normalized.split('\n')) {
        const clean = normalizeListItem(line, true);
        if (clean) out.push(clean);
      }
    }
    return out;
  }
  if (isObjectivesSection(sectionTitle)) {
    const normalized = normalizeObjectivesText(items.map(String).join('\n'));
    return normalized
      .split('\n')
      .map((line) => normalizeListItem(line, false))
      .filter(Boolean);
  }
  const out: string[] = [];
  for (const raw of items) {
    const clean = normalizeListItem(String(raw || ''), false);
    if (!clean) continue;
    if (matchesAnySubheading(clean)) {
      out.push(clean);
    } else {
      for (const p of splitSentencesSafe(clean)) {
        out.push(p);
      }
    }
  }
  return out;
}

function capitalizeFirstChar(s: string): string {
  const t = (s || '').trim();
  if (!t) return '';
  return t.charAt(0).toUpperCase() + t.slice(1);
}

function splitSentencesSafe(input: string, splitSemicolonAnyCase = false): string[] {
  const s = (input || '').trim();
  if (!s) return [];
  const parts: string[] = [];
  let start = 0;
  let parenDepth = 0;

  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '(') parenDepth++;
    else if (ch === ')' && parenDepth > 0) parenDepth--;

    if (parenDepth === 0 && (ch === '.' || ch === ';') && i + 1 < s.length && /\s/.test(s[i + 1])) {
      let nextIdx = i + 1;
      while (nextIdx < s.length && /\s/.test(s[nextIdx])) nextIdx++;
      if (nextIdx >= s.length) continue;

      const nextChar = s[nextIdx];
      const isUpperNext =
        /[A-ZÀÁẢÃẠĂẰẮẲẴẶÂẦẤẨẪẬÈÉẺẼẸÊỀẾỂỄỆÌÍỈĨỊÒÓỎÕỌÔỒỐỔỖỘƠỜỚỞỠỢÙÚỦŨỤƯỪỨỬỮỰỲÝỶỸỴĐ]/.test(
          nextChar
        );

      if (ch === ';') {
        if (!isUpperNext && !splitSemicolonAnyCase) continue;
        const piece = s.slice(start, i).trim();
        if (piece) parts.push(parts.length > 0 && splitSemicolonAnyCase ? capitalizeFirstChar(piece) : piece);
        start = nextIdx;
        i = nextIdx - 1;
        continue;
      }

      if (!isUpperNext) continue;

      const before = s.slice(start, i);
      if (
        /[a-zàáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ]{2,}\)?$/.test(
          before
        )
      ) {
        const piece = s.slice(start, i + 1).trim();
        if (piece) parts.push(piece);
        start = nextIdx;
        i = nextIdx - 1;
      }
    }
  }

  const tail = s.slice(start).trim();
  if (tail) parts.push(parts.length > 0 && splitSemicolonAnyCase ? capitalizeFirstChar(tail) : tail);
  return parts;
}

function splitInlineNumberedMarkers(line: string): string[] {
  const s = (line || '').trim();
  if (!s) return [];
  const markerMatches = s.match(/\(\d{1,2}\)\s+\S/g);
  if (!markerMatches || markerMatches.length < 1) return [s];
  const hasMultipleMarkers = markerMatches.length >= 2;
  const startsWithMarker1 = /^\(\s*1\s*\)\s+/.test(s);
  const introThenMarker1 = /^.+[:\-–]\s*\(\s*1\s*\)\s+/.test(s);
  if (!hasMultipleMarkers && !startsWithMarker1 && !introThenMarker1) {
    return [s];
  }
  return s
    .split(/(?:(?<=[:\-–;.,])\s*|\s+)(?=\(\d{1,2}\)\s+\S)/)
    .map((part) => part.replace(/[;,]$/, '').trim())
    .filter(Boolean);
}

export function normalizeTableCellText(
  text: string,
  colName = '',
  sectionTitle = ''
): string {
  const baseNormalized = normalizeTextBlock(text);
  if (!baseNormalized) return '';

  const colLower = colName.toLowerCase();
  const isIndexOrTime =
    colLower === 'tt' ||
    colLower === 'stt' ||
    colLower.includes('thời gian') ||
    colLower.includes('phút');
  if (isIndexOrTime) {
    return baseNormalized;
  }

  const secLower = sectionTitle.toLowerCase();
  const isHssvCol =
    colLower.includes('hs') ||
    colLower.includes('học sinh') ||
    colLower.includes('sinh viên') ||
    colLower.includes('hssv');
  const isGvCol =
    colLower.includes('gv') ||
    colLower.includes('giáo viên') ||
    colLower.includes('giảng viên');
  const isActivityCol = colLower.includes('hoạt động') || isGvCol || isHssvCol;
  const isContentCol = colLower.includes('nội dung') || colLower.includes('trình tự') || colLower.includes('bước');
  const isImpl = isImplementationSection(sectionTitle);

  if (!isImpl && !isActivityCol && !isContentCol) {
    return baseNormalized;
  }

  const preLines = baseNormalized
    .split('\n')
    .map((l) => (isContentCol && !isActivityCol ? stripNoiDungPrefix(l) : l).trim())
    .filter(Boolean);

  const rawLines = isActivityCol
    ? preLines.flatMap((l) => splitInlineNumberedMarkers(l))
    : preLines;

  const result: string[] = [];

  rawLines.forEach((line, idx) => {
    const cleanNoBold = line.replace(/\*\*/g, '').trim();
    const cleanNoBullet = cleanNoBold.replace(LEADING_BULLET_RE, '').trim();

    // Handle "(1) ...", "(2) ..." items in activity columns
    const parenNumMatch = cleanNoBullet.match(/^(\(\d{1,2}\))\s+(.+)$/);
    if (isActivityCol && parenNumMatch) {
      const marker = parenNumMatch[1];
      const body = parenNumMatch[2].replace(/[;]$/, '').trim();
      if (isHssvCol) {
        const parts = splitSentencesSafe(body, true);
        for (const p of parts) {
          result.push(`- ${capitalizeFirstChar(p)}`);
        }
      } else {
        result.push(`${marker} ${body}`);
      }
      return;
    }

    // Preserve explicit bold headings or numbered/lettered/Roman subheadings without leading bullet
    const canonSub = canonicalizeSubheading(line);
    if (canonSub) {
      result.push(canonSub);
      return;
    }
    if (BOLD_WRAPPED_RE.test(line)) {
      result.push(line);
      return;
    }

    // Preserve a concise step label on the first line of the Nội dung column (e.g. "Ổn định lớp:" or "Kiểm tra bài cũ")
    if (
      isContentCol &&
      !isActivityCol &&
      idx === 0 &&
      cleanNoBold.length <= 65 &&
      !cleanNoBold.startsWith('- ') &&
      !cleanNoBold.includes('. ') &&
      (cleanNoBold.endsWith(':') || rawLines.length > 1 || cleanNoBold.split(/\s+/).length <= 8)
    ) {
      result.push(cleanNoBold);
      return;
    }

    // Already starts with "- ": split overly long merged sentences if any
    if (/^-\s+/.test(line)) {
      const body = line.replace(/^-\s+/, '').trim();
      const parts = splitSentencesSafe(body, isActivityCol);
      for (const p of parts) {
        result.push(`- ${p}`);
      }
      return;
    }

    // Plain sentence(s) in an implementation row column -> convert to dash bullet items
    const parts = splitSentencesSafe(cleanNoBold, isActivityCol);
    for (const p of parts) {
      result.push(`- ${p}`);
    }
  });

  return result.join('\n').trim();
}

export function normalizeListItem(item: string, dashOnly = false): string {
  const trimmed = (item || '').trim();
  if (!trimmed) return '';
  if (!dashOnly) {
    const canon = canonicalizeSubheading(trimmed);
    if (canon) return canon;
  }
  let withoutBullet = trimmed.replace(LEADING_BULLET_RE, '').replace(/\*\*/g, '').trim();
  if (dashOnly) {
    withoutBullet = withoutBullet.replace(/^\d{1,2}(?:\.\d{1,2})?[.)]\s+/, '').trim();
  }
  if (matchesAnySubheading(withoutBullet)) {
    return withoutBullet;
  }
  return withoutBullet;
}

export function parseFormattedLine(
  line: string,
  options?: { boldSubheadings?: boolean }
): ParsedFormattedLine {
  const boldSubheadings = options?.boldSubheadings ?? true;
  const trimmed = (line || '').trim();
  if (!trimmed) {
    return { kind: 'plain', text: '', isBold: false };
  }

  const boldMatch = trimmed.match(BOLD_WRAPPED_RE);
  if (boldMatch) {
    const canonBold = canonicalizeSubheading(boldMatch[1]);
    const inner = canonBold || boldMatch[1].trim().replace(LEADING_BULLET_RE, '');
    return { kind: 'subheading', text: inner, isBold: boldSubheadings };
  }

  const canonSub = canonicalizeSubheading(trimmed);
  if (canonSub) {
    return {
      kind: 'subheading',
      text: canonSub,
      isBold: boldSubheadings,
    };
  }

  if (/^[-–—•●◦▪○*+]\s+/.test(trimmed)) {
    return {
      kind: 'bullet',
      text: `- ${trimmed.replace(LEADING_BULLET_RE, '').replace(/\*\*/g, '').trim()}`,
      isBold: false,
    };
  }

  return { kind: 'plain', text: trimmed.replace(/\*\*/g, ''), isBold: false };
}

export function formatLessonDisplayTitle(order: number, title: string): string {
  const clean = (title || '').trim();
  if (!clean) return `Bài ${order}`;
  if (/^(?:bài|buổi|tiết|chuyên\s*đề)\s*\d+\b/i.test(clean)) {
    return clean;
  }
  return `Bài ${order}: ${clean}`;
}

export function formatChapterDisplayTitle(order: number, title: string): string {
  const clean = (title || '').trim();
  if (!clean) return `Chương ${order}`;
  if (/^(?:chương|phần|mô\s*đun)\s*(?:\d+|[IVX]+)\b/i.test(clean)) {
    return clean;
  }
  return `Chương ${order}: ${clean}`;
}

export function findPreviousLessonLabel(
  curriculum: ParsedCurriculum | null | undefined,
  currentLessonId: string
): string {
  if (!curriculum || !curriculum.chapters?.length) return '';
  const flat: { chapterOrder: number; chapterTitle: string; lessonOrder: number; lessonTitle: string; id: string }[] = [];
  for (const ch of curriculum.chapters) {
    for (const ls of ch.lessons) {
      flat.push({
        chapterOrder: ch.order,
        chapterTitle: ch.title,
        lessonOrder: ls.order,
        lessonTitle: ls.title,
        id: ls.id,
      });
    }
  }
  const idx = flat.findIndex((item) => item.id === currentLessonId);
  if (idx <= 0) {
    return 'Không có (Bài mở đầu môn học)';
  }
  const prev = flat[idx - 1];
  const chLabel = formatChapterDisplayTitle(prev.chapterOrder, prev.chapterTitle).split(':')[0];
  const lsLabel = formatLessonDisplayTitle(prev.lessonOrder, prev.lessonTitle);
  return `${chLabel} - ${lsLabel}`;
}

export interface ResolvedLessonHeader {
  docTitle: string;
  lessonNumber: string;
  duration: string;
  previousLesson: string;
  executionDate: string;
  lessonName: string;
  extraEntries: [string, string][];
}

const COVER_PAGE_DUPLICATE_KEYWORDS = [
  'mh/mđ',
  'môn học',
  'mô đun',
  'tên môn',
  'tên mô đun',
  'ctđt',
  'chương trình đào tạo',
  'trình độ',
  'nghề',
  'lớp',
  'khóa',
  'khoa',
  'nhà giáo',
  'giảng viên',
  'giáo viên',
  'họ và tên',
  'họ tên',
  'năm học',
];

export function isCoverPageDuplicateField(fieldName: string): boolean {
  const lower = (fieldName || '').trim().toLowerCase();
  if (!lower) return false;
  if (lower === 'mh' || lower === 'mđ') return true;
  return COVER_PAGE_DUPLICATE_KEYWORDS.some((kw) => lower.includes(kw));
}

export function isImplementationSection(sectionTitle: string): boolean {
  const secLower = (sectionTitle || '').toLowerCase();
  return (
    secLower.includes('thực hiện bài học') ||
    secLower.includes('thực hiện bài thực hành') ||
    secLower.includes('thực hiện bài giảng') ||
    secLower.includes('trình tự thực hiện') ||
    secLower.includes('tổ chức thực hiện') ||
    secLower.includes('các bước thực hiện') ||
    secLower.includes('nội dung thực hành') ||
    secLower.includes('tiến trình')
  );
}

export function isContentColumnInImplementation(
  colName: string,
  sectionTitle: string
): boolean {
  const colLower = (colName || '').toLowerCase();
  const isImpl = isImplementationSection(sectionTitle);
  const isContent =
    colLower.includes('nội dung') ||
    colLower.includes('trình tự') ||
    colLower.includes('bước');
  return isImpl && isContent;
}

function stripRepeatedBHeader(rawText: string): { hadB: boolean; restLines: string[] } {
  const rawLines = (rawText || '')
    .split('\n')
    .map((l) => stripNoiDungPrefix(l))
    .map((l) => l.replace(/\*\*/g, '').trim())
    .filter(Boolean);

  let hadB = false;
  const restLines: string[] = [];

  for (const line of rawLines) {
    const noBullet = line.replace(LEADING_BULLET_RE, '').trim();
    if (
      /^b(?:\.\s*|\)\s*|\s+-\s*)giảng bài mới(?:\s*\([^)]*\))?[:.\s-]*$/i.test(noBullet) ||
      /^giảng bài mới(?:\s*\([^)]*\))?[:.\s-]*$/i.test(noBullet)
    ) {
      hadB = true;
      continue;
    }

    const prefixMatch = noBullet.match(
      /^(?:b(?:\.\s*|\)\s*|\s+-\s*))?giảng bài mới(?:\s*\([^)]*\))?\s*[:\-–—.]\s*(.+)$/i
    );
    if (prefixMatch && prefixMatch[1]) {
      hadB = true;
      const remainder = stripNoiDungPrefix(prefixMatch[1]).replace(LEADING_BULLET_RE, '').trim();
      if (remainder) restLines.push(remainder);
      continue;
    }

    restLines.push(line);
  }

  return { hadB, restLines };
}

function formatSubTopicContentCell(
  lines: string[],
  colName: string,
  sectionTitle: string
): string {
  const cleanedLines = lines
    .map((l) => stripNoiDungPrefix(l))
    .map((l) => l.replace(/\*\*/g, '').trim())
    .filter(Boolean)
    .map((l) => canonicalizeSubheading(l) || l);

  if (cleanedLines.length === 0) return '';
  return normalizeTableCellText(cleanedLines.join('\n'), colName, sectionTitle);
}

function parseMinutesValue(raw: string): number {
  const s = (raw || '').trim();
  if (!s) return 0;
  const match = s.match(/(\d+(?:[.,]\d+)?)/);
  if (!match) return 0;
  const val = Math.round(Number(match[1].replace(',', '.')));
  return Number.isFinite(val) && val > 0 ? val : 0;
}

function reconcileRowTimes(
  result: string[][],
  rowKinds: ('A' | 'B_HEADER' | 'B_SUB' | 'C' | 'D' | 'OTHER')[],
  timeColIdx: number,
  targetTotalMinutes: number
) {
  if (timeColIdx === -1 || targetTotalMinutes <= 0) return;

  const timedIndices: number[] = [];
  const subTopicIndices: number[] = [];

  rowKinds.forEach((kind, idx) => {
    if (kind === 'B_HEADER') {
      result[idx][timeColIdx] = '';
      return;
    }
    if (kind === 'A' || kind === 'B_SUB' || kind === 'C' || kind === 'D') {
      timedIndices.push(idx);
      if (kind === 'B_SUB') subTopicIndices.push(idx);
    }
  });

  // Fallback for Practice/custom template tables that do not use A/B/C/D step prefixes
  if (timedIndices.length === 0) {
    const customIndices: number[] = [];
    rowKinds.forEach((kind, idx) => {
      if (kind !== 'OTHER') return;
      const rowHasTime = parseMinutesValue(result[idx][timeColIdx]) > 0;
      const rowHasText = result[idx].some((cell, cIdx) => cIdx !== timeColIdx && String(cell || '').trim() !== '');
      const nonTimeFilledCount = result[idx].filter(
        (cell, cIdx) => cIdx !== timeColIdx && String(cell || '').trim() !== ''
      ).length;
      if (rowHasTime || (rowHasText && nonTimeFilledCount >= 2)) {
        customIndices.push(idx);
      }
    });
    if (customIndices.length === 0) return;

    const curMins = customIndices.map((idx) => parseMinutesValue(result[idx][timeColIdx]));
    const curSum = curMins.reduce((a, b) => a + b, 0);
    const reqStep5 = targetTotalMinutes % 5 === 0 && targetTotalMinutes >= customIndices.length * 5;
    if (curSum === targetTotalMinutes && curMins.every((m) => m > 0) && (!reqStep5 || curMins.every((m) => m % 5 === 0))) {
      customIndices.forEach((idx, i) => {
        result[idx][timeColIdx] = `${curMins[i]} phút`;
      });
      return;
    }

    const weights = customIndices.map((idx) => Math.max(1, parseMinutesValue(result[idx][timeColIdx]) || 1));
    const weightTotal = weights.reduce((a, b) => a + b, 0);
    const minUnit = reqStep5 ? 5 : 1;
    let used = 0;
    customIndices.forEach((idx, i) => {
      if (i === customIndices.length - 1) {
        const rem = Math.max(1, targetTotalMinutes - used);
        result[idx][timeColIdx] = `${rem} phút`;
      } else {
        const maxAvail = targetTotalMinutes - used - (customIndices.length - 1 - i) * minUnit;
        let val = (weights[i] / weightTotal) * targetTotalMinutes;
        val = reqStep5 ? Math.round(val / 5) * 5 : Math.round(val);
        val = Math.max(minUnit, Math.min(maxAvail, val));
        result[idx][timeColIdx] = `${val} phút`;
        used += val;
      }
    });
    return;
  }

  const currentMins = timedIndices.map((idx) => parseMinutesValue(result[idx][timeColIdx]));
  const currentSum = currentMins.reduce((a, b) => a + b, 0);
  const allPositive = currentMins.every((m) => m > 0);
  const enforceUniformAD = targetTotalMinutes >= 25;
  const requireStep5 = targetTotalMinutes % 5 === 0;

  const aAndDOk =
    !enforceUniformAD ||
    timedIndices.every((idx, i) => {
      if (rowKinds[idx] === 'A') return currentMins[i] === 10;
      if (rowKinds[idx] === 'D') return currentMins[i] === 5;
      return true;
    });
  const step5Ok = !requireStep5 || currentMins.every((m) => m % 5 === 0);

  if (currentSum === targetTotalMinutes && allPositive && aAndDOk && step5Ok) {
    timedIndices.forEach((idx, i) => {
      result[idx][timeColIdx] = `${currentMins[i]} phút`;
    });
    return;
  }

  // Uniform baseline: A = 10 phút, D = 5 phút; C & B_SUB in clean multiples of 5
  const assigned = new Map<number, number>();
  let fixedSum = 0;

  for (const idx of timedIndices) {
    const kind = rowKinds[idx];
    if (kind === 'B_SUB') continue;

    let m = parseMinutesValue(result[idx][timeColIdx]);
    if (kind === 'A') {
      m = enforceUniformAD ? 10 : Math.max(1, m || 5);
    } else if (kind === 'D') {
      m = enforceUniformAD ? 5 : Math.max(1, m || 5);
    } else if (kind === 'C') {
      if (m <= 0) {
        m = targetTotalMinutes >= 120 ? 15 : 10;
      } else if (requireStep5) {
        m = Math.max(5, Math.round(m / 5) * 5);
      }
    }
    assigned.set(idx, m);
    fixedSum += m;
  }

  // If there are no B_SUB rows, let C absorb remaining minutes so A=10, D=5, and total = targetTotalMinutes
  if (subTopicIndices.length === 0) {
    const cIndices = timedIndices.filter((idx) => rowKinds[idx] === 'C');
    if (cIndices.length > 0) {
      const aAndDSum = timedIndices
        .filter((idx) => rowKinds[idx] === 'A' || rowKinds[idx] === 'D')
        .reduce((acc, idx) => acc + (assigned.get(idx) ?? 0), 0);
      const remForC = Math.max(5, targetTotalMinutes - aAndDSum);
      assigned.set(cIndices[0], remForC);
      for (const idx of timedIndices) {
        const m = assigned.get(idx) ?? 0;
        result[idx][timeColIdx] = m > 0 ? `${m} phút` : '';
      }
      return;
    }
  }

  // Ensure A + C + D leaves at least 5 minutes (or 1 minute if tiny) per B_SUB
  const minSubUnit = requireStep5 && targetTotalMinutes >= timedIndices.length * 5 ? 5 : 1;
  if (subTopicIndices.length > 0 && fixedSum + subTopicIndices.length * minSubUnit > targetTotalMinutes) {
    const maxFixed = Math.max(1, targetTotalMinutes - subTopicIndices.length * minSubUnit);
    const cIdx = timedIndices.find((idx) => rowKinds[idx] === 'C');
    const aIdx = timedIndices.find((idx) => rowKinds[idx] === 'A');
    const dIdx = timedIndices.find((idx) => rowKinds[idx] === 'D');

    // First try trimming C down while keeping A=10 and D=5
    const fixedAD = (aIdx !== undefined ? assigned.get(aIdx) ?? 0 : 0) + (dIdx !== undefined ? assigned.get(dIdx) ?? 0 : 0);
    if (cIdx !== undefined && fixedAD + minSubUnit <= maxFixed) {
      let cVal = maxFixed - fixedAD;
      if (requireStep5) cVal = Math.max(5, Math.floor(cVal / 5) * 5);
      assigned.set(cIdx, cVal);
      fixedSum = fixedAD + cVal;
    } else {
      let running = 0;
      const fixedIndices = timedIndices.filter((idx) => rowKinds[idx] !== 'B_SUB');
      fixedIndices.forEach((idx, i) => {
        const m =
          i === fixedIndices.length - 1
            ? Math.max(1, maxFixed - running)
            : Math.max(1, Math.min(5, maxFixed - running));
        assigned.set(idx, m);
        running += m;
      });
      fixedSum = running;
    }
  }

  const distIndices = subTopicIndices.length > 0 ? subTopicIndices : timedIndices;
  const distTarget =
    subTopicIndices.length > 0 ? Math.max(subTopicIndices.length, targetTotalMinutes - fixedSum) : targetTotalMinutes;

  const rawWeights = distIndices.map((idx) => Math.max(1, parseMinutesValue(result[idx][timeColIdx]) || 1));
  const weightSum = rawWeights.reduce((a, b) => a + b, 0);
  const useStep5 = distTarget % 5 === 0 && distTarget >= distIndices.length * 5;
  const minUnit = useStep5 ? (distTarget >= distIndices.length * 10 ? 10 : 5) : 1;

  let allocated = 0;
  distIndices.forEach((idx, i) => {
    if (i === distIndices.length - 1) {
      const rem = Math.max(1, distTarget - allocated);
      assigned.set(idx, rem);
    } else {
      const maxForCurrent = distTarget - allocated - (distIndices.length - 1 - i) * minUnit;
      let val = (rawWeights[i] / weightSum) * distTarget;
      val = useStep5 ? Math.round(val / 5) * 5 : Math.round(val);
      val = Math.max(minUnit, Math.min(maxForCurrent, val));
      assigned.set(idx, val);
      allocated += val;
    }
  });

  for (const idx of timedIndices) {
    const m = assigned.get(idx) ?? 0;
    result[idx][timeColIdx] = m > 0 ? `${m} phút` : '';
  }
}

export function normalizeImplementationTableRows(
  rows: string[][],
  columns: string[],
  sectionTitle: string,
  targetTotalMinutes?: number
): string[][] {
  if (!isImplementationSection(sectionTitle) || !columns?.length || !rows?.length) {
    return rows;
  }

  const ttColIdx = columns.findIndex((col) => {
    const c = (col || '').trim().toLowerCase();
    return (
      c === 'tt' ||
      c === 'stt' ||
      c === 'st' ||
      c.includes('số tt') ||
      c.includes('thứ tự')
    );
  });
  const contentColIdx = columns.findIndex((col) =>
    isContentColumnInImplementation(col, sectionTitle)
  );
  const gvColIdx = columns.findIndex((col) => {
    const c = (col || '').toLowerCase();
    return c.includes('gv') || c.includes('giáo viên') || c.includes('giảng viên');
  });
  const hsColIdx = columns.findIndex((col) => {
    const c = (col || '').toLowerCase();
    return (
      c.includes('hs') ||
      c.includes('học sinh') ||
      c.includes('sinh viên') ||
      c.includes('hssv')
    );
  });
  const timeColIdx = columns.findIndex((col) => {
    const c = (col || '').toLowerCase();
    return c.includes('thời gian') || c.includes('phút');
  });

  if (contentColIdx === -1) {
    return rows;
  }

  const contentColName = columns[contentColIdx] || 'Nội dung';
  const result: string[][] = [];
  const rowKinds: ('A' | 'B_HEADER' | 'B_SUB' | 'C' | 'D' | 'OTHER')[] = [];
  let seenBHeader = false;
  let inBPhase = false;

  for (const row of rows) {
    const nextRow = [...row];
    while (nextRow.length < columns.length) nextRow.push('');
    const rawContent = String(nextRow[contentColIdx] ?? '');
    const firstLine =
      rawContent
        .split('\n')
        .map((l) => stripNoiDungPrefix(l).replace(LEADING_BULLET_RE, '').replace(/\*\*/g, '').trim())
        .find(Boolean) || '';
    const lowerFirst = firstLine.toLowerCase();

    const isStepA =
      /^a(?:\.\s*(?!\d)|\)\s*|\s+-\s*)/i.test(firstLine) ||
      lowerFirst.startsWith('dẫn nhập') ||
      lowerFirst.startsWith('khởi động');
    const isStepC =
      /^c(?:\.\s*(?!\d)|\)\s*|\s+-\s*)/i.test(firstLine) ||
      lowerFirst.startsWith('luyện tập') ||
      lowerFirst.startsWith('củng cố');
    const isStepD =
      /^d(?:\.\s*(?!\d)|\)\s*|\s+-\s*)/i.test(firstLine) ||
      lowerFirst.startsWith('hướng dẫn tự học') ||
      lowerFirst.startsWith('hướng dẫn về nhà');

    if (isStepA) {
      inBPhase = false;
      if (ttColIdx !== -1) nextRow[ttColIdx] = '1';
      result.push(nextRow);
      rowKinds.push('A');
      continue;
    }

    if (isStepC) {
      inBPhase = false;
      if (ttColIdx !== -1) nextRow[ttColIdx] = '3';
      result.push(nextRow);
      rowKinds.push('C');
      continue;
    }

    if (isStepD) {
      inBPhase = false;
      if (ttColIdx !== -1) nextRow[ttColIdx] = '4';
      result.push(nextRow);
      rowKinds.push('D');
      continue;
    }

    const bInfo = stripRepeatedBHeader(rawContent);

    if (!seenBHeader && bInfo.hadB) {
      seenBHeader = true;
      inBPhase = true;
      const hasTopicInSameRow = bInfo.restLines.some((l) =>
        NUMBERED_SUBHEADING_RE.test(l.replace(LEADING_BULLET_RE, '').trim())
      );

      if (hasTopicInSameRow) {
        const bHeaderRow = columns.map((_, idx) => {
          if (idx === ttColIdx) return '2';
          if (idx === contentColIdx) return 'B. Giảng bài mới';
          return '';
        });
        result.push(bHeaderRow);
        rowKinds.push('B_HEADER');

        if (ttColIdx !== -1) nextRow[ttColIdx] = '';
        nextRow[contentColIdx] = formatSubTopicContentCell(
          bInfo.restLines,
          contentColName,
          sectionTitle
        );
        result.push(nextRow);
        rowKinds.push('B_SUB');
      } else {
        if (ttColIdx !== -1) nextRow[ttColIdx] = '2';
        nextRow[contentColIdx] = 'B. Giảng bài mới';
        if (gvColIdx !== -1) nextRow[gvColIdx] = '';
        if (hsColIdx !== -1) nextRow[hsColIdx] = '';
        if (timeColIdx !== -1) nextRow[timeColIdx] = '';
        result.push(nextRow);
        rowKinds.push('B_HEADER');
      }
      continue;
    }

    // Sub-topic rows under B (or other non-A/C/D rows)
    if (inBPhase || seenBHeader || bInfo.hadB) {
      if (ttColIdx !== -1) nextRow[ttColIdx] = '';
      const candidateLines = bInfo.hadB
        ? bInfo.restLines
        : rawContent
            .split('\n')
            .map((l) => stripNoiDungPrefix(l).replace(/\*\*/g, '').trim())
            .filter(Boolean);

      if (candidateLines.length === 0 && bInfo.hadB) {
        const hasOtherContent = nextRow.some(
          (cell, idx) =>
            idx !== ttColIdx &&
            idx !== contentColIdx &&
            idx !== timeColIdx &&
            String(cell || '').trim() !== ''
        );
        if (!hasOtherContent) {
          continue;
        }
        nextRow[contentColIdx] = '';
      } else {
        nextRow[contentColIdx] = formatSubTopicContentCell(
          candidateLines,
          contentColName,
          sectionTitle
        );
      }
      result.push(nextRow);
      rowKinds.push('B_SUB');
    } else {
      result.push(nextRow);
      rowKinds.push('OTHER');
    }
  }

  rowKinds.forEach((kind, idx) => {
    if (kind === 'A' || kind === 'B_SUB' || kind === 'C' || kind === 'D' || kind === 'OTHER') {
      if (kind === 'OTHER') {
        result[idx][contentColIdx] = normalizeTableCellText(
          result[idx][contentColIdx],
          contentColName,
          sectionTitle
        );
      }
      if (gvColIdx !== -1) {
        result[idx][gvColIdx] = normalizeTableCellText(
          result[idx][gvColIdx],
          columns[gvColIdx],
          sectionTitle
        );
      }
      if (hsColIdx !== -1) {
        result[idx][hsColIdx] = normalizeTableCellText(
          result[idx][hsColIdx],
          columns[hsColIdx],
          sectionTitle
        );
      }
    }
  });

  if (targetTotalMinutes && targetTotalMinutes > 0 && timeColIdx !== -1) {
    reconcileRowTimes(result, rowKinds, timeColIdx, targetTotalMinutes);
  }

  return result;
}

export const AUTO_TEMPLATE_ID = '__auto__';

export type TemplateKind = 'theory' | 'practice' | 'integrated' | 'unknown';

function foldVietnamese(raw: string): string {
  return (raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[_\-.]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function detectTemplateKind(
  template?: Pick<ParsedTemplate, 'templateName' | 'sourceFileName'> | null
): TemplateKind {
  if (!template) return 'unknown';
  const nameFolded = foldVietnamese(template.templateName || '');
  const fileFolded = foldVietnamese(template.sourceFileName || '');
  const combined = `${nameFolded} ${fileFolded}`.trim();
  if (!combined) return 'unknown';

  const hasIntegrated = /\btich\s*hop\b/.test(combined);
  const hasPractice = /\bthuc\s*hanh\b|\bthuc\s*tap\b/.test(combined);
  const hasTheory = /\bly\s*thuyet\b/.test(combined);

  if (hasIntegrated || (hasPractice && hasTheory)) return 'integrated';
  if (hasPractice) return 'practice';
  if (hasTheory) return 'theory';
  return 'unknown';
}

export function templateKindToLabel(kind: TemplateKind): string {
  switch (kind) {
    case 'practice':
      return 'THỰC HÀNH';
    case 'integrated':
      return 'TÍCH HỢP';
    case 'theory':
      return 'LÝ THUYẾT';
    default:
      return '';
  }
}

export function stripLessonTitlePrefix(raw: string): string {
  return (raw || '')
    .trim()
    .toUpperCase()
    .replace(/^GIÁO\s+ÁN\s+/i, '')
    .trim();
}

export function detectLessonKind(
  lesson: {
    title?: string;
    hours: number;
    theoryHours?: number;
    practiceHours?: number;
  },
  curriculum?: Pick<ParsedCurriculum, 'theoryHours' | 'practiceHours'> | null,
  teachingMode: TeachingTimeMode = 'auto'
): TemplateKind {
  if (teachingMode === 'theory_only') return 'theory';
  if (teachingMode === 'practice_only') return 'practice';

  const hasSplit = lesson.theoryHours !== undefined || lesson.practiceHours !== undefined;
  if (hasSplit) {
    const th = Math.max(0, Number(lesson.theoryHours ?? 0) || 0);
    const pr = Math.max(0, Number(lesson.practiceHours ?? 0) || 0);
    if (th > 0 && pr > 0) return 'integrated';
    if (pr > 0) return 'practice';
    if (th > 0) return 'theory';
  }

  const title = lesson.title || '';
  if (
    PRACTICE_TITLE_HINT_RE.test(title) ||
    (curriculum?.theoryHours === 0 && (curriculum?.practiceHours ?? 0) > 0)
  ) {
    return 'practice';
  }
  return 'theory';
}

export function resolveTemplateForLesson(
  templates: ParsedTemplate[],
  selectedTemplateId: string | null | undefined,
  lesson: {
    title?: string;
    hours: number;
    theoryHours?: number;
    practiceHours?: number;
  },
  curriculum?: Pick<ParsedCurriculum, 'theoryHours' | 'practiceHours'> | null,
  teachingMode: TeachingTimeMode = 'auto'
): ParsedTemplate | null {
  if (!templates || templates.length === 0) return null;

  if (selectedTemplateId && selectedTemplateId !== AUTO_TEMPLATE_ID) {
    return templates.find((t) => t.id === selectedTemplateId) || templates[0];
  }

  const desiredKind = detectLessonKind(lesson, curriculum, teachingMode);
  const exactMatch = templates.find((t) => detectTemplateKind(t) === desiredKind);
  if (exactMatch) return exactMatch;

  if (desiredKind === 'integrated') {
    const th = Math.max(0, Number(lesson.theoryHours ?? 0) || 0);
    const pr = Math.max(0, Number(lesson.practiceHours ?? 0) || 0);
    const preferredFallback: TemplateKind = pr > th ? 'practice' : 'theory';
    const fallbackMatch = templates.find((t) => detectTemplateKind(t) === preferredFallback);
    if (fallbackMatch) return fallbackMatch;
  }

  return templates[0];
}

export function resolvePlanTemplate(
  plan: Pick<GeneratedLessonPlan, 'templateId' | 'templateName'>,
  templates?: ParsedTemplate[] | ParsedTemplate | null,
  fallbackTemplate?: ParsedTemplate | null
): ParsedTemplate | null {
  const list = Array.isArray(templates) ? templates : templates ? [templates] : [];
  if (plan.templateId) {
    const byId = list.find((t) => t.id === plan.templateId);
    if (byId) return byId;
  }
  if (plan.templateName) {
    const byName = list.find(
      (t) => t.templateName.trim().toLowerCase() === plan.templateName!.trim().toLowerCase()
    );
    if (byName) return byName;
  }
  if (fallbackTemplate) return fallbackTemplate;
  return list[0] || null;
}

export function resolvePlanLessonTypeLabel(params: {
  coverPage?: CoverPageInfo | null;
  plan?: Pick<GeneratedLessonPlan, 'lessonId' | 'lessonTypeLabel' | 'templateName' | 'headerValues'> | null;
  template?: ParsedTemplate | null;
  curriculum?: ParsedCurriculum | null;
}): string {
  const manualCover = stripLessonTitlePrefix(params.coverPage?.lessonType || '');
  if (manualCover) {
    return manualCover;
  }

  const tplKind = detectTemplateKind(params.template);
  if (tplKind !== 'unknown') {
    return templateKindToLabel(tplKind);
  }

  const explicitPlanLabel = stripLessonTitlePrefix(params.plan?.lessonTypeLabel || '');
  if (explicitPlanLabel) {
    return explicitPlanLabel;
  }

  if (params.plan?.templateName) {
    const fromPlanTplName = detectTemplateKind({ templateName: params.plan.templateName });
    if (fromPlanTplName !== 'unknown') {
      return templateKindToLabel(fromPlanTplName);
    }
  }

  if (params.curriculum && params.plan?.lessonId) {
    for (const ch of params.curriculum.chapters || []) {
      const foundLesson = (ch.lessons || []).find((l) => l.id === params.plan!.lessonId);
      if (foundLesson) {
        const lessonKind = detectLessonKind(foundLesson, params.curriculum, 'auto');
        const label = templateKindToLabel(lessonKind);
        if (label) return label;
      }
    }
  }

  return 'LÝ THUYẾT';
}

export function resolveMergedCoverLessonType(
  coverPage: CoverPageInfo | null | undefined,
  plans: GeneratedLessonPlan[],
  templates?: ParsedTemplate[] | ParsedTemplate | null,
  curriculum?: ParsedCurriculum | null
): string {
  const manualCover = stripLessonTitlePrefix(coverPage?.lessonType || '');
  if (manualCover) {
    return manualCover;
  }
  if (!plans || plans.length === 0) {
    return 'LÝ THUYẾT';
  }
  const labels = Array.from(
    new Set(
      plans.map((p) =>
        resolvePlanLessonTypeLabel({
          coverPage,
          plan: p,
          template: resolvePlanTemplate(p, templates),
          curriculum,
        })
      )
    )
  ).filter(Boolean);

  if (labels.length === 1) {
    return labels[0];
  }
  if (labels.includes('LÝ THUYẾT') && labels.includes('THỰC HÀNH')) {
    return 'LÝ THUYẾT - THỰC HÀNH';
  }
  return labels[0] || 'LÝ THUYẾT';
}

export function resolveLessonHeaderData(
  plan: GeneratedLessonPlan,
  curriculum?: ParsedCurriculum | null,
  coverPage?: CoverPageInfo | null,
  template?: ParsedTemplate | null
): ResolvedLessonHeader {
  const entries = Object.entries(plan.headerValues || {});
  const findVal = (keywords: string[]) => {
    for (const [k, v] of entries) {
      const lower = k.toLowerCase();
      if (keywords.some((kw) => lower.includes(kw))) {
        return v?.trim() || '';
      }
    }
    return '';
  };

  const lessonType = resolvePlanLessonTypeLabel({
    coverPage,
    plan,
    template,
    curriculum,
  });
  const docTitle = `GIÁO ÁN ${lessonType}`;

  const lessonNumber =
    findVal(['giáo án số', 'số giáo án']) || String(plan.lessonOrder).padStart(2, '0');
  const duration =
    findVal(['thời gian thực hiện', 'thời gian']) ||
    `${plan.durationHours} giờ (${plan.durationMinutes} phút)`;
  const previousLesson =
    findVal(['bài học trước', 'chương/bài', 'bài trước']) ||
    findPreviousLessonLabel(curriculum, plan.lessonId) ||
    '';
  const rawExecDate = findVal(['thực hiện ngày', 'từ ngày', 'ngày thực hiện']);
  const isPlaceholderExecDate =
    !rawExecDate ||
    /[.…]{2,}|chưa|theo\s*kế\s*hoạch|theo\s*lịch|tùy\s*lịch|tự\s*điền|giáo\s*viên\s*điền/i.test(
      rawExecDate
    );
  const executionDate = isPlaceholderExecDate ? '' : rawExecDate;
  const lessonName =
    findVal(['tên bài']) || formatLessonDisplayTitle(plan.lessonOrder, plan.lessonTitle);

  const standardKeywords = [
    'giáo án số',
    'số giáo án',
    'thời gian',
    'bài học trước',
    'chương/bài',
    'bài trước',
    'thực hiện ngày',
    'từ ngày',
    'ngày thực hiện',
    'tên bài',
  ];
  const extraEntries = entries.filter(([k]) => {
    const lower = k.toLowerCase();
    if (standardKeywords.some((kw) => lower.includes(kw))) return false;
    if (isCoverPageDuplicateField(k)) return false;
    return true;
  });

  return {
    docTitle,
    lessonNumber,
    duration,
    previousLesson,
    executionDate,
    lessonName,
    extraEntries,
  };
}
