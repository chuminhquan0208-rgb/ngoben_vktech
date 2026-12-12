export type DocCategory = 'template' | 'curriculum' | 'reference';

export interface UploadedDoc {
  id: string;
  category: DocCategory;
  fileName: string;
  fileType: 'docx' | 'pdf' | 'xlsx' | 'txt';
  sizeBytes: number;
  uploadedAt: string;
  rawText: string;
  htmlContent?: string;
  pageCount?: number;
  status: 'ready' | 'error';
  errorMessage?: string;
}

export interface ParsedReferenceTopic {
  id: string;
  order: number;
  lessonLabel: string;
  mainHeadings: string[];
  detailsSummary: string;
}

export interface ParsedReferenceOutline {
  id: string;
  sourceDocId: string;
  fileName: string;
  documentTitle: string;
  summary: string;
  topics: ParsedReferenceTopic[];
  updatedAt: string;
}

export interface LessonItem {
  id: string;
  order: number;
  title: string;
  hours: number;
  theoryHours?: number;
  practiceHours?: number;
  objectives: string;
  summary: string;
}

export interface ChapterItem {
  id: string;
  order: number;
  title: string;
  totalHours: number;
  lessons: LessonItem[];
}

export interface ParsedCurriculum {
  id: string;
  courseName: string;
  courseCode: string;
  level: string;
  totalHours: number;
  theoryHours?: number;
  practiceHours?: number;
  chapters: ChapterItem[];
  sourceDocId?: string;
  sourceFileName?: string;
  updatedAt: string;
}

export type TemplateSectionType = 'text' | 'list' | 'table';

export interface TemplateSection {
  id: string;
  order: number;
  title: string;
  type: TemplateSectionType;
  columns?: string[];
  guidance: string;
}

export interface ParsedTemplate {
  id: string;
  templateName: string;
  institutionHeader?: string;
  headerFields: string[];
  sections: TemplateSection[];
  sourceDocId?: string;
  sourceFileName?: string;
  updatedAt: string;
}

export interface GeneratedSection {
  sectionId: string;
  order: number;
  title: string;
  type: TemplateSectionType;
  contentText?: string;
  listItems?: string[];
  columns?: string[];
  rows?: string[][];
}

export interface GeneratedLessonPlan {
  id: string;
  curriculumId: string;
  chapterId: string;
  chapterTitle: string;
  lessonId: string;
  lessonOrder: number;
  lessonTitle: string;
  courseName: string;
  courseCode: string;
  templateId?: string;
  templateName?: string;
  lessonTypeLabel?: string;
  durationHours: number;
  durationMinutes: number;
  headerValues: Record<string, string>;
  sections: GeneratedSection[];
  createdAt: string;
  updatedAt: string;
}

export interface CoverPageInfo {
  lessonType: string;
  courseLabel: string;
  trainingProgram: string;
  level: string;
  occupation: string;
  className: string;
  cohort: string;
  faculty: string;
  lecturerName: string;
  academicYear: string;
  year: string;
  includeCoverPage: boolean;
}

export type MainTab = 'upload' | 'compose' | 'export';

export type GenerationScope = 'lesson' | 'chapter' | 'course';
export type ExportBundleMode = 'separate' | 'merged';
export type TeachingTimeMode = 'auto' | 'theory_only' | 'practice_only';

