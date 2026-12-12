import { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  AlertCircle,
  Info,
  X,
  FileUp,
  Sparkles,
  FileDown,
} from 'lucide-react';
import type {
  DocCategory,
  UploadedDoc,
  ParsedCurriculum,
  ParsedTemplate,
  ParsedReferenceOutline,
  GeneratedLessonPlan,
  MainTab,
  ChapterItem,
  LessonItem,
  CoverPageInfo,
  TeachingTimeMode,
} from './types';
import {
  clearLegacyBrowserStorage,
  createDefaultCoverPage,
  createDefaultPrefs,
} from './utils/storage';
import {
  AUTO_TEMPLATE_ID,
  computeLessonDuration,
  detectTemplateKind,
  resolveTemplateForLesson,
} from './utils/lessonFormatting';
import { UploadWorkspace } from './components/UploadWorkspace';
import { ComposeWorkspace } from './components/ComposeWorkspace';
import { ExportWorkspace } from './components/ExportWorkspace';

interface ToastState {
  id: number;
  type: 'success' | 'error' | 'info';
  message: string;
}

async function parseResponseJson<T = Record<string, unknown>>(res: Response): Promise<T> {
  const rawText = await res.text();
  if (!rawText) {
    return {} as T;
  }
  try {
    return JSON.parse(rawText) as T;
  } catch {
    throw new Error(
      `Máy chủ trả về phản hồi không hợp lệ (HTTP ${res.status}). Vui lòng thử lại.`
    );
  }
}

export default function App() {
  const initialPrefs = createDefaultPrefs();

  const [activeTab, setActiveTab] = useState<MainTab>(initialPrefs.activeTab);
  const [documents, setDocuments] = useState<UploadedDoc[]>([]);
  const [curricula, setCurricula] = useState<ParsedCurriculum[]>([]);
  const [templates, setTemplates] = useState<ParsedTemplate[]>([]);
  const [referenceOutlines, setReferenceOutlines] = useState<ParsedReferenceOutline[]>([]);
  const [lessonPlans, setLessonPlans] = useState<GeneratedLessonPlan[]>([]);

  const [activeCurriculumId, setActiveCurriculumId] = useState<string | null>(
    initialPrefs.activeCurriculumId
  );
  const [activeTemplateId, setActiveTemplateId] = useState<string | null>(
    initialPrefs.activeTemplateId
  );
  const [teachingMode, setTeachingMode] = useState<TeachingTimeMode>(initialPrefs.teachingMode);
  const [lecturerName, setLecturerName] = useState<string>(initialPrefs.lecturerName);
  const [className, setClassName] = useState<string>(initialPrefs.className);
  const [coverPage, setCoverPage] = useState<CoverPageInfo>(createDefaultCoverPage);

  const [uploadingCategory, setUploadingCategory] = useState<DocCategory | null>(null);
  const [analyzingCurriculum, setAnalyzingCurriculum] = useState(false);
  const [analyzingTemplate, setAnalyzingTemplate] = useState(false);
  const [analyzingReference, setAnalyzingReference] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [generationProgress, setGenerationProgress] = useState<{
    current: number;
    total: number;
    currentTitle: string;
  } | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);

  const abortGenerationRef = useRef<boolean>(false);
  const documentsRef = useRef<UploadedDoc[]>([]);
  const templatesRef = useRef<ParsedTemplate[]>([]);
  const curriculaRef = useRef<ParsedCurriculum[]>([]);
  const referenceOutlinesRef = useRef<ParsedReferenceOutline[]>([]);

  documentsRef.current = documents;
  templatesRef.current = templates;
  curriculaRef.current = curricula;
  referenceOutlinesRef.current = referenceOutlines;

  const notify = (type: 'success' | 'error' | 'info', message: string) => {
    setToast({ id: Date.now(), type, message });
  };

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 5500);
    return () => clearTimeout(t);
  }, [toast]);

  // Start each visit completely fresh and wipe any leftover browser storage traces
  useEffect(() => {
    clearLegacyBrowserStorage();
  }, []);

  const switchTab = (tab: MainTab) => {
    setActiveTab(tab);
  };

  const handleSelectCurriculum = (id: string) => {
    setActiveCurriculumId(id);
  };

  const handleSelectTemplate = (id: string) => {
    setActiveTemplateId(id);
  };

  const handleUpdatePrefs = (prefs: {
    teachingMode?: TeachingTimeMode;
    lecturerName?: string;
    className?: string;
  }) => {
    if (prefs.teachingMode !== undefined) setTeachingMode(prefs.teachingMode);
    if (prefs.lecturerName !== undefined) setLecturerName(prefs.lecturerName);
    if (prefs.className !== undefined) setClassName(prefs.className);

    const nextCover: CoverPageInfo = {
      ...coverPage,
      ...(prefs.lecturerName !== undefined ? { lecturerName: prefs.lecturerName } : {}),
      ...(prefs.className !== undefined ? { className: prefs.className } : {}),
    };
    setCoverPage(nextCover);
  };

  const handleUpdateCoverPage = (patch: Partial<CoverPageInfo>) => {
    const nextCover: CoverPageInfo = { ...coverPage, ...patch };
    setCoverPage(nextCover);
    if (patch.lecturerName !== undefined) {
      setLecturerName(patch.lecturerName);
    }
    if (patch.className !== undefined) {
      setClassName(patch.className);
    }
  };

  // Upload & extract real DOCX/PDF content via backend
  const handleUploadFile = async (
    file: File,
    category: DocCategory,
    replaceDocId?: string
  ) => {
    setUploadingCategory(category);
    let extractedDoc: UploadedDoc | null = null;
    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('originalName', file.name);

      const res = await fetch('/api/documents/extract', {
        method: 'POST',
        body: formData,
      });

      const data = await parseResponseJson<{
        error?: string;
        fileName?: string;
        fileType?: 'docx' | 'pdf' | 'xlsx' | 'txt';
        sizeBytes?: number;
        rawText?: string;
        pageCount?: number;
      }>(res);
      if (!res.ok || !data.rawText) {
        notify('error', data.error || `Không thể đọc tệp "${file.name}".`);
        return;
      }

      const lowerFileName = file.name.toLowerCase();
      const newDoc: UploadedDoc = {
        id: replaceDocId || `doc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        category,
        fileName: data.fileName || file.name,
        fileType:
          data.fileType ||
          (lowerFileName.endsWith('.pdf')
            ? 'pdf'
            : lowerFileName.endsWith('.xlsx') || lowerFileName.endsWith('.xls')
              ? 'xlsx'
              : lowerFileName.endsWith('.txt') || lowerFileName.endsWith('.md')
                ? 'txt'
                : 'docx'),
        sizeBytes: data.sizeBytes || file.size,
        uploadedAt: new Date().toISOString(),
        rawText: data.rawText,
        pageCount: data.pageCount,
        status: 'ready',
      };

      extractedDoc = newDoc;
      const nextDocs = replaceDocId
        ? documentsRef.current.map((d) => (d.id === replaceDocId ? newDoc : d))
        : [newDoc, ...documentsRef.current];
      documentsRef.current = nextDocs;
      setDocuments(nextDocs);

      notify(
        'success',
        `Đã tải và trích xuất thành công "${newDoc.fileName}" (${newDoc.rawText.length.toLocaleString('vi-VN')} ký tự).`
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Lỗi kết nối máy chủ.';
      notify('error', `Lỗi tải tài liệu: ${msg}`);
    } finally {
      setUploadingCategory(null);
    }

    if (extractedDoc) {
      // Automatically trigger AI analysis after extraction completes
      if (category === 'template') {
        await handleAnalyzeTemplate(extractedDoc);
      } else if (category === 'curriculum') {
        await handleAnalyzeCurriculum(extractedDoc);
      } else if (category === 'reference') {
        await handleAnalyzeReference(extractedDoc);
      }
    }
  };

  const handleDeleteDoc = async (docId: string) => {
    const nextDocs = documentsRef.current.filter((d) => d.id !== docId);
    documentsRef.current = nextDocs;
    setDocuments(nextDocs);

    const nextTemplates = templatesRef.current.filter((t) => t.sourceDocId !== docId);
    if (nextTemplates.length !== templatesRef.current.length) {
      templatesRef.current = nextTemplates;
      setTemplates(nextTemplates);
      const distinctKinds = new Set(
        nextTemplates.map((t) => detectTemplateKind(t)).filter((k) => k !== 'unknown')
      );
      if (nextTemplates.length === 0) {
        setActiveTemplateId(null);
      } else if (distinctKinds.size >= 2) {
        setActiveTemplateId(AUTO_TEMPLATE_ID);
      } else if (!nextTemplates.some((t) => t.id === activeTemplateId)) {
        setActiveTemplateId(nextTemplates[0].id);
      }
    }

    const nextCurricula = curriculaRef.current.filter((c) => c.sourceDocId !== docId);
    if (nextCurricula.length !== curriculaRef.current.length) {
      curriculaRef.current = nextCurricula;
      setCurricula(nextCurricula);
      if (nextCurricula.length === 0) {
        setActiveCurriculumId(null);
      } else if (!nextCurricula.some((c) => c.id === activeCurriculumId)) {
        setActiveCurriculumId(nextCurricula[0].id);
      }
    }

    const nextOutlines = referenceOutlinesRef.current.filter((o) => o.sourceDocId !== docId);
    if (nextOutlines.length !== referenceOutlinesRef.current.length) {
      referenceOutlinesRef.current = nextOutlines;
      setReferenceOutlines(nextOutlines);
    }

    notify('info', 'Đã xóa tài liệu và dữ liệu phân tích liên quan khỏi phiên làm việc.');
  };

  const handleAnalyzeTemplate = async (doc: UploadedDoc) => {
    setAnalyzingTemplate(true);
    try {
      const res = await fetch('/api/analyze/template', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          templateText: doc.rawText.slice(0, 80000),
          sourceDocId: doc.id,
          sourceFileName: doc.fileName,
        }),
      });
      const data = await parseResponseJson<{ error?: string; template?: ParsedTemplate }>(res);
      if (!res.ok || !data.template) {
        notify('error', data.error || 'Không thể phân tích mẫu giáo án.');
        return;
      }

      const tpl: ParsedTemplate = data.template;
      const nextTemplates = [
        tpl,
        ...templatesRef.current.filter((t) => t.sourceDocId !== doc.id),
      ];
      templatesRef.current = nextTemplates;
      setTemplates(nextTemplates);

      const distinctKinds = new Set(
        nextTemplates.map((t) => detectTemplateKind(t)).filter((k) => k !== 'unknown')
      );
      if (distinctKinds.size >= 2) {
        handleSelectTemplate(AUTO_TEMPLATE_ID);
        notify(
          'success',
          `Đã nhận diện mẫu "${tpl.templateName}" (${tpl.sections.length} đề mục) và bật tự động ghép đúng mẫu Lý thuyết / Thực hành theo từng bài.`
        );
      } else {
        handleSelectTemplate(tpl.id);
        notify(
          'success',
          `Đã nhận diện mẫu "${tpl.templateName}" gồm ${tpl.sections.length} đề mục.`
        );
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Lỗi kết nối.';
      notify('error', `Lỗi phân tích mẫu giáo án: ${msg}`);
    } finally {
      setAnalyzingTemplate(false);
    }
  };

  const handleAnalyzeReference = async (doc: UploadedDoc) => {
    setAnalyzingReference(true);
    try {
      const res = await fetch('/api/analyze/reference', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          referenceText: doc.rawText.slice(0, 130000),
          sourceDocId: doc.id,
          sourceFileName: doc.fileName,
        }),
      });
      const data = await parseResponseJson<{ error?: string; outline?: ParsedReferenceOutline }>(res);
      if (!res.ok || !data.outline) {
        notify('error', data.error || 'Không thể phân tích đề cương / tài liệu tham khảo.');
        return;
      }

      const outline = data.outline;
      const nextOutlines = [
        outline,
        ...referenceOutlinesRef.current.filter((o) => o.sourceDocId !== doc.id),
      ];
      referenceOutlinesRef.current = nextOutlines;
      setReferenceOutlines(nextOutlines);

      notify(
        'success',
        `Đã phân tích tài liệu "${outline.documentTitle}" (${outline.topics.length} bài/chủ đề để đối chiếu soạn giáo án).`
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Lỗi kết nối.';
      notify('error', `Lỗi phân tích đề cương / tài liệu tham khảo: ${msg}`);
    } finally {
      setAnalyzingReference(false);
    }
  };

  const handleAnalyzeCurriculum = async (doc: UploadedDoc) => {
    setAnalyzingCurriculum(true);
    try {
      const refTexts = documentsRef.current
        .filter((d) => d.category === 'reference' && d.status === 'ready')
        .map((d) => ({ fileName: d.fileName, text: d.rawText.slice(0, 120000) }));

      const res = await fetch('/api/analyze/teaching-plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          curriculumText: doc.rawText.slice(0, 150000),
          referenceTexts: refTexts,
          referenceOutlines: referenceOutlinesRef.current,
          sourceDocId: doc.id,
          sourceFileName: doc.fileName,
        }),
      });
      const data = await parseResponseJson<{ error?: string; curriculum?: ParsedCurriculum }>(res);
      if (!res.ok || !data.curriculum) {
        notify('error', data.error || 'Không thể phân tích kế hoạch giảng dạy.');
        return;
      }

      const curr: ParsedCurriculum = data.curriculum;
      const nextCurricula = [
        curr,
        ...curriculaRef.current.filter((c) => c.sourceDocId !== doc.id),
      ];
      curriculaRef.current = nextCurricula;
      setCurricula(nextCurricula);
      handleSelectCurriculum(curr.id);
      const totalLessons = curr.chapters.reduce((acc, ch) => acc + ch.lessons.length, 0);
      notify(
        'success',
        `Đã nhận diện kế hoạch giảng dạy môn "${curr.courseName}" (${curr.chapters.length} chương, ${totalLessons} buổi/bài học).`
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Lỗi kết nối.';
      notify('error', `Lỗi phân tích kế hoạch giảng dạy: ${msg}`);
    } finally {
      setAnalyzingCurriculum(false);
    }
  };

  const handleUpdateCurriculum = async (curr: ParsedCurriculum) => {
    setCurricula((prev) => prev.map((c) => (c.id === curr.id ? curr : c)));
    notify('success', 'Đã cập nhật thông tin kế hoạch giảng dạy trong phiên hiện tại.');
  };

  const handleUpdateTemplate = async (tpl: ParsedTemplate) => {
    setTemplates((prev) => prev.map((t) => (t.id === tpl.id ? tpl : t)));
    notify('success', 'Đã cập nhật cấu trúc mẫu giáo án trong phiên hiện tại.');
  };

  const handleSaveLessonPlan = async (plan: GeneratedLessonPlan) => {
    setLessonPlans((prev) => {
      const exists = prev.some((p) => p.id === plan.id);
      return exists ? prev.map((p) => (p.id === plan.id ? plan : p)) : [...prev, plan];
    });
  };

  const handleGenerateBatch = async (
    curriculum: ParsedCurriculum,
    selectedTemplate: ParsedTemplate | null,
    items: { chapter: ChapterItem; lesson: LessonItem }[]
  ) => {
    const templateKey = selectedTemplate ? selectedTemplate.id : AUTO_TEMPLATE_ID;
    const teachablePairs = items
      .map((entry) => {
        const matchedTemplate = resolveTemplateForLesson(
          templates,
          templateKey,
          entry.lesson,
          curriculum,
          teachingMode
        );
        return { ...entry, matchedTemplate };
      })
      .filter(
        (pair): pair is { chapter: ChapterItem; lesson: LessonItem; matchedTemplate: ParsedTemplate } =>
          Boolean(pair.matchedTemplate) &&
          computeLessonDuration(pair.lesson, {
            teachingMode,
            templateName: pair.matchedTemplate?.templateName,
            curriculumTheoryHours: curriculum.theoryHours,
            curriculumPracticeHours: curriculum.practiceHours,
          }).isTeachable
      );

    if (teachablePairs.length === 0) {
      notify(
        'info',
        'Không có bài học nào có giờ Lý thuyết hoặc Thực hành theo chế độ đã chọn (giờ tự học không soạn giáo án).'
      );
      return;
    }

    abortGenerationRef.current = false;
    setIsGenerating(true);

    const refTexts = documentsRef.current
      .filter((d) => d.category === 'reference' && d.status === 'ready')
      .map((d) => ({ fileName: d.fileName, text: d.rawText.slice(0, 200000) }));

    const curriculumDoc =
      documentsRef.current.find((d) => d.id === curriculum.sourceDocId && d.status === 'ready') ||
      documentsRef.current.find((d) => d.category === 'curriculum' && d.status === 'ready');

    let successCount = 0;

    try {
      for (let i = 0; i < teachablePairs.length; i++) {
        if (abortGenerationRef.current) {
          notify(
            'info',
            `Đã dừng tiến trình soạn giáo án (hoàn thành ${successCount}/${teachablePairs.length} bài).`
          );
          break;
        }

        const { chapter, lesson, matchedTemplate } = teachablePairs[i];
        setGenerationProgress({
          current: i + 1,
          total: teachablePairs.length,
          currentTitle: `Bài ${lesson.order}: ${lesson.title}`,
        });

        const res = await fetch('/api/lessons/generate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            curriculum,
            curriculumRawText: (curriculumDoc?.rawText || '').slice(0, 200000),
            chapter: { id: chapter.id, order: chapter.order, title: chapter.title },
            lesson,
            template: matchedTemplate,
            referenceTexts: refTexts,
            referenceOutlines: referenceOutlinesRef.current,
            teachingMode,
            lecturerName,
            className,
          }),
        });

        const data = await parseResponseJson<{ error?: string; lessonPlan?: GeneratedLessonPlan }>(res);
        if (!res.ok || !data.lessonPlan) {
          notify(
            'error',
            `Lỗi khi soạn "Bài ${lesson.order}: ${lesson.title}": ${data.error || 'Không xác định'}`
          );
          if (teachablePairs.length === 1) break;
          continue;
        }

        const generated: GeneratedLessonPlan = data.lessonPlan;
        await handleSaveLessonPlan(generated);
        successCount++;
      }

      if (!abortGenerationRef.current && successCount > 0) {
        notify(
          'success',
          `Đã soạn xong ${successCount}/${teachablePairs.length} giáo án theo đúng chuẩn LT 45p/tiết · TH 60p/tiết (không tính giờ tự học).`
        );
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Lỗi kết nối máy chủ.';
      notify('error', `Lỗi khi gọi AI soạn giáo án: ${msg}`);
    } finally {
      setIsGenerating(false);
      setGenerationProgress(null);
    }
  };

  const handleStopGeneration = () => {
    abortGenerationRef.current = true;
  };

  const activeCurriculum =
    curricula.find((c) => c.id === activeCurriculumId) || curricula[0] || null;
  const isAutoTemplate = activeTemplateId === AUTO_TEMPLATE_ID && templates.length > 1;
  const activeTemplate =
    templates.find((t) => t.id === activeTemplateId) || templates[0] || null;

  return (
    <div className="min-h-screen flex flex-col bg-[#F4F7FB] text-[#0F172A]">
      {/* Strict 3-Zone Top Bar */}
      <header className="bg-gradient-to-r from-[#08172E] via-[#0B1F3A] to-[#102A43] text-white border-b border-white/10 shadow-sm">
        <div className="max-w-[1360px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4 sm:gap-8">
          {/* Zone 1: Single-line Brand Wordmark */}
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              switchTab('upload');
            }}
            className="text-base sm:text-lg font-extrabold tracking-tight text-white whitespace-nowrap shrink-0"
          >
            VKTECH-LessonPro
          </a>

          {/* Zone 2: 3 Main Area Links */}
          <nav
            aria-label="Khu vực chính"
            className="flex items-center gap-4 sm:gap-8 overflow-x-auto no-scrollbar"
          >
            <button
              type="button"
              onClick={() => switchTab('upload')}
              className={`py-2 text-sm font-semibold whitespace-nowrap shrink-0 border-b-2 transition-colors ${
                activeTab === 'upload'
                  ? 'border-[#60A5FA] text-white'
                  : 'border-transparent text-blue-200/85 hover:text-white'
              }`}
            >
              01. Tải tài liệu
            </button>
            <button
              type="button"
              onClick={() => switchTab('compose')}
              className={`py-2 text-sm font-semibold whitespace-nowrap shrink-0 border-b-2 transition-colors ${
                activeTab === 'compose'
                  ? 'border-[#60A5FA] text-white'
                  : 'border-transparent text-blue-200/85 hover:text-white'
              }`}
            >
              02. Soạn giáo án
            </button>
            <button
              type="button"
              onClick={() => switchTab('export')}
              className={`py-2 text-sm font-semibold whitespace-nowrap shrink-0 border-b-2 transition-colors ${
                activeTab === 'export'
                  ? 'border-[#60A5FA] text-white'
                  : 'border-transparent text-blue-200/85 hover:text-white'
              }`}
            >
              03. Xuất giáo án
            </button>
          </nav>

          {/* Zone 3: 1 Primary CTA */}
          <div className="hidden sm:flex items-center shrink-0">
            {activeTab === 'upload' && (
              <button
                type="button"
                onClick={() => switchTab('compose')}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-[#0B1F3A] bg-white hover:bg-blue-50 rounded-lg transition-colors whitespace-nowrap shrink-0 shadow-xs"
              >
                <Sparkles className="w-3.5 h-3.5 text-[#1D4ED8]" />
                Soạn giáo án AI
              </button>
            )}
            {activeTab === 'compose' && (
              <button
                type="button"
                onClick={() => switchTab('export')}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-[#0B1F3A] bg-white hover:bg-blue-50 rounded-lg transition-colors whitespace-nowrap shrink-0 shadow-xs"
              >
                <FileDown className="w-3.5 h-3.5 text-[#1D4ED8]" />
                Xuất file DOCX
              </button>
            )}
            {activeTab === 'export' && (
              <button
                type="button"
                onClick={() => switchTab('upload')}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-[#0B1F3A] bg-white hover:bg-blue-50 rounded-lg transition-colors whitespace-nowrap shrink-0 shadow-xs"
              >
                <FileUp className="w-3.5 h-3.5 text-[#1D4ED8]" />
                Quản lý tài liệu
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Context Banner below Top Bar */}
      <div className="bg-white border-b border-slate-200">
        <div className="max-w-[1360px] mx-auto px-4 sm:px-6 py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h1 className="text-base sm:text-lg font-extrabold tracking-tight text-[#0B1F3A]">
              VKTECH-LessonPro - HỆ THỐNG SOẠN GIÁO ÁN THÔNG MINH
            </h1>
            <p className="text-xs sm:text-sm font-medium text-[#1D4ED8] mt-0.5">
              Dành cho Giảng viên các trường Cao đẳng Nghề
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 text-xs text-slate-600 lg:border-l lg:border-slate-200 lg:pl-5">
            <span>
              Mẫu giáo án:{' '}
              <strong className="text-[#0B1F3A]">
                {isAutoTemplate
                  ? `Tự động ghép (${templates.length} mẫu)`
                  : activeTemplate
                    ? activeTemplate.templateName
                    : 'Chưa tải'}
              </strong>
            </span>
            <span aria-hidden="true" className="text-slate-300">
              ·
            </span>
            <span>
              Môn học:{' '}
              <strong className="text-[#0B1F3A]">
                {activeCurriculum ? activeCurriculum.courseName : 'Chưa tải'}
              </strong>
            </span>
            <span aria-hidden="true" className="text-slate-300">
              ·
            </span>
            <span className="font-mono-tabular">
              Đã soạn: <strong className="text-[#1D4ED8]">{lessonPlans.length}</strong> bài
            </span>
          </div>
        </div>
      </div>

      {/* Main Content */}
      <main className="flex-1 max-w-[1360px] w-full mx-auto px-4 sm:px-6 py-6 sm:py-8">
        {activeTab === 'upload' && (
          <UploadWorkspace
            documents={documents}
            curricula={curricula}
            templates={templates}
            referenceOutlines={referenceOutlines}
            activeCurriculumId={activeCurriculumId}
            activeTemplateId={activeTemplateId}
            onUploadFile={handleUploadFile}
            onDeleteDoc={handleDeleteDoc}
            onAnalyzeCurriculum={handleAnalyzeCurriculum}
            onAnalyzeTemplate={handleAnalyzeTemplate}
            onAnalyzeReference={handleAnalyzeReference}
            onUpdateCurriculum={handleUpdateCurriculum}
            onUpdateTemplate={handleUpdateTemplate}
            onSelectCurriculum={handleSelectCurriculum}
            onSelectTemplate={handleSelectTemplate}
            onGoToCompose={() => switchTab('compose')}
            uploadingCategory={uploadingCategory}
            analyzingCurriculum={analyzingCurriculum}
            analyzingTemplate={analyzingTemplate}
            analyzingReference={analyzingReference}
          />
        )}

        {activeTab === 'compose' && (
          <ComposeWorkspace
            curricula={curricula}
            templates={templates}
            activeCurriculumId={activeCurriculumId}
            activeTemplateId={activeTemplateId}
            lessonPlans={lessonPlans}
            teachingMode={teachingMode}
            lecturerName={lecturerName}
            className={className}
            onSelectCurriculum={handleSelectCurriculum}
            onSelectTemplate={handleSelectTemplate}
            onUpdatePrefs={handleUpdatePrefs}
            onGenerateBatch={handleGenerateBatch}
            onStopGeneration={handleStopGeneration}
            onSaveLessonPlan={handleSaveLessonPlan}
            onGoToUpload={() => switchTab('upload')}
            onGoToExport={() => switchTab('export')}
            isGenerating={isGenerating}
            generationProgress={generationProgress}
          />
        )}

        {activeTab === 'export' && (
          <ExportWorkspace
            curricula={curricula}
            templates={templates}
            activeCurriculumId={activeCurriculumId}
            activeTemplateId={activeTemplateId}
            lessonPlans={lessonPlans}
            coverPage={coverPage}
            onUpdateCoverPage={handleUpdateCoverPage}
            onSelectCurriculum={handleSelectCurriculum}
            onGoToCompose={() => switchTab('compose')}
            onNotify={notify}
          />
        )}
      </main>

      {/* Clean Footer */}
      <footer className="bg-white border-t border-slate-200 py-4 px-4 sm:px-6">
        <div className="max-w-[1360px] mx-auto flex items-center justify-center text-xs text-slate-600 text-center">
          <span className="font-medium text-[#0B1F3A]">
            © 2026 Vktech | Thiết kế &amp; phát triển bởi Ngô Bến (Khoa CNTT - CĐCN Việt-Hàn BG)
          </span>
        </div>
      </footer>

      {/* Notification Toast */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed bottom-5 right-5 z-50 max-w-md border rounded-xl px-4 py-3 shadow-lg flex items-start gap-3 ${
            toast.type === 'success'
              ? 'bg-white border-emerald-300 text-slate-900'
              : toast.type === 'error'
                ? 'bg-white border-red-300 text-slate-900'
                : 'bg-white border-[#BFDBFE] text-slate-900'
          }`}
        >
          {toast.type === 'success' && (
            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
          )}
          {toast.type === 'error' && (
            <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
          )}
          {toast.type === 'info' && (
            <Info className="w-5 h-5 text-[#1D4ED8] shrink-0 mt-0.5" />
          )}
          <div className="text-xs sm:text-sm font-medium leading-snug flex-1">
            {toast.message}
          </div>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="p-0.5 text-slate-400 hover:text-slate-700 shrink-0"
            aria-label="Đóng thông báo"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
}
