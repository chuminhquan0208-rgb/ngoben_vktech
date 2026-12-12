import React, { useRef, useState } from 'react';
import {
  Upload,
  FileText,
  Trash2,
  RefreshCw,
  Eye,
  Sparkles,
  CheckCircle2,
  AlertTriangle,
  Plus,
  Edit3,
  Save,
  X,
  BookOpen,
  LayoutTemplate,
  FolderOpen,
  Loader2,
} from 'lucide-react';
import type {
  DocCategory,
  UploadedDoc,
  ParsedCurriculum,
  ParsedTemplate,
  ParsedReferenceOutline,
  ChapterItem,
  LessonItem,
  TemplateSection,
} from '../types';
import {
  computeLessonDuration,
  formatChapterDisplayTitle,
  formatLessonDisplayTitle,
  resolveTemplateForLesson,
} from '../utils/lessonFormatting';

interface UploadWorkspaceProps {
  documents: UploadedDoc[];
  curricula: ParsedCurriculum[];
  templates: ParsedTemplate[];
  referenceOutlines: ParsedReferenceOutline[];
  activeCurriculumId: string | null;
  activeTemplateId: string | null;
  onUploadFile: (file: File, category: DocCategory, replaceDocId?: string) => Promise<void>;
  onDeleteDoc: (docId: string) => Promise<void>;
  onAnalyzeCurriculum: (doc: UploadedDoc) => Promise<void>;
  onAnalyzeTemplate: (doc: UploadedDoc) => Promise<void>;
  onAnalyzeReference: (doc: UploadedDoc) => Promise<void>;
  onUpdateCurriculum: (curr: ParsedCurriculum) => Promise<void>;
  onUpdateTemplate: (tpl: ParsedTemplate) => Promise<void>;
  onSelectCurriculum: (id: string) => void;
  onSelectTemplate: (id: string) => void;
  onGoToCompose: () => void;
  uploadingCategory: DocCategory | null;
  analyzingCurriculum: boolean;
  analyzingTemplate: boolean;
  analyzingReference: boolean;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const UploadWorkspace: React.FC<UploadWorkspaceProps> = ({
  documents,
  curricula,
  templates,
  referenceOutlines,
  activeCurriculumId,
  activeTemplateId,
  onUploadFile,
  onDeleteDoc,
  onAnalyzeCurriculum,
  onAnalyzeTemplate,
  onAnalyzeReference,
  onUpdateCurriculum,
  onUpdateTemplate,
  onSelectCurriculum,
  onSelectTemplate,
  onGoToCompose,
  uploadingCategory,
  analyzingCurriculum,
  analyzingTemplate,
  analyzingReference,
}) => {
  const templateInputRef = useRef<HTMLInputElement>(null);
  const curriculumInputRef = useRef<HTMLInputElement>(null);
  const referenceInputRef = useRef<HTMLInputElement>(null);
  const replaceInputRef = useRef<HTMLInputElement>(null);

  const [replaceTarget, setReplaceTarget] = useState<{ id: string; category: DocCategory } | null>(
    null
  );
  const [previewDoc, setPreviewDoc] = useState<UploadedDoc | null>(null);
  const [selectedRefOutlineId, setSelectedRefOutlineId] = useState<string>('');
  const [editingCurriculum, setEditingCurriculum] = useState(false);
  const [draftCurriculum, setDraftCurriculum] = useState<ParsedCurriculum | null>(null);
  const [editingTemplate, setEditingTemplate] = useState(false);
  const [draftTemplate, setDraftTemplate] = useState<ParsedTemplate | null>(null);

  const templateDocs = documents.filter((d) => d.category === 'template');
  const curriculumDocs = documents.filter((d) => d.category === 'curriculum');
  const referenceDocs = documents.filter((d) => d.category === 'reference');

  const activeCurriculum =
    curricula.find((c) => c.id === activeCurriculumId) || curricula[0] || null;
  const activeTemplate =
    templates.find((t) => t.id === activeTemplateId) || templates[0] || null;
  const activeRefOutline =
    referenceOutlines.find((r) => r.id === selectedRefOutlineId) || referenceOutlines[0] || null;

  const handleFileChange = async (
    e: React.ChangeEvent<HTMLInputElement>,
    category: DocCategory,
    multiple = false
  ) => {
    const fileList = Array.from(e.target.files || []);
    e.target.value = '';
    if (fileList.length === 0) return;
    if (multiple) {
      for (const file of fileList) {
        await onUploadFile(file, category);
      }
    } else {
      await onUploadFile(fileList[0], category);
    }
  };

  const handleReplaceFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    const target = replaceTarget;
    setReplaceTarget(null);
    if (file && target) {
      await onUploadFile(file, target.category, target.id);
    }
  };

  const triggerReplace = (doc: UploadedDoc) => {
    setReplaceTarget({ id: doc.id, category: doc.category });
    replaceInputRef.current?.click();
  };

  // Start editing parsed curriculum
  const startEditCurriculum = () => {
    if (!activeCurriculum) return;
    setDraftCurriculum(JSON.parse(JSON.stringify(activeCurriculum)));
    setEditingCurriculum(true);
  };

  const saveEditCurriculum = async () => {
    if (!draftCurriculum) return;
    const nextChapters = draftCurriculum.chapters.map((ch) => {
      const chHours = Number(ch.lessons.reduce((sum, ls) => sum + (Number(ls.hours) || 0), 0).toFixed(2));
      return { ...ch, totalHours: chHours };
    });
    const sumTh = Number(
      nextChapters
        .reduce((s, ch) => s + ch.lessons.reduce((a, l) => a + (Number(l.theoryHours) || 0), 0), 0)
        .toFixed(2)
    );
    const sumPr = Number(
      nextChapters
        .reduce((s, ch) => s + ch.lessons.reduce((a, l) => a + (Number(l.practiceHours) || 0), 0), 0)
        .toFixed(2)
    );
    const sumTotal = Number(nextChapters.reduce((s, ch) => s + ch.totalHours, 0).toFixed(2));
    const hasSplit = nextChapters.some((ch) =>
      ch.lessons.some((l) => l.theoryHours !== undefined || l.practiceHours !== undefined)
    );

    const updated: ParsedCurriculum = {
      ...draftCurriculum,
      chapters: nextChapters,
      totalHours: sumTotal,
      ...(hasSplit ? { theoryHours: sumTh, practiceHours: sumPr } : {}),
      updatedAt: new Date().toISOString(),
    };
    await onUpdateCurriculum(updated);
    setEditingCurriculum(false);
    setDraftCurriculum(null);
  };

  // Start editing parsed template
  const startEditTemplate = () => {
    if (!activeTemplate) return;
    setDraftTemplate(JSON.parse(JSON.stringify(activeTemplate)));
    setEditingTemplate(true);
  };

  const saveEditTemplate = async () => {
    if (!draftTemplate) return;
    const updated: ParsedTemplate = {
      ...draftTemplate,
      updatedAt: new Date().toISOString(),
    };
    await onUpdateTemplate(updated);
    setEditingTemplate(false);
    setDraftTemplate(null);
  };

  const updateChapterField = (
    cIdx: number,
    field: keyof ChapterItem,
    value: string | number
  ) => {
    if (!draftCurriculum) return;
    const next = { ...draftCurriculum };
    const chapters = [...next.chapters];
    chapters[cIdx] = { ...chapters[cIdx], [field]: value };
    next.chapters = chapters;
    setDraftCurriculum(next);
  };

  const updateLessonField = (
    cIdx: number,
    lIdx: number,
    field: keyof LessonItem,
    value: string | number
  ) => {
    if (!draftCurriculum) return;
    const next = { ...draftCurriculum };
    const chapters = [...next.chapters];
    const lessons = [...chapters[cIdx].lessons];
    const current = { ...lessons[lIdx], [field]: value };
    if (field === 'theoryHours' || field === 'practiceHours') {
      const th = Math.max(0, Number(current.theoryHours ?? 0) || 0);
      const pr = Math.max(0, Number(current.practiceHours ?? 0) || 0);
      current.hours = Number((th + pr).toFixed(2));
    }
    lessons[lIdx] = current;
    chapters[cIdx] = { ...chapters[cIdx], lessons };
    next.chapters = chapters;
    setDraftCurriculum(next);
  };

  const addLessonToChapter = (cIdx: number) => {
    if (!draftCurriculum) return;
    const next = { ...draftCurriculum };
    const chapters = [...next.chapters];
    const lessons = [...chapters[cIdx].lessons];
    const nextOrder = lessons.length + 1;
    lessons.push({
      id: `ls_${Date.now()}_${nextOrder}`,
      order: nextOrder,
      title: `Bài ${nextOrder}: Nội dung mới`,
      hours: 2,
      theoryHours: 2,
      practiceHours: 0,
      objectives: 'Trình bày và thực hành được nội dung bài học.',
      summary: '',
    });
    chapters[cIdx] = { ...chapters[cIdx], lessons };
    next.chapters = chapters;
    setDraftCurriculum(next);
  };

  const removeLessonFromChapter = (cIdx: number, lIdx: number) => {
    if (!draftCurriculum) return;
    const next = { ...draftCurriculum };
    const chapters = [...next.chapters];
    const lessons = chapters[cIdx].lessons.filter((_, idx) => idx !== lIdx);
    chapters[cIdx] = { ...chapters[cIdx], lessons };
    next.chapters = chapters;
    setDraftCurriculum(next);
  };

  const updateTemplateSection = (
    sIdx: number,
    field: keyof TemplateSection,
    value: string | string[]
  ) => {
    if (!draftTemplate) return;
    const next = { ...draftTemplate };
    const sections = [...next.sections];
    sections[sIdx] = { ...sections[sIdx], [field]: value } as TemplateSection;
    next.sections = sections;
    setDraftTemplate(next);
  };

  const addTemplateSection = () => {
    if (!draftTemplate) return;
    const next = { ...draftTemplate };
    const nextOrder = next.sections.length + 1;
    next.sections = [
      ...next.sections,
      {
        id: `sec_${Date.now()}`,
        order: nextOrder,
        title: `${nextOrder}. Đề mục mới`,
        type: 'text',
        columns: [],
        guidance: 'Nội dung trình bày theo mẫu giáo án.',
      },
    ];
    setDraftTemplate(next);
  };

  const removeTemplateSection = (sIdx: number) => {
    if (!draftTemplate) return;
    const next = { ...draftTemplate };
    next.sections = next.sections
      .filter((_, i) => i !== sIdx)
      .map((s, i) => ({ ...s, order: i + 1 }));
    setDraftTemplate(next);
  };

  const renderDocRow = (
    doc: UploadedDoc,
    analyzeAction?: () => void,
    isAnalyzing?: boolean,
    analyzeLabel?: string
  ) => (
    <div
      key={doc.id}
      className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 py-3 border-b border-slate-200 last:border-b-0"
    >
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <FileText className="w-4 h-4 text-[#1D4ED8] shrink-0" />
          <span className="text-sm font-semibold text-slate-900 truncate">{doc.fileName}</span>
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500">
          <span className="font-mono-tabular">{doc.fileType.toUpperCase()}</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono-tabular">{formatBytes(doc.sizeBytes)}</span>
          {doc.pageCount ? (
            <>
              <span aria-hidden="true">·</span>
              <span className="font-mono-tabular">{doc.pageCount} trang</span>
            </>
          ) : null}
          <span aria-hidden="true">·</span>
          {doc.status === 'ready' ? (
            <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
              <CheckCircle2 className="w-3.5 h-3.5" />
              Đã trích xuất ({doc.rawText.length.toLocaleString('vi-VN')} ký tự)
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 text-red-600 font-medium">
              <AlertTriangle className="w-3.5 h-3.5" />
              {doc.errorMessage || 'Lỗi đọc tệp'}
            </span>
          )}
        </div>
      </div>

      <div className="flex items-center gap-2 shrink-0 flex-wrap">
        {analyzeAction && doc.status === 'ready' && (
          <button
            type="button"
            onClick={analyzeAction}
            disabled={isAnalyzing}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
          >
            {isAnalyzing ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Sparkles className="w-3.5 h-3.5" />
            )}
            {isAnalyzing ? 'Đang phân tích...' : analyzeLabel || 'Phân tích AI'}
          </button>
        )}
        <button
          type="button"
          onClick={() => setPreviewDoc(doc)}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap"
          title="Xem nội dung đã trích xuất"
        >
          <Eye className="w-3.5 h-3.5" />
          Xem nội dung
        </button>
        <button
          type="button"
          onClick={() => triggerReplace(doc)}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap"
          title="Thay thế bằng tệp khác"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Thay thế
        </button>
        <button
          type="button"
          onClick={() => onDeleteDoc(doc.id)}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-red-600 bg-red-50 hover:bg-red-100 rounded-lg transition-colors whitespace-nowrap"
          title="Xóa tài liệu"
        >
          <Trash2 className="w-3.5 h-3.5" />
          Xóa
        </button>
      </div>
    </div>
  );

  return (
    <div className="space-y-8">
      {/* Hidden input for replacing any document */}
      <input
        ref={replaceInputRef}
        type="file"
        accept=".docx,.doc,.pdf,.xlsx,.txt"
        className="hidden"
        onChange={handleReplaceFileChange}
      />

      {/* Alert banner if template or teaching plan missing */}
      {(!templateDocs.length || !curriculumDocs.length) && (
        <div className="bg-[#EFF6FF] border border-[#BFDBFE] rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-[#1D4ED8] shrink-0 mt-0.5" />
            <div className="text-sm text-[#0B1F3A]">
              <p className="font-semibold">Tài liệu bắt buộc để AI soạn đúng chuẩn nhà trường</p>
              <p className="text-slate-600 mt-0.5">
                {!templateDocs.length && !curriculumDocs.length
                  ? 'Bạn chưa tải lên Mẫu giáo án (DOCX/PDF) và Kế hoạch giảng dạy (DOCX/PDF/XLSX).'
                  : !templateDocs.length
                    ? 'Bạn chưa tải lên Mẫu giáo án của nhà trường (DOCX hoặc PDF).'
                    : 'Bạn chưa tải lên Kế hoạch giảng dạy của môn học / mô đun (DOCX, PDF hoặc XLSX).'}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Step 1: 3 Upload Zones */}
      <section aria-labelledby="upload-section-heading">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2 mb-4">
          <div>
            <h2 id="upload-section-heading" className="text-lg font-bold text-[#0B1F3A]">
              1. Tải tài liệu đào tạo (DOCX / PDF / XLSX)
            </h2>
            <p className="text-sm text-slate-600 mt-0.5">
              Hệ thống trích xuất nguyên văn nội dung, lịch trình giảng dạy và cấu trúc bảng biểu từ tệp tải lên.
            </p>
          </div>
          {activeTemplate && activeCurriculum && (
            <button
              type="button"
              onClick={onGoToCompose}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-[#0B1F3A] hover:bg-[#102A43] rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Sparkles className="w-4 h-4" />
              Chuyển sang Soạn giáo án
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {/* Card 1: Mẫu giáo án */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between gap-2 mb-2">
                <div className="flex items-center gap-2">
                  <LayoutTemplate className="w-5 h-5 text-[#1D4ED8]" />
                  <h3 className="text-base font-bold text-[#0B1F3A]">Mẫu giáo án</h3>
                </div>
                <span className="text-xs font-medium text-[#1D4ED8]">Bắt buộc</span>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed mb-4">
                Tải biểu mẫu giáo án của nhà trường (DOCX được khuyến nghị để giữ chuẩn bảng biểu, hoặc PDF).
              </p>

              <input
                ref={templateInputRef}
                type="file"
                accept=".docx,.doc,.pdf"
                multiple
                className="hidden"
                onChange={(e) => handleFileChange(e, 'template', true)}
              />
              <button
                type="button"
                onClick={() => templateInputRef.current?.click()}
                disabled={uploadingCategory === 'template'}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-[#0B1F3A] bg-[#F1F5F9] hover:bg-[#E2E8F0] border border-slate-300 rounded-lg transition-colors disabled:opacity-60"
              >
                {uploadingCategory === 'template' ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Upload className="w-4 h-4" />
                )}
                {uploadingCategory === 'template'
                  ? 'Đang đọc tệp...'
                  : templateDocs.length > 0
                    ? 'Tải thêm mẫu giáo án (LT / TH)'
                    : 'Tải mẫu giáo án lên'}
              </button>
            </div>

            <div className="mt-4 pt-3 border-t border-slate-100">
              {templateDocs.length === 0 ? (
                <p className="text-xs text-slate-400">Chưa có mẫu giáo án nào được tải lên.</p>
              ) : (
                <div>
                  {templateDocs.map((doc) =>
                    renderDocRow(
                      doc,
                      () => onAnalyzeTemplate(doc),
                      analyzingTemplate,
                      'Phân tích mẫu'
                    )
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Card 2: Kế hoạch giảng dạy */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between gap-2 mb-2">
                <div className="flex items-center gap-2">
                  <BookOpen className="w-5 h-5 text-[#1D4ED8]" />
                  <h3 className="text-base font-bold text-[#0B1F3A]">Kế hoạch giảng dạy</h3>
                </div>
                <span className="text-xs font-medium text-[#1D4ED8]">Bắt buộc</span>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed mb-4">
                Tải file Kế hoạch giảng dạy (DOCX, PDF hoặc XLSX) để tham chiếu chính xác từng buổi/bài học và số tiết Lý thuyết (45p), Thực hành (60p).
              </p>

              <input
                ref={curriculumInputRef}
                type="file"
                accept=".docx,.doc,.pdf,.xlsx"
                className="hidden"
                onChange={(e) => handleFileChange(e, 'curriculum', false)}
              />
              <button
                type="button"
                onClick={() => curriculumInputRef.current?.click()}
                disabled={uploadingCategory === 'curriculum'}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-[#0B1F3A] bg-[#F1F5F9] hover:bg-[#E2E8F0] border border-slate-300 rounded-lg transition-colors disabled:opacity-60"
              >
                {uploadingCategory === 'curriculum' ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Upload className="w-4 h-4" />
                )}
                {uploadingCategory === 'curriculum'
                  ? 'Đang đọc tệp...'
                  : curriculumDocs.length > 0
                    ? 'Tải thêm kế hoạch giảng dạy'
                    : 'Tải kế hoạch giảng dạy lên'}
              </button>
            </div>

            <div className="mt-4 pt-3 border-t border-slate-100">
              {curriculumDocs.length === 0 ? (
                <p className="text-xs text-slate-400">Chưa có kế hoạch giảng dạy nào được tải lên.</p>
              ) : (
                <div>
                  {curriculumDocs.map((doc) =>
                    renderDocRow(
                      doc,
                      () => onAnalyzeCurriculum(doc),
                      analyzingCurriculum,
                      'Phân tích kế hoạch'
                    )
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Card 3: Đề cương, giáo trình, tài liệu tham khảo */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between gap-2 mb-2">
                <div className="flex items-center gap-2">
                  <FolderOpen className="w-5 h-5 text-[#1D4ED8]" />
                  <h3 className="text-base font-bold text-[#0B1F3A]">Đề cương & Tài liệu tham khảo</h3>
                </div>
                <span className="text-xs font-medium text-slate-500">Bổ sung</span>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed mb-4">
                Tải thêm đề cương bài giảng, giáo trình hoặc tài liệu chuyên môn (DOCX, PDF, XLSX) để AI trích xuất cấu trúc đề mục và đối chiếu soạn giáo án chuẩn xác.
              </p>

              <input
                ref={referenceInputRef}
                type="file"
                accept=".docx,.doc,.pdf,.xlsx,.txt"
                multiple
                className="hidden"
                onChange={(e) => handleFileChange(e, 'reference', true)}
              />
              <button
                type="button"
                onClick={() => referenceInputRef.current?.click()}
                disabled={uploadingCategory === 'reference'}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-[#0B1F3A] bg-[#F1F5F9] hover:bg-[#E2E8F0] border border-slate-300 rounded-lg transition-colors disabled:opacity-60"
              >
                {uploadingCategory === 'reference' ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Plus className="w-4 h-4" />
                )}
                {uploadingCategory === 'reference'
                  ? 'Đang đọc tệp...'
                  : 'Tải đề cương / giáo trình'}
              </button>
            </div>

            <div className="mt-4 pt-3 border-t border-slate-100">
              {referenceDocs.length === 0 ? (
                <p className="text-xs text-slate-400">
                  Chưa có tài liệu tham khảo (có thể tải nhiều tệp DOCX / PDF / XLSX).
                </p>
              ) : (
                <div className="max-h-60 overflow-y-auto pr-1">
                  {referenceDocs.map((doc) =>
                    renderDocRow(
                      doc,
                      () => onAnalyzeReference(doc),
                      analyzingReference,
                      'Phân tích tài liệu'
                    )
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Step 2: Analysis Results (Template Structure + Parsed Curriculum) */}
      <section aria-labelledby="analysis-section-heading" className="space-y-6">
        <div>
          <h2 id="analysis-section-heading" className="text-lg font-bold text-[#0B1F3A]">
            2. Kết quả phân tích & Hiệu chỉnh cấu trúc
          </h2>
          <p className="text-sm text-slate-600 mt-0.5">
            Kiểm tra lại các đề mục mẫu giáo án và danh sách chương, bài học. Bạn có thể chỉnh sửa trực tiếp nếu có sai lệch.
          </p>
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Left: Parsed Template (5 cols) */}
          <div className="xl:col-span-5 bg-white border border-slate-200 rounded-xl p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200">
              <div>
                <h3 className="text-base font-bold text-[#0B1F3A]">Cấu trúc Mẫu giáo án</h3>
                {templates.length > 1 && (
                  <select
                    value={activeTemplate?.id || ''}
                    onChange={(e) => onSelectTemplate(e.target.value)}
                    className="mt-1 text-xs border border-slate-300 rounded-md px-2 py-1 text-slate-700 bg-white"
                  >
                    {templates.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.templateName} ({t.sourceFileName})
                      </option>
                    ))}
                  </select>
                )}
              </div>

              {activeTemplate && !editingTemplate && (
                <button
                  type="button"
                  onClick={startEditTemplate}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#1D4ED8] bg-[#EFF6FF] hover:bg-[#DBEAFE] rounded-lg transition-colors whitespace-nowrap"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  Chỉnh sửa mẫu
                </button>
              )}
              {editingTemplate && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={saveEditTemplate}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg whitespace-nowrap"
                  >
                    <Save className="w-3.5 h-3.5" />
                    Lưu
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingTemplate(false);
                      setDraftTemplate(null);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap"
                  >
                    Hủy
                  </button>
                </div>
              )}
            </div>

            {!activeTemplate ? (
              <div className="py-10 text-center text-sm text-slate-500">
                <p>Chưa phân tích mẫu giáo án.</p>
                <p className="text-xs text-slate-400 mt-1">
                  Hãy tải lên tệp Mẫu giáo án ở trên rồi nhấn nút &ldquo;Phân tích mẫu&rdquo;.
                </p>
              </div>
            ) : editingTemplate && draftTemplate ? (
              <div className="mt-4 space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Tên mẫu giáo án
                  </label>
                  <input
                    type="text"
                    value={draftTemplate.templateName}
                    onChange={(e) =>
                      setDraftTemplate({ ...draftTemplate, templateName: e.target.value })
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#1D4ED8]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Trường thông tin đầu trang (cách nhau bằng dấu phẩy)
                  </label>
                  <input
                    type="text"
                    value={draftTemplate.headerFields.join(', ')}
                    onChange={(e) =>
                      setDraftTemplate({
                        ...draftTemplate,
                        headerFields: e.target.value
                          .split(',')
                          .map((s) => s.trim())
                          .filter(Boolean),
                      })
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#1D4ED8]"
                  />
                </div>
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-700">
                      Thứ tự các đề mục ({draftTemplate.sections.length})
                    </span>
                    <button
                      type="button"
                      onClick={addTemplateSection}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-[#1D4ED8] hover:underline"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Thêm đề mục
                    </button>
                  </div>
                  {draftTemplate.sections.map((sec, sIdx) => (
                    <div
                      key={sec.id}
                      className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2"
                    >
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-mono-tabular text-slate-500 w-5">
                          {sIdx + 1}.
                        </span>
                        <input
                          type="text"
                          value={sec.title}
                          onChange={(e) => updateTemplateSection(sIdx, 'title', e.target.value)}
                          className="flex-1 px-2.5 py-1.5 text-sm font-medium border border-slate-300 rounded-md bg-white"
                        />
                        <select
                          value={sec.type}
                          onChange={(e) => updateTemplateSection(sIdx, 'type', e.target.value)}
                          className="px-2 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                        >
                          <option value="text">Đoạn văn</option>
                          <option value="list">Danh sách</option>
                          <option value="table">Bảng biểu</option>
                        </select>
                        <button
                          type="button"
                          onClick={() => removeTemplateSection(sIdx)}
                          className="p-1.5 text-red-600 hover:bg-red-50 rounded-md"
                          title="Xóa đề mục"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                      {sec.type === 'table' && (
                        <div>
                          <label className="block text-[11px] text-slate-500 mb-1">
                            Tên các cột bảng (cách nhau bởi dấu | )
                          </label>
                          <input
                            type="text"
                            value={(sec.columns || []).join(' | ')}
                            onChange={(e) =>
                              updateTemplateSection(
                                sIdx,
                                'columns',
                                e.target.value
                                  .split('|')
                                  .map((c) => c.trim())
                                  .filter(Boolean)
                              )
                            }
                            className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
                          />
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="mt-4 space-y-4">
                <div className="text-sm">
                  <div className="font-bold text-[#0B1F3A]">{activeTemplate.templateName}</div>
                  {activeTemplate.institutionHeader && (
                    <div className="text-xs text-slate-500 mt-0.5">
                      {activeTemplate.institutionHeader}
                    </div>
                  )}
                  <div className="mt-2 text-xs text-slate-600">
                    <span className="font-semibold text-slate-700">Thông tin đầu bài: </span>
                    {activeTemplate.headerFields.join(' · ')}
                  </div>
                </div>

                <div className="divide-y divide-slate-100 border-t border-slate-200">
                  {activeTemplate.sections.map((sec, idx) => (
                    <div key={sec.id} className="py-3">
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-sm font-semibold text-slate-900">
                          {sec.title}
                        </span>
                        <span className="text-xs font-medium text-slate-500 shrink-0">
                          {sec.type === 'table'
                            ? 'Bảng biểu'
                            : sec.type === 'list'
                              ? 'Danh sách'
                              : 'Văn bản'}
                        </span>
                      </div>
                      {sec.type === 'table' && sec.columns && sec.columns.length > 0 && (
                        <div className="mt-1.5 text-xs text-[#1D4ED8] bg-[#EFF6FF] px-2.5 py-1.5 rounded-md">
                          Cột bảng: {sec.columns.join(' | ')}
                        </div>
                      )}
                      {sec.guidance && (
                        <p className="mt-1 text-xs text-slate-500">{sec.guidance}</p>
                      )}
                      <span className="sr-only">Mục số {idx + 1}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Right: Parsed Curriculum (7 cols) */}
          <div className="xl:col-span-7 bg-white border border-slate-200 rounded-xl p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200">
              <div>
                <h3 className="text-base font-bold text-[#0B1F3A]">
                  Kế hoạch giảng dạy đã nhận diện
                </h3>
                {curricula.length > 1 && (
                  <select
                    value={activeCurriculum?.id || ''}
                    onChange={(e) => onSelectCurriculum(e.target.value)}
                    className="mt-1 text-xs border border-slate-300 rounded-md px-2 py-1 text-slate-700 bg-white"
                  >
                    {curricula.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.courseName} ({c.courseCode})
                      </option>
                    ))}
                  </select>
                )}
              </div>

              {activeCurriculum && !editingCurriculum && (
                <button
                  type="button"
                  onClick={startEditCurriculum}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#1D4ED8] bg-[#EFF6FF] hover:bg-[#DBEAFE] rounded-lg transition-colors whitespace-nowrap"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  Chỉnh sửa thông tin
                </button>
              )}
              {editingCurriculum && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={saveEditCurriculum}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg whitespace-nowrap"
                  >
                    <Save className="w-3.5 h-3.5" />
                    Lưu thay đổi
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingCurriculum(false);
                      setDraftCurriculum(null);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap"
                  >
                    Hủy
                  </button>
                </div>
              )}
            </div>

            {!activeCurriculum ? (
              <div className="py-10 text-center text-sm text-slate-500">
                <p>Chưa phân tích kế hoạch giảng dạy.</p>
                <p className="text-xs text-slate-400 mt-1">
                  Hãy tải lên tệp Kế hoạch giảng dạy ở trên rồi nhấn nút &ldquo;Phân tích kế hoạch&rdquo;.
                </p>
              </div>
            ) : editingCurriculum && draftCurriculum ? (
              <div className="mt-4 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Tên môn học / mô đun
                    </label>
                    <input
                      type="text"
                      value={draftCurriculum.courseName}
                      onChange={(e) =>
                        setDraftCurriculum({ ...draftCurriculum, courseName: e.target.value })
                      }
                      className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Mã môn
                    </label>
                    <input
                      type="text"
                      value={draftCurriculum.courseCode}
                      onChange={(e) =>
                        setDraftCurriculum({ ...draftCurriculum, courseCode: e.target.value })
                      }
                      className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Tổng số giờ
                    </label>
                    <input
                      type="number"
                      min={1}
                      value={draftCurriculum.totalHours}
                      onChange={(e) =>
                        setDraftCurriculum({
                          ...draftCurriculum,
                          totalHours: Number(e.target.value) || 0,
                        })
                      }
                      className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-lg font-mono-tabular"
                    />
                  </div>
                </div>

                <div className="space-y-4">
                  {draftCurriculum.chapters.map((ch, cIdx) => (
                    <div
                      key={ch.id}
                      className="border border-slate-200 rounded-lg p-3.5 bg-slate-50 space-y-3"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                        <span className="text-xs font-bold text-[#0B1F3A] whitespace-nowrap">
                          Chương {ch.order}:
                        </span>
                        <input
                          type="text"
                          value={ch.title}
                          onChange={(e) => updateChapterField(cIdx, 'title', e.target.value)}
                          className="flex-1 px-2.5 py-1.5 text-sm font-semibold border border-slate-300 rounded-md bg-white"
                        />
                        <div className="flex items-center gap-1.5 shrink-0">
                          <input
                            type="number"
                            min={0}
                            value={ch.totalHours}
                            onChange={(e) =>
                              updateChapterField(cIdx, 'totalHours', Number(e.target.value) || 0)
                            }
                            className="w-16 px-2 py-1.5 text-xs font-mono-tabular border border-slate-300 rounded-md bg-white text-right"
                          />
                          <span className="text-xs text-slate-600">giờ</span>
                        </div>
                      </div>

                      <div className="space-y-2 pl-2 border-l border-slate-300">
                        {ch.lessons.map((ls, lIdx) => (
                          <div
                            key={ls.id}
                            className="bg-white border border-slate-200 rounded-lg p-2.5 space-y-2"
                          >
                            <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                              <span className="text-xs font-semibold text-[#1D4ED8] whitespace-nowrap">
                                Bài {ls.order}:
                              </span>
                              <input
                                type="text"
                                value={ls.title}
                                onChange={(e) =>
                                  updateLessonField(cIdx, lIdx, 'title', e.target.value)
                                }
                                className="flex-1 px-2 py-1 text-sm border border-slate-300 rounded"
                              />
                              <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                                <label className="inline-flex items-center gap-1 text-[11px] text-slate-600">
                                  <span>LT:</span>
                                  <input
                                    type="number"
                                    min={0}
                                    step={0.5}
                                    title="Số tiết Lý thuyết (45 phút/tiết)"
                                    value={ls.theoryHours ?? 0}
                                    onChange={(e) =>
                                      updateLessonField(
                                        cIdx,
                                        lIdx,
                                        'theoryHours',
                                        Math.max(0, Number(e.target.value) || 0)
                                      )
                                    }
                                    className="w-14 px-1.5 py-1 text-xs font-mono-tabular border border-slate-300 rounded text-right"
                                  />
                                </label>
                                <label className="inline-flex items-center gap-1 text-[11px] text-slate-600">
                                  <span>TH:</span>
                                  <input
                                    type="number"
                                    min={0}
                                    step={0.5}
                                    title="Số tiết Thực hành (60 phút/tiết)"
                                    value={ls.practiceHours ?? 0}
                                    onChange={(e) =>
                                      updateLessonField(
                                        cIdx,
                                        lIdx,
                                        'practiceHours',
                                        Math.max(0, Number(e.target.value) || 0)
                                      )
                                    }
                                    className="w-14 px-1.5 py-1 text-xs font-mono-tabular border border-slate-300 rounded text-right"
                                  />
                                </label>
                                <span className="text-xs font-mono-tabular text-[#1D4ED8] font-semibold">
                                  = {ls.hours}h
                                </span>
                                <button
                                  type="button"
                                  onClick={() => removeLessonFromChapter(cIdx, lIdx)}
                                  className="p-1 text-red-600 hover:bg-red-50 rounded"
                                  title="Xóa bài"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                            <input
                              type="text"
                              placeholder="Mục tiêu bài học..."
                              value={ls.objectives}
                              onChange={(e) =>
                                updateLessonField(cIdx, lIdx, 'objectives', e.target.value)
                              }
                              className="w-full px-2 py-1 text-xs border border-slate-200 rounded text-slate-700"
                            />
                            <textarea
                              rows={2}
                              placeholder="Đề mục / nội dung chi tiết theo đề cương (VD: 1.1. ...; 1.2. ...)..."
                              value={ls.summary}
                              onChange={(e) =>
                                updateLessonField(cIdx, lIdx, 'summary', e.target.value)
                              }
                              className="w-full px-2 py-1 text-xs border border-slate-200 rounded text-slate-700 resize-y"
                            />
                          </div>
                        ))}
                        <button
                          type="button"
                          onClick={() => addLessonToChapter(cIdx)}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-[#1D4ED8] hover:underline pt-1"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          Thêm bài học vào chương này
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="mt-4 space-y-5">
                {/* Course metadata summary (clean unboxed text per design constitution) */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pb-4 border-b border-slate-200">
                  <div className="col-span-2">
                    <div className="text-xs text-slate-500">Tên môn học / Mô đun</div>
                    <div className="text-sm font-bold text-[#0B1F3A] mt-0.5">
                      {activeCurriculum.courseName}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500">Mã môn · Trình độ</div>
                    <div className="text-sm font-semibold text-slate-900 mt-0.5 font-mono-tabular">
                      {activeCurriculum.courseCode} · {activeCurriculum.level}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-slate-500">Tổng giờ giảng (theo kế hoạch, bỏ tự học)</div>
                    <div className="text-sm font-bold text-[#1D4ED8] mt-0.5 font-mono-tabular">
                      {activeCurriculum.totalHours} giờ
                      {(activeCurriculum.theoryHours !== undefined || activeCurriculum.practiceHours !== undefined) && (
                        <span className="block text-[11px] font-normal text-slate-500">
                          {activeCurriculum.theoryHours ?? 0} LT (45p) · {activeCurriculum.practiceHours ?? 0} TH (60p)
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Chapters & Lessons List */}
                <div className="space-y-4">
                  {activeCurriculum.chapters.map((ch) => (
                    <div key={ch.id} className="border border-slate-200 rounded-lg overflow-hidden">
                      <div className="bg-[#F8FAFC] px-4 py-2.5 border-b border-slate-200 flex items-center justify-between gap-2">
                        <span className="text-sm font-bold text-[#0B1F3A]">
                          {formatChapterDisplayTitle(ch.order, ch.title)}
                        </span>
                        <span className="text-xs font-semibold text-slate-600 font-mono-tabular shrink-0">
                          {ch.totalHours} giờ · {ch.lessons.length} bài
                        </span>
                      </div>
                      <div className="divide-y divide-slate-100">
                        {ch.lessons.map((ls) => {
                          const matchedTpl =
                            resolveTemplateForLesson(templates, activeTemplateId, ls, activeCurriculum) ||
                            activeTemplate;
                          const dur = computeLessonDuration(ls, {
                            templateName: matchedTpl?.templateName,
                            curriculumTheoryHours: activeCurriculum.theoryHours,
                            curriculumPracticeHours: activeCurriculum.practiceHours,
                          });
                          return (
                            <div
                              key={ls.id}
                              className="px-4 py-2.5 flex flex-col sm:flex-row sm:items-start justify-between gap-2 hover:bg-slate-50/70"
                            >
                              <div className="min-w-0 flex-1">
                                <div className="text-sm font-semibold text-slate-900">
                                  {formatLessonDisplayTitle(ls.order, ls.title)}
                                </div>
                                {ls.objectives && (
                                  <p className="text-xs text-slate-600 mt-0.5 line-clamp-2">
                                    Mục tiêu: {ls.objectives}
                                  </p>
                                )}
                                {ls.summary && (
                                  <p className="text-xs text-slate-500 mt-0.5 line-clamp-2">
                                    Đề mục đề cương: {ls.summary}
                                  </p>
                                )}
                              </div>
                              <div className="text-xs font-semibold text-[#1D4ED8] font-mono-tabular shrink-0 text-right">
                                <div>
                                  {dur.teachingHours} giờ ({dur.totalMinutes} phút)
                                </div>
                                {(ls.theoryHours !== undefined || ls.practiceHours !== undefined) && (
                                  <div className="text-[11px] text-slate-500 font-normal">
                                    {ls.theoryHours ?? 0} LT×45p / {ls.practiceHours ?? 0} TH×60p
                                  </div>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Parsed Reference / Lecture Outline Panel */}
        {(referenceDocs.length > 0 || referenceOutlines.length > 0) && (
          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200">
              <div>
                <h3 className="text-base font-bold text-[#0B1F3A]">
                  Đề cương &amp; Tài liệu tham khảo đã phân tích
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Hệ thống tự động trích xuất từng bài học và đề mục nguyên bản để đối chiếu trực tiếp khi lập kế hoạch và soạn giáo án.
                </p>
              </div>
              {referenceOutlines.length > 1 && (
                <select
                  value={activeRefOutline?.id || ''}
                  onChange={(e) => setSelectedRefOutlineId(e.target.value)}
                  className="text-xs border border-slate-300 rounded-md px-2.5 py-1.5 text-slate-700 bg-white"
                >
                  {referenceOutlines.map((ro) => (
                    <option key={ro.id} value={ro.id}>
                      {ro.documentTitle} ({ro.fileName})
                    </option>
                  ))}
                </select>
              )}
            </div>

            {!activeRefOutline ? (
              <div className="py-6 text-center text-sm text-slate-500">
                {analyzingReference
                  ? 'Đang phân tích cấu trúc đề cương / tài liệu tham khảo...'
                  : 'Nhấn "Phân tích tài liệu" ở thẻ Đề cương & Tài liệu tham khảo phía trên để xem cấu trúc đề mục chi tiết.'}
              </div>
            ) : (
              <div className="mt-4 space-y-4">
                <div className="pb-3 border-b border-slate-100">
                  <div className="text-sm font-bold text-[#0B1F3A]">
                    {activeRefOutline.documentTitle}
                  </div>
                  {activeRefOutline.summary && (
                    <p className="text-xs text-slate-600 mt-1">{activeRefOutline.summary}</p>
                  )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {activeRefOutline.topics.map((topic) => (
                    <div
                      key={topic.id}
                      className="border border-slate-200 rounded-lg p-3.5 bg-[#F8FAFC] space-y-2"
                    >
                      <div className="text-sm font-bold text-[#0B1F3A]">
                        {topic.lessonLabel}
                      </div>
                      {topic.mainHeadings.length > 0 && (
                        <ul className="space-y-1 text-xs text-slate-700">
                          {topic.mainHeadings.map((heading, hIdx) => (
                            <li key={hIdx} className="leading-snug">
                              {heading}
                            </li>
                          ))}
                        </ul>
                      )}
                      {topic.detailsSummary && (
                        <p className="text-xs text-slate-500 pt-1 border-t border-slate-200/80">
                          {topic.detailsSummary}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Document Extracted Content Preview Modal */}
      {previewDoc && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white rounded-xl border border-slate-200 w-full max-w-3xl max-h-[85vh] flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h4 className="text-sm font-bold text-[#0B1F3A] truncate">
                  Nội dung trích xuất: {previewDoc.fileName}
                </h4>
                <p className="text-xs text-slate-500 font-mono-tabular">
                  {previewDoc.fileType.toUpperCase()} · {formatBytes(previewDoc.sizeBytes)} ·{' '}
                  {previewDoc.rawText.length.toLocaleString('vi-VN')} ký tự
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewDoc(null)}
                className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg"
                aria-label="Đóng cửa sổ xem nội dung"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto text-xs leading-relaxed text-slate-800 whitespace-pre-wrap font-mono">
              {previewDoc.rawText}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
