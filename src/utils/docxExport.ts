import {
  AlignmentType,
  BorderStyle,
  Document,
  Packer,
  PageBreak,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import JSZip from 'jszip';
import type { CoverPageInfo, GeneratedLessonPlan, ParsedCurriculum, ParsedTemplate } from '../types';
import {
  CLASS_STABILIZATION_ATTENDANCE_FIELD,
  CLASS_STABILIZATION_MINUTES,
  CLASS_STABILIZATION_PPE_FIELD,
  cleanClassStabilizationTitle,
  getImplementationTargetMinutes,
  getSelfEvaluationLines,
  isClassStabilizationSection,
  isContentColumnInImplementation,
  isNumberedSubHeading,
  isSelfEvaluationSection,
  isTeachingOrgHeadingSection,
  normalizeImplementationTableRows,
  normalizeSectionListItems,
  normalizeSectionText,
  normalizeTableCellText,
  normalizeTextBlock,
  parseFormattedLine,
  resolveLessonHeaderData,
  resolveMergedCoverLessonType,
  resolvePlanLessonTypeLabel,
  resolvePlanTemplate,
  shouldKeepSubheadingsRegular,
  shouldUseDashBulletsOnly,
  stripLessonTitlePrefix,
} from './lessonFormatting';

const FONT_NAME = 'Times New Roman';

export function sanitizeFilePart(input: string, maxLen = 45): string {
  const normalized = input
    .normalize('NFC')
    .replace(/[\\/:*?"<>|]/g, '')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
  return normalized.slice(0, maxLen) || 'TaiLieu';
}

export function buildLessonFileName(plan: GeneratedLessonPlan): string {
  const course = sanitizeFilePart(plan.courseName, 30);
  const chapter = sanitizeFilePart(plan.chapterTitle.split(':')[0] || 'Chuong', 18);
  const lesson = sanitizeFilePart(`Bai_${plan.lessonOrder}_${plan.lessonTitle}`, 40);
  return `GiaoAn_${course}_${chapter}_${lesson}.docx`;
}

export function buildBatchFileName(
  courseName: string,
  scopeLabel: string,
  ext: 'docx' | 'zip'
): string {
  const course = sanitizeFilePart(courseName, 35);
  const scope = sanitizeFilePart(scopeLabel, 30);
  return `GiaoAn_${course}_${scope}.${ext}`;
}

function triggerDownload(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

const TABLE_BORDERS = {
  top: { style: BorderStyle.SINGLE, size: 6, color: '1E293B' },
  bottom: { style: BorderStyle.SINGLE, size: 6, color: '1E293B' },
  left: { style: BorderStyle.SINGLE, size: 6, color: '1E293B' },
  right: { style: BorderStyle.SINGLE, size: 6, color: '1E293B' },
  insideHorizontal: { style: BorderStyle.SINGLE, size: 4, color: '64748B' },
  insideVertical: { style: BorderStyle.SINGLE, size: 4, color: '64748B' },
};

function createMultiLineParagraphs(
  text: string,
  options?: {
    bold?: boolean;
    italics?: boolean;
    size?: number;
    spacingAfter?: number;
    boldSubheadings?: boolean;
  }
): Paragraph[] {
  const lines = (text || '').split('\n');
  const allowBoldSub = options?.boldSubheadings ?? true;
  return lines.map((line) => {
    const parsed = parseFormattedLine(line, { boldSubheadings: allowBoldSub });
    const isBold = options?.bold ?? parsed.isBold;
    return new Paragraph({
      alignment: AlignmentType.BOTH,
      spacing: { after: options?.spacingAfter ?? 80, line: 276 },
      indent: parsed.kind === 'bullet' ? { left: 160, hanging: 160 } : undefined,
      children: [
        new TextRun({
          text: parsed.text,
          font: FONT_NAME,
          size: options?.size ?? 26, // 13pt = 26 half-points
          bold: isBold,
          italics: options?.italics,
          color: isBold ? '0B1F3A' : '0F172A',
        }),
      ],
    });
  });
}

function buildCoverPageElements(
  cover: CoverPageInfo,
  fallbackCourseName?: string,
  resolvedLessonType?: string
): Paragraph[] {
  const valOrDots = (val: string | undefined, dots: string) =>
    val && val.trim() ? val.trim() : dots;

  const mhMd = valOrDots(cover.courseLabel || fallbackCourseName, '.................................................................................................');
  const ctdt = valOrDots(cover.trainingProgram, '.....................................................................................................');
  const level = valOrDots(cover.level, '..........................................');
  const occupation = valOrDots(cover.occupation, '...........................................');
  const className = valOrDots(cover.className, '....................................');
  const cohort = valOrDots(cover.cohort, '............................');
  const faculty = valOrDots(cover.faculty, '.....................................');
  const lecturer = valOrDots(cover.lecturerName, '................................................................................');
  const academicYear = valOrDots(cover.academicYear, '..................................................................................................');
  const yearVal = cover.year && cover.year.trim() ? cover.year.trim() : '20.....';
  const lessonTypeText =
    stripLessonTitlePrefix(resolvedLessonType || cover.lessonType || '') || 'LÝ THUYẾT';

  const coverLine = (label: string, value: string, extraSpacingAfter = 140) =>
    new Paragraph({
      spacing: { after: extraSpacingAfter, line: 320 },
      indent: { left: 360 },
      children: [
        new TextRun({
          text: `${label}: `,
          font: FONT_NAME,
          size: 28, // 14pt
          bold: true,
          color: '0F172A',
        }),
        new TextRun({
          text: value,
          font: FONT_NAME,
          size: 28, // 14pt
          color: '0F172A',
        }),
      ],
    });

  return [
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 120, after: 40 },
      children: [
        new TextRun({
          text: 'ỦY BAN NHÂN DÂN THÀNH PHỐ BẮC NINH',
          font: FONT_NAME,
          size: 26, // 13pt
          color: '0F172A',
        }),
      ],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 1800 },
      children: [
        new TextRun({
          text: 'TRƯỜNG CAO ĐẲNG CÔNG NGHỆ VIỆT-HÀN BẮC GIANG',
          font: FONT_NAME,
          size: 26, // 13pt
          bold: true,
          color: '0B1F3A',
        }),
      ],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 140 },
      children: [
        new TextRun({
          text: 'GIÁO ÁN',
          font: FONT_NAME,
          size: 64, // 32pt
          bold: true,
          color: '0B1F3A',
        }),
      ],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 1500 },
      children: [
        new TextRun({
          text: lessonTypeText,
          font: FONT_NAME,
          size: 40, // 20pt
          bold: true,
          color: '0B1F3A',
        }),
      ],
    }),
    coverLine('MH/MĐ', mhMd),
    coverLine('CTĐT', ctdt),
    new Paragraph({
      spacing: { after: 140, line: 320 },
      indent: { left: 360 },
      children: [
        new TextRun({ text: 'Trình độ: ', font: FONT_NAME, size: 28, bold: true, color: '0F172A' }),
        new TextRun({ text: `${level}    `, font: FONT_NAME, size: 28, color: '0F172A' }),
        new TextRun({ text: 'Nghề: ', font: FONT_NAME, size: 28, bold: true, color: '0F172A' }),
        new TextRun({ text: occupation, font: FONT_NAME, size: 28, color: '0F172A' }),
      ],
    }),
    new Paragraph({
      spacing: { after: 140, line: 320 },
      indent: { left: 360 },
      children: [
        new TextRun({ text: 'Lớp: ', font: FONT_NAME, size: 28, bold: true, color: '0F172A' }),
        new TextRun({ text: `${className}    `, font: FONT_NAME, size: 28, color: '0F172A' }),
        new TextRun({ text: 'Khóa: ', font: FONT_NAME, size: 28, bold: true, color: '0F172A' }),
        new TextRun({ text: cohort, font: FONT_NAME, size: 28, color: '0F172A' }),
      ],
    }),
    coverLine('Khoa', faculty),
    coverLine('Họ và tên Nhà giáo', lecturer),
    coverLine('Năm học', academicYear, 1700),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 120 },
      children: [
        new TextRun({
          text: `TP. Bắc Ninh, năm ${yearVal}`,
          font: FONT_NAME,
          size: 26, // 13pt
          italics: true,
          color: '0F172A',
        }),
      ],
    }),
    new Paragraph({ children: [new PageBreak()] }),
  ];
}

function buildLessonDocElements(
  plan: GeneratedLessonPlan,
  template?: ParsedTemplate | null,
  curriculum?: ParsedCurriculum | null,
  coverPage?: CoverPageInfo | null
): (Paragraph | Table)[] {
  const elements: (Paragraph | Table)[] = [];
  const header = resolveLessonHeaderData(plan, curriculum, coverPage, template);

  // Main Lesson Title (e.g., GIÁO ÁN LÝ THUYẾT)
  elements.push(
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 40, after: 140 },
      children: [
        new TextRun({
          text: header.docTitle,
          font: FONT_NAME,
          size: 32, // 16pt
          bold: true,
          color: '0B1F3A',
        }),
      ],
    })
  );

  // Row 1: GIÁO ÁN SỐ & Thời gian thực hiện (borderless 2-column layout)
  const noBorder = {
    top: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
    bottom: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
    left: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
    right: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
    insideHorizontal: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
    insideVertical: { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' },
  };

  elements.push(
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      layout: TableLayoutType.FIXED,
      borders: noBorder,
      rows: [
        new TableRow({
          children: [
            new TableCell({
              width: { size: 42, type: WidthType.PERCENTAGE },
              margins: { top: 20, bottom: 40, left: 0, right: 80 },
              children: [
                new Paragraph({
                  children: [
                    new TextRun({
                      text: 'GIÁO ÁN SỐ: ',
                      font: FONT_NAME,
                      size: 26,
                      bold: true,
                      color: '0F172A',
                    }),
                    new TextRun({
                      text: header.lessonNumber || '............................',
                      font: FONT_NAME,
                      size: 26,
                      color: '0F172A',
                    }),
                  ],
                }),
              ],
            }),
            new TableCell({
              width: { size: 58, type: WidthType.PERCENTAGE },
              margins: { top: 20, bottom: 40, left: 80, right: 0 },
              children: [
                new Paragraph({
                  children: [
                    new TextRun({
                      text: 'Thời gian thực hiện: ',
                      font: FONT_NAME,
                      size: 26,
                      bold: true,
                      color: '0F172A',
                    }),
                    new TextRun({
                      text: header.duration || '........................................................',
                      font: FONT_NAME,
                      size: 26,
                      color: '0F172A',
                    }),
                  ],
                }),
              ],
            }),
          ],
        }),
      ],
    })
  );

  // Standard Header Lines 2, 3, 4
  const addHeaderLine = (label: string, value: string, boldValue = false) => {
    elements.push(
      new Paragraph({
        spacing: { after: 60, line: 276 },
        children: [
          new TextRun({
            text: `${label}: `,
            font: FONT_NAME,
            size: 26,
            bold: true,
            color: '0F172A',
          }),
          new TextRun({
            text: value,
            font: FONT_NAME,
            size: 26,
            bold: boldValue,
            color: boldValue ? '0B1F3A' : '0F172A',
          }),
        ],
      })
    );
  };

  addHeaderLine(
    'Tên chương/bài học trước',
    header.previousLesson || '................................................................................................................'
  );
  addHeaderLine(
    'Thực hiện ngày/từ ngày',
    header.executionDate || '....................................................................................................................'
  );
  addHeaderLine('TÊN BÀI', header.lessonName, true);

  for (const [k, v] of header.extraEntries) {
    if (v && v.trim()) {
      addHeaderLine(k, v.trim());
    }
  }

  // Spacing before sections
  elements.push(new Paragraph({ spacing: { after: 140 } }));

  // Sections strictly in template order
  const sortedSections = [...plan.sections].sort((a, b) => a.order - b.order);
  const implTargetMinutes = getImplementationTargetMinutes(
    plan.durationMinutes,
    plan.sections
  );

  for (const sec of sortedSections) {
    if (isClassStabilizationSection(sec.title) && sec.type !== 'table') {
      elements.push(
        new Paragraph({
          spacing: { before: 180, after: 80 },
          children: [
            new TextRun({
              text: `${cleanClassStabilizationTitle(sec.title)}            `,
              font: FONT_NAME,
              size: 26,
              bold: true,
              color: '0B1F3A',
            }),
            new TextRun({
              text: 'Thời gian: ',
              font: FONT_NAME,
              size: 26,
              bold: true,
              color: '0F172A',
            }),
            new TextRun({
              text: `${CLASS_STABILIZATION_MINUTES} phút`,
              font: FONT_NAME,
              size: 26,
              bold: false,
              color: '0F172A',
            }),
          ],
        })
      );
      for (const bulletLine of [
        CLASS_STABILIZATION_ATTENDANCE_FIELD,
        CLASS_STABILIZATION_PPE_FIELD,
      ]) {
        elements.push(
          new Paragraph({
            alignment: AlignmentType.BOTH,
            spacing: { after: 60, line: 276 },
            indent: { left: 160, hanging: 160 },
            children: [
              new TextRun({
                text: bulletLine,
                font: FONT_NAME,
                size: 26,
                color: '0F172A',
              }),
            ],
          })
        );
      }
      continue;
    }

    // Section Heading
    elements.push(
      new Paragraph({
        spacing: { before: 180, after: isTeachingOrgHeadingSection(sec.title) ? 60 : 100 },
        children: [
          new TextRun({
            text: sec.title,
            font: FONT_NAME,
            size: 26, // 13pt
            bold: true,
            color: '0B1F3A',
          }),
        ],
      })
    );

    if (isTeachingOrgHeadingSection(sec.title) && sec.type !== 'table') {
      continue;
    }

    if (isSelfEvaluationSection(sec.title)) {
      const evalLines = getSelfEvaluationLines(sec);
      for (const evalLine of evalLines) {
        elements.push(
          new Paragraph({
            alignment: AlignmentType.LEFT,
            spacing: { after: 90, line: 280 },
            children: [
              new TextRun({
                text: evalLine,
                font: FONT_NAME,
                size: 26, // 13pt
                bold: false,
                color: '0F172A',
              }),
            ],
          })
        );
      }
      continue;
    }

    if (sec.type === 'table' && sec.columns && sec.columns.length > 0) {
      const colCount = sec.columns.length;
      const colWidths = sec.columns.map((col) => {
        const lower = col.toLowerCase();
        if (lower === 'tt' || lower === 'stt') return 7;
        if (lower.includes('thời gian') || lower.includes('phút')) return 12;
        return Math.floor(81 / Math.max(1, colCount - 1));
      });
      const totalW = colWidths.reduce((a, b) => a + b, 0);
      const normalizedWidths = colWidths.map((w) => Math.round((w / totalW) * 100));

      const headerRow = new TableRow({
        tableHeader: true,
        children: sec.columns.map(
          (colName, cIdx) =>
            new TableCell({
              width: { size: normalizedWidths[cIdx], type: WidthType.PERCENTAGE },
              shading: { type: ShadingType.CLEAR, fill: 'E2ECF7', color: 'auto' },
              margins: { top: 100, bottom: 100, left: 100, right: 100 },
              children: [
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  children: [
                    new TextRun({
                      text: colName,
                      font: FONT_NAME,
                      size: 24,
                      bold: true,
                      color: '0B1F3A',
                    }),
                  ],
                }),
              ],
            })
        ),
      });

      const allowBoldSub = !shouldKeepSubheadingsRegular(sec.title);
      const dashOnly = shouldUseDashBulletsOnly(sec.title);
      const normalizedTableRows = normalizeImplementationTableRows(
        sec.rows || [],
        sec.columns,
        sec.title,
        implTargetMinutes
      );
      const bodyRows = normalizedTableRows.map(
        (row) =>
          new TableRow({
            children: sec.columns!.map((colName, cIdx) => {
              const cellText = row[cIdx] ?? '';
              const colLower = colName.toLowerCase();
              const isNarrowCenter =
                colLower === 'tt' ||
                colLower === 'stt' ||
                colLower.includes('thời gian') ||
                colLower.includes('phút');
              const normalizedCell = dashOnly
                ? normalizeTextBlock(cellText, true)
                : normalizeTableCellText(cellText, colName, sec.title);
              const cellAllowBoldSub =
                allowBoldSub && !isContentColumnInImplementation(colName, sec.title);
              return new TableCell({
                width: { size: normalizedWidths[cIdx], type: WidthType.PERCENTAGE },
                margins: { top: 90, bottom: 90, left: 100, right: 100 },
                children: normalizedCell.split('\n').map((line) => {
                  const parsed = parseFormattedLine(line, { boldSubheadings: cellAllowBoldSub });
                  const isSub = parsed.kind === 'subheading' && parsed.isBold;
                  return new Paragraph({
                    alignment: isNarrowCenter ? AlignmentType.CENTER : AlignmentType.BOTH,
                    spacing: { before: isSub ? 60 : 0, after: 50, line: 260 },
                    indent:
                      !isNarrowCenter && parsed.kind === 'bullet'
                        ? { left: 160, hanging: 120 }
                        : undefined,
                    children: [
                      new TextRun({
                        text: parsed.text,
                        font: FONT_NAME,
                        size: 24,
                        bold: parsed.isBold,
                        color: parsed.isBold ? '0B1F3A' : '0F172A',
                      }),
                    ],
                  });
                }),
              });
            }),
          })
      );

      elements.push(
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          layout: TableLayoutType.FIXED,
          borders: TABLE_BORDERS,
          rows: [headerRow, ...bodyRows],
        })
      );
      elements.push(new Paragraph({ spacing: { after: 120 } }));
    } else if (sec.type === 'list' && sec.listItems && sec.listItems.length > 0) {
      const allowBoldSub = !shouldKeepSubheadingsRegular(sec.title);
      const dashOnly = shouldUseDashBulletsOnly(sec.title);
      const cleanItems = normalizeSectionListItems(sec.listItems, sec.title);
      for (const cleanItem of cleanItems) {
        const isSub = !dashOnly && isNumberedSubHeading(cleanItem);
        const isBold = isSub && allowBoldSub;
        elements.push(
          new Paragraph({
            alignment: AlignmentType.BOTH,
            spacing: { before: isSub ? 80 : 0, after: 70, line: 276 },
            indent: isSub ? undefined : { left: 160, hanging: 160 },
            children: [
              new TextRun({
                text: isSub ? cleanItem : `- ${cleanItem}`,
                font: FONT_NAME,
                size: 26,
                bold: isBold,
                color: isBold ? '0B1F3A' : '0F172A',
              }),
            ],
          })
        );
      }
    } else {
      const content = normalizeSectionText(sec.contentText || '', sec.title);
      const allowBoldSub = !shouldKeepSubheadingsRegular(sec.title);
      elements.push(...createMultiLineParagraphs(content, { boldSubheadings: allowBoldSub }));
    }
  }

  // Signature block at bottom of lesson plan
  elements.push(new Paragraph({ spacing: { before: 180, after: 40 } }));
  elements.push(
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      layout: TableLayoutType.FIXED,
      borders: noBorder,
      rows: [
        new TableRow({
          children: [
            new TableCell({
              width: { size: 50, type: WidthType.PERCENTAGE },
              margins: { top: 20, bottom: 20, left: 40, right: 40 },
              children: [new Paragraph({ text: '' })],
            }),
            new TableCell({
              width: { size: 50, type: WidthType.PERCENTAGE },
              margins: { top: 20, bottom: 40, left: 40, right: 40 },
              children: [
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  children: [
                    new TextRun({
                      text: 'Ngày ..... tháng ..... năm 20.....',
                      font: FONT_NAME,
                      size: 25,
                      italics: true,
                      color: '0F172A',
                    }),
                  ],
                }),
              ],
            }),
          ],
        }),
        new TableRow({
          children: [
            new TableCell({
              width: { size: 50, type: WidthType.PERCENTAGE },
              margins: { top: 40, bottom: 20, left: 40, right: 40 },
              children: [
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  spacing: { after: 40 },
                  children: [
                    new TextRun({
                      text: 'TRƯỞNG KHOA/TỔ TRƯỞNG BM',
                      font: FONT_NAME,
                      size: 25,
                      bold: true,
                      color: '0B1F3A',
                    }),
                  ],
                }),
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  spacing: { after: 600 },
                  children: [
                    new TextRun({
                      text: '(Ký, ghi rõ họ tên)',
                      font: FONT_NAME,
                      size: 24,
                      italics: true,
                      color: '0F172A',
                    }),
                  ],
                }),
              ],
            }),
            new TableCell({
              width: { size: 50, type: WidthType.PERCENTAGE },
              margins: { top: 40, bottom: 20, left: 40, right: 40 },
              children: [
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  spacing: { after: 40 },
                  children: [
                    new TextRun({
                      text: 'GIẢNG VIÊN',
                      font: FONT_NAME,
                      size: 25,
                      bold: true,
                      color: '0B1F3A',
                    }),
                  ],
                }),
                new Paragraph({
                  alignment: AlignmentType.CENTER,
                  spacing: { after: 600 },
                  children: [
                    new TextRun({
                      text: '(Ký, ghi rõ họ tên)',
                      font: FONT_NAME,
                      size: 24,
                      italics: true,
                      color: '0F172A',
                    }),
                  ],
                }),
              ],
            }),
          ],
        }),
      ],
    })
  );

  return elements;
}

export async function createSingleLessonDocxBlob(
  plan: GeneratedLessonPlan,
  template?: ParsedTemplate | ParsedTemplate[] | null,
  coverPage?: CoverPageInfo | null,
  curriculum?: ParsedCurriculum | null
): Promise<Blob> {
  const matchedTemplate = resolvePlanTemplate(plan, template);
  const coverLessonType = resolvePlanLessonTypeLabel({
    coverPage,
    plan,
    template: matchedTemplate,
    curriculum,
  });
  const children: (Paragraph | Table)[] = [];
  if (coverPage && coverPage.includeCoverPage !== false) {
    children.push(...buildCoverPageElements(coverPage, plan.courseName, coverLessonType));
  }
  children.push(...buildLessonDocElements(plan, matchedTemplate, curriculum, coverPage));

  const doc = new Document({
    sections: [
      {
        properties: {
          page: {
            margin: {
              top: 1134, // 2cm
              right: 1134, // 2cm
              bottom: 1134, // 2cm
              left: 1417, // 2.5cm standard VN margin
            },
          },
        },
        children,
      },
    ],
  });
  return Packer.toBlob(doc);
}

export async function exportSingleLessonDocx(
  plan: GeneratedLessonPlan,
  template?: ParsedTemplate | ParsedTemplate[] | null,
  coverPage?: CoverPageInfo | null,
  curriculum?: ParsedCurriculum | null
): Promise<string> {
  const blob = await createSingleLessonDocxBlob(plan, template, coverPage, curriculum);
  const fileName = buildLessonFileName(plan);
  triggerDownload(blob, fileName);
  return fileName;
}

export async function exportMergedLessonsDocx(
  plans: GeneratedLessonPlan[],
  courseName: string,
  scopeLabel: string,
  template?: ParsedTemplate | ParsedTemplate[] | null,
  coverPage?: CoverPageInfo | null,
  curriculum?: ParsedCurriculum | null
): Promise<string> {
  if (plans.length === 0) {
    throw new Error('Không có giáo án nào để xuất.');
  }

  const mergedCoverType = resolveMergedCoverLessonType(
    coverPage,
    plans,
    template,
    curriculum
  );

  const allChildren: (Paragraph | Table)[] = [];
  if (coverPage && coverPage.includeCoverPage !== false) {
    allChildren.push(...buildCoverPageElements(coverPage, courseName, mergedCoverType));
  }
  plans.forEach((plan, index) => {
    if (index > 0) {
      allChildren.push(new Paragraph({ children: [new PageBreak()] }));
    }
    const matchedTemplate = resolvePlanTemplate(plan, template);
    allChildren.push(...buildLessonDocElements(plan, matchedTemplate, curriculum, coverPage));
  });

  const doc = new Document({
    sections: [
      {
        properties: {
          page: {
            margin: {
              top: 1134,
              right: 1134,
              bottom: 1134,
              left: 1417,
            },
          },
        },
        children: allChildren,
      },
    ],
  });

  const blob = await Packer.toBlob(doc);
  const fileName = buildBatchFileName(courseName, `${scopeLabel}_TongHop`, 'docx');
  triggerDownload(blob, fileName);
  return fileName;
}

export async function exportSeparateLessonsZip(
  plans: GeneratedLessonPlan[],
  courseName: string,
  scopeLabel: string,
  template?: ParsedTemplate | ParsedTemplate[] | null,
  coverPage?: CoverPageInfo | null,
  curriculum?: ParsedCurriculum | null
): Promise<string> {
  if (plans.length === 0) {
    throw new Error('Không có giáo án nào để xuất.');
  }

  if (plans.length === 1) {
    return exportSingleLessonDocx(plans[0], template, coverPage, curriculum);
  }

  const zip = new JSZip();
  for (const plan of plans) {
    const blob = await createSingleLessonDocxBlob(plan, template, coverPage, curriculum);
    const fileName = buildLessonFileName(plan);
    zip.file(fileName, blob);
  }

  const zipBlob = await zip.generateAsync({ type: 'blob' });
  const zipName = buildBatchFileName(courseName, `${scopeLabel}_TungBai`, 'zip');
  triggerDownload(zipBlob, zipName);
  return zipName;
}
