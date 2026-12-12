import React, { useState } from 'react';
import {
  Sparkles,
  CheckCircle2,
  Clock,
  Loader2,
  Save,
  Plus,
  Trash2,
  Square,
  FileDown,
  AlertTriangle,
  RefreshCw,
} from 'lucide-react';
import type {
  ParsedCurriculum,
  ParsedTemplate,
  GeneratedLessonPlan,
  GenerationScope,
  LessonItem,
  ChapterItem,
  TeachingTimeMode,
} from '../types';
import {
  AUTO_TEMPLATE_ID,
  CLASS_STABILIZATION_ATTENDANCE_FIELD,
  CLASS_STABILIZATION_PPE_FIELD,
  CLASS_STABILIZATION_TIME_LABEL,
  cleanClassStabilizationTitle,
  computeLessonDuration,
  detectTemplateKind,
  findPreviousLessonLabel,
  formatChapterDisplayTitle,
  formatLessonDisplayTitle,
  getSelfEvaluationLines,
  isClassStabilizationSection,
  isCoverPageDuplicateField,
  isNumberedSubHeading,
  isSelfEvaluationSection,
  isTeachingOrgHeadingSection,
  resolveTemplateForLesson,
  shouldKeepSubheadingsRegular,
  shouldUseDashBulletsOnly,
  templateKindToLabel,
} from '../utils/lessonFormatting';

interface ComposeWorkspaceProps {
  curricula: ParsedCurriculum[];
  templates: ParsedTemplate[];
  activeCurriculumId: string | null;
  activeTemplateId: string | null;
  lessonPlans: GeneratedLessonPlan[];
  teachingMode: TeachingTimeMode;
  lecturerName: string;
  className: string;
  onSelectCurriculum: (id: string) => void;
  onSelectTemplate: (id: string) => void;
  onUpdatePrefs: (prefs: {
    teachingMode?: TeachingTimeMode;
    lecturerName?: string;
    className?: string;
  }) => void;
  onGenerateBatch: (
    curriculum: ParsedCurriculum,
    template: ParsedTemplate | null,
    items: { chapter: ChapterItem; lesson: LessonItem }[]
  ) => Promise<void>;
  onStopGeneration: () => void;
  onSaveLessonPlan: (plan: GeneratedLessonPlan) => Promise<void>;
  onGoToUpload: () => void;
  onGoToExport: () => void;
  isGenerating: boolean;
  generationProgress: { current: number; total: number; currentTitle: string } | null;
}

export const ComposeWorkspace: React.FC<ComposeWorkspaceProps> = ({
  curricula,
  templates,
  activeCurriculumId,
  activeTemplateId,
  lessonPlans,
  teachingMode,
  lecturerName,
  className,
  onSelectCurriculum,
  onSelectTemplate,
  onUpdatePrefs,
  onGenerateBatch,
  onStopGeneration,
  onSaveLessonPlan,
  onGoToUpload,
  onGoToExport,
  isGenerating,
  generationProgress,
}) => {
  const activeCurriculum =
    curricula.find((c) => c.id === activeCurriculumId) || curricula[0] || null;
  const isAutoTemplate = activeTemplateId === AUTO_TEMPLATE_ID && templates.length > 1;
  const activeTemplate =
    templates.find((t) => t.id === activeTemplateId) || templates[0] || null;

  const [scope, setScope] = useState<GenerationScope>('lesson');
  const [selectedChapterId, setSelectedChapterId] = useState<string>('');
  const [selectedLessonId, setSelectedLessonId] = useState<string>('');
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  if (!activeCurriculum || !activeTemplate) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-center max-w-2xl mx-auto">
        <AlertTriangle className="w-10 h-10 text-[#1D4ED8] mx-auto mb-3" />
        <h2 className="text-lg font-bold text-[#0B1F3A]">
          Chưa đủ dữ liệu để soạn giáo án
        </h2>
        <p className="text-sm text-slate-600 mt-2">
          {!activeTemplate && !activeCurriculum
            ? 'Vui lòng tải lên và phân tích Mẫu giáo án cùng Kế hoạch giảng dạy trước khi soạn.'
            : !activeTemplate
              ? 'Vui lòng tải lên và phân tích Mẫu giáo án của nhà trường trước khi soạn.'
              : 'Vui lòng tải lên và phân tích Kế hoạch giảng dạy của môn học / mô đun trước khi soạn.'}
        </p>
        <button
          type="button"
          onClick={onGoToUpload}
          className="mt-5 inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors"
        >
          Quay lại khu vực Tải tài liệu
        </button>
      </div>
    );
  }

  const effectiveChapter =
    activeCurriculum.chapters.find((c) => c.id === selectedChapterId) ||
    activeCurriculum.chapters[0];

  const allLessonsFlat: { chapter: ChapterItem; lesson: LessonItem }[] =
    activeCurriculum.chapters.flatMap((ch) =>
      ch.lessons.map((ls) => ({ chapter: ch, lesson: ls }))
    );

  const effectiveLessonEntry =
    allLessonsFlat.find((item) => item.lesson.id === selectedLessonId) || allLessonsFlat[0];

  const getPlanForLesson = (lessonId: string): GeneratedLessonPlan | undefined =>
    lessonPlans.find(
      (lp) => lp.curriculumId === activeCurriculum.id && lp.lessonId === lessonId
    );

  const currentPlan = effectiveLessonEntry
    ? getPlanForLesson(effectiveLessonEntry.lesson.id)
    : undefined;

  const getTemplateForLesson = (ls: LessonItem) =>
    resolveTemplateForLesson(templates, activeTemplateId, ls, activeCurriculum, teachingMode) ||
    activeTemplate;

  const getDurationForLesson = (ls: LessonItem) => {
    const tpl = getTemplateForLesson(ls);
    return computeLessonDuration(ls, {
      teachingMode,
      templateName: tpl?.templateName,
      curriculumTheoryHours: activeCurriculum.theoryHours,
      curriculumPracticeHours: activeCurriculum.practiceHours,
    });
  };

  const handleTriggerGenerate = async () => {
    if (!effectiveLessonEntry && scope === 'lesson') return;
    let targets: { chapter: ChapterItem; lesson: LessonItem }[] = [];

    if (scope === 'lesson' && effectiveLessonEntry) {
      targets = [effectiveLessonEntry];
    } else if (scope === 'chapter' && effectiveChapter) {
      targets = effectiveChapter.lessons.map((ls) => ({
        chapter: effectiveChapter,
        lesson: ls,
      }));
    } else if (scope === 'course') {
      targets = allLessonsFlat;
    }

    if (targets.length === 0) return;
    await onGenerateBatch(activeCurriculum, isAutoTemplate ? null : activeTemplate, targets);
  };

  // Editing handlers for the currently displayed lesson plan
  const updateHeaderValue = async (field: string, value: string) => {
    if (!currentPlan) return;
    const updated: GeneratedLessonPlan = {
      ...currentPlan,
      headerValues: { ...currentPlan.headerValues, [field]: value },
      updatedAt: new Date().toISOString(),
    };
    await onSaveLessonPlan(updated);
  };

  const updateSectionText = async (sectionId: string, text: string) => {
    if (!currentPlan) return;
    const updated: GeneratedLessonPlan = {
      ...currentPlan,
      sections: currentPlan.sections.map((s) =>
        s.sectionId === sectionId ? { ...s, contentText: text } : s
      ),
      updatedAt: new Date().toISOString(),
    };
    await onSaveLessonPlan(updated);
  };

  const updateSectionListItem = async (sectionId: string, itemIdx: number, val: string) => {
    if (!currentPlan) return;
    const updated: GeneratedLessonPlan = {
      ...currentPlan,
      sections: currentPlan.sections.map((s) => {
        if (s.sectionId !== sectionId) return s;
        const nextList = [...(s.listItems || [])];
        nextList[itemIdx] = val;
        return { ...s, listItems: nextList };
      }),
      updatedAt: new Date().toISOString(),
    };
    await onSaveLessonPlan(updated);
  };

  const addSectionListItem = async (sectionId: string) => {
    if (!currentPlan) return;
    const updated: GeneratedLessonPlan = {
      ...currentPlan,
      sections: currentPlan.sections.map((s) =>
        s.sectionId === sectionId
          ? { ...s, listItems: [...(s.listItems || []), 'Nội dung mới'] }
          : s
      ),
      updatedAt: new Date().toISOString(),
    };
    await onSaveLessonPlan(updated);
  };

  const removeSectionListItem = async (sectionId: string, itemIdx: number) => {
    if (!currentPlan) return;
    const updated: GeneratedLessonPlan = {
      ...currentPlan,
      sections: currentPlan.sections.map((s) =>
        s.sectionId === sectionId
          ? { ...s, listItems: (s.listItems || []).filter((_, i) => i !== itemIdx) }
          : s
      ),
      updatedAt: new Date().toISOString(),
    };
    await onSaveLessonPlan(updated);
  };

  const updateTableCell = async (
    sectionId: string,
    rowIdx: number,
    colIdx: number,
    val: string
  ) => {
    if (!currentPlan) return;
    const updated: GeneratedLessonPlan = {
      ...currentPlan,
      sections: currentPlan.sections.map((s) => {
        if (s.sectionId !== sectionId) return s;
        const rows = (s.rows || []).map((r, rI) =>
          rI === rowIdx ? r.map((cell, cI) => (cI === colIdx ? val : cell)) : r
        );
        return { ...s, rows };
      }),
      updatedAt: new Date().toISOString(),
    };
    await onSaveLessonPlan(updated);
  };

  const addTableRow = async (sectionId: string) => {
    if (!currentPlan) return;
    const updated: GeneratedLessonPlan = {
      ...currentPlan,
      sections: currentPlan.sections.map((s) => {
        if (s.sectionId !== sectionId) return s;
        const colLen = s.columns?.length || 1;
        return { ...s, rows: [...(s.rows || []), Array(colLen).fill('')] };
      }),
      updatedAt: new Date().toISOString(),
    };
    await onSaveLessonPlan(updated);
  };

  const removeTableRow = async (sectionId: string, rowIdx: number) => {
    if (!currentPlan) return;
    const updated: GeneratedLessonPlan = {
      ...currentPlan,
      sections: currentPlan.sections.map((s) =>
        s.sectionId === sectionId
          ? { ...s, rows: (s.rows || []).filter((_, i) => i !== rowIdx) }
          : s
      ),
      updatedAt: new Date().toISOString(),
    };
    await onSaveLessonPlan(updated);
  };

  const handleManualSaveConfirm = async () => {
    if (!currentPlan) return;
    await onSaveLessonPlan({ ...currentPlan, updatedAt: new Date().toISOString() });
    setSavedNotice('Đã cập nhật nội dung giáo án cho phiên làm việc hiện tại.');
    setTimeout(() => setSavedNotice(null), 2500);
  };

  const generatedCount = allLessonsFlat.filter((item) =>
    Boolean(getPlanForLesson(item.lesson.id))
  ).length;

  return (
    <div className="space-y-6">
      {/* Control Toolbar */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              Môn học / Mô đun
            </label>
            <select
              value={activeCurriculum.id}
              onChange={(e) => {
                onSelectCurriculum(e.target.value);
                setSelectedChapterId('');
                setSelectedLessonId('');
              }}
              className="w-full px-3 py-2 text-sm font-medium border border-slate-300 rounded-lg bg-white text-[#0B1F3A] focus:outline-none focus:border-[#1D4ED8]"
            >
              {curricula.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.courseName} ({c.courseCode})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              Mẫu giáo án áp dụng
            </label>
            <select
              value={isAutoTemplate ? AUTO_TEMPLATE_ID : activeTemplate.id}
              onChange={(e) => onSelectTemplate(e.target.value)}
              className="w-full px-3 py-2 text-sm font-medium border border-slate-300 rounded-lg bg-white text-[#0B1F3A] focus:outline-none focus:border-[#1D4ED8]"
            >
              {templates.length > 1 && (
                <option value={AUTO_TEMPLATE_ID}>
                  Tự động ghép mẫu theo từng bài (Lý thuyết / Thực hành)
                </option>
              )}
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.templateName} ({t.sections.length} đề mục)
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              Giảng viên & Lớp (tùy chọn)
            </label>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                placeholder="Tên giảng viên"
                value={lecturerName}
                onChange={(e) => onUpdatePrefs({ lecturerName: e.target.value })}
                className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#1D4ED8]"
              />
              <input
                type="text"
                placeholder="Lớp học"
                value={className}
                onChange={(e) => onUpdatePrefs({ className: e.target.value })}
                className="w-full px-2.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#1D4ED8]"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              Tính giờ giảng (LT 45p · TH 60p · Bỏ tự học)
            </label>
            <select
              value={teachingMode}
              onChange={(e) => onUpdatePrefs({ teachingMode: e.target.value as TeachingTimeMode })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:border-[#1D4ED8]"
            >
              <option value="auto">Tự động: LT (45p/tiết) + TH (60p/tiết)</option>
              <option value="theory_only">Chỉ soạn giờ Lý thuyết (45 phút/tiết)</option>
              <option value="practice_only">Chỉ soạn giờ Thực hành (60 phút/tiết)</option>
            </select>
          </div>
        </div>

        {/* Scope Selector & Primary AI Generate CTA */}
        <div className="pt-4 border-t border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-xs font-semibold text-slate-600">Phạm vi soạn:</span>
            <div className="inline-flex items-center p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => setScope('lesson')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                  scope === 'lesson'
                    ? 'bg-white text-[#0B1F3A] shadow-sm'
                    : 'text-slate-600 hover:text-[#0B1F3A]'
                }`}
              >
                Một bài học
              </button>
              <button
                type="button"
                onClick={() => setScope('chapter')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                  scope === 'chapter'
                    ? 'bg-white text-[#0B1F3A] shadow-sm'
                    : 'text-slate-600 hover:text-[#0B1F3A]'
                }`}
              >
                Một chương
              </button>
              <button
                type="button"
                onClick={() => setScope('course')}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                  scope === 'course'
                    ? 'bg-white text-[#0B1F3A] shadow-sm'
                    : 'text-slate-600 hover:text-[#0B1F3A]'
                }`}
              >
                Toàn bộ kế hoạch giảng dạy
              </button>
            </div>

            {scope === 'chapter' && (
              <select
                value={effectiveChapter?.id || ''}
                onChange={(e) => setSelectedChapterId(e.target.value)}
                className="px-3 py-1.5 text-xs font-medium border border-slate-300 rounded-lg bg-white text-[#0B1F3A] max-w-xs"
              >
                {activeCurriculum.chapters.map((ch) => (
                  <option key={ch.id} value={ch.id}>
                    {formatChapterDisplayTitle(ch.order, ch.title)} ({ch.lessons.length} bài)
                  </option>
                ))}
              </select>
            )}

            {scope === 'lesson' && effectiveLessonEntry && (
              <span className="text-xs text-slate-600">
                Đang chọn:{' '}
                <strong className="text-[#0B1F3A]">
                  {formatLessonDisplayTitle(
                    effectiveLessonEntry.lesson.order,
                    effectiveLessonEntry.lesson.title
                  )}
                </strong>{' '}
                ({getDurationForLesson(effectiveLessonEntry.lesson).breakdownLabel})
              </span>
            )}
          </div>

          <div className="flex items-center gap-3 shrink-0 flex-wrap">
            {isGenerating ? (
              <button
                type="button"
                onClick={onStopGeneration}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg transition-colors whitespace-nowrap"
              >
                <Square className="w-4 h-4 fill-current" />
                Dừng soạn
              </button>
            ) : (
              <button
                type="button"
                onClick={handleTriggerGenerate}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-bold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors whitespace-nowrap"
              >
                <Sparkles className="w-4 h-4" />
                SOẠN GIÁO ÁN BẰNG AI
              </button>
            )}

            {generatedCount > 0 && (
              <button
                type="button"
                onClick={onGoToExport}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-[#0B1F3A] bg-[#F1F5F9] hover:bg-[#E2E8F0] rounded-lg transition-colors whitespace-nowrap"
              >
                <FileDown className="w-4 h-4" />
                Xuất DOCX ({generatedCount}/{allLessonsFlat.length})
              </button>
            )}
          </div>
        </div>

        {/* Active generation progress bar */}
        {isGenerating && generationProgress && (
          <div className="bg-[#EFF6FF] border border-[#BFDBFE] rounded-lg p-3.5">
            <div className="flex items-center justify-between gap-3 text-xs font-semibold text-[#0B1F3A] mb-2">
              <span className="inline-flex items-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin text-[#1D4ED8]" />
                Đang soạn bài {generationProgress.current}/{generationProgress.total}:{' '}
                {generationProgress.currentTitle}
              </span>
              <span className="font-mono-tabular">
                {Math.round((generationProgress.current / generationProgress.total) * 100)}%
              </span>
            </div>
            <div className="w-full h-2 bg-[#DBEAFE] rounded-full overflow-hidden">
              <div
                className="h-full bg-[#1D4ED8] transition-all duration-300"
                style={{
                  width: `${(generationProgress.current / generationProgress.total) * 100}%`,
                }}
              />
            </div>
          </div>
        )}
      </div>

      {/* Main Split Workspace: Left Lesson Tree, Right Lesson Plan Editor */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Chapters & Lessons Selector */}
        <div className="lg:col-span-4 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 bg-[#0B1F3A] text-white flex items-center justify-between">
            <span className="text-sm font-bold">Danh sách Chương & Bài học</span>
            <span className="text-xs font-mono-tabular text-blue-200">
              Đã soạn {generatedCount}/{allLessonsFlat.length}
            </span>
          </div>

          <div className="max-h-[680px] overflow-y-auto divide-y divide-slate-200">
            {activeCurriculum.chapters.map((ch) => (
              <div key={ch.id}>
                <div className="px-4 py-2.5 bg-slate-50 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setSelectedChapterId(ch.id)}
                    className="text-left text-xs font-bold text-[#0B1F3A] hover:text-[#1D4ED8]"
                  >
                    {formatChapterDisplayTitle(ch.order, ch.title)}
                  </button>
                  <span className="text-[11px] font-mono-tabular text-slate-500 shrink-0">
                    {ch.totalHours}h
                  </span>
                </div>
                <div className="divide-y divide-slate-100">
                  {ch.lessons.map((ls) => {
                    const isSelected = effectiveLessonEntry?.lesson.id === ls.id;
                    const hasPlan = Boolean(getPlanForLesson(ls.id));
                    const dur = getDurationForLesson(ls);
                    const matchedTpl = getTemplateForLesson(ls);
                    const tplLabel = templateKindToLabel(detectTemplateKind(matchedTpl));
                    return (
                      <button
                        key={ls.id}
                        type="button"
                        onClick={() => {
                          setSelectedChapterId(ch.id);
                          setSelectedLessonId(ls.id);
                        }}
                        className={`w-full text-left px-4 py-3 flex items-start justify-between gap-2 transition-colors ${
                          isSelected
                            ? 'bg-[#EFF6FF] text-[#0B1F3A]'
                            : 'hover:bg-slate-50 text-slate-800'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-semibold leading-snug">
                            {formatLessonDisplayTitle(ls.order, ls.title)}
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
                            <span className="font-mono-tabular text-slate-500">
                              {dur.isTeachable
                                ? `${dur.teachingHours} giờ (${dur.totalMinutes} phút)`
                                : 'Không có giờ giảng'}
                            </span>
                            {tplLabel && (
                              <>
                                <span aria-hidden="true" className="text-slate-300">
                                  ·
                                </span>
                                <span className="text-[11px] font-semibold text-[#1D4ED8]">
                                  {tplLabel}
                                </span>
                              </>
                            )}
                            <span aria-hidden="true" className="text-slate-300">
                              ·
                            </span>
                            {hasPlan ? (
                              <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                Đã soạn
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-slate-400">
                                <Clock className="w-3.5 h-3.5" />
                                Chưa soạn
                              </span>
                            )}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Right: Lesson Plan Viewer & Inline Editor */}
        <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl p-5 sm:p-6">
          {!effectiveLessonEntry ? (
            <div className="py-12 text-center text-sm text-slate-500">
              Kế hoạch giảng dạy chưa có bài học nào.
            </div>
          ) : !currentPlan ? (
            <div className="py-12 text-center space-y-4">
              {(() => {
                const dur = getDurationForLesson(effectiveLessonEntry.lesson);
                const matchedTpl = getTemplateForLesson(effectiveLessonEntry.lesson);
                return (
                  <>
                    <div className="max-w-md mx-auto">
                      <h3 className="text-base font-bold text-[#0B1F3A]">
                        {formatLessonDisplayTitle(
                          effectiveLessonEntry.lesson.order,
                          effectiveLessonEntry.lesson.title
                        )}
                      </h3>
                      <p className="text-xs text-slate-500 mt-1 font-mono-tabular">
                        {effectiveLessonEntry.chapter.title} · {dur.breakdownLabel}
                        {matchedTpl ? ` · Mẫu: ${matchedTpl.templateName}` : ''}
                      </p>
                      {effectiveLessonEntry.lesson.objectives && (
                        <p className="text-xs text-slate-600 mt-3 bg-slate-50 p-3 rounded-lg border border-slate-200 text-left">
                          <strong>Mục tiêu bài học:</strong> {effectiveLessonEntry.lesson.objectives}
                        </p>
                      )}
                    </div>

                    <button
                      type="button"
                      disabled={isGenerating || !dur.isTeachable}
                      onClick={() =>
                        onGenerateBatch(
                          activeCurriculum,
                          isAutoTemplate ? null : activeTemplate,
                          [effectiveLessonEntry]
                        )
                      }
                      className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-bold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-lg transition-colors"
                    >
                      {isGenerating ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Sparkles className="w-4 h-4" />
                      )}
                      {dur.isTeachable
                        ? 'Soạn giáo án cho bài này'
                        : 'Bài chỉ có giờ tự học — không soạn giáo án'}
                    </button>
                  </>
                );
              })()}
            </div>
          ) : (
            <div className="space-y-6">
              {/* Editor Header Bar */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200">
                <div>
                  <h3 className="text-base font-bold text-[#0B1F3A]">
                    Giáo án {formatLessonDisplayTitle(currentPlan.lessonOrder, currentPlan.lessonTitle)}
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5 font-mono-tabular">
                    Thời lượng cố định: {currentPlan.durationHours} giờ (
                    {currentPlan.durationMinutes} phút)
                    {currentPlan.templateName ? ` · ${currentPlan.templateName}` : ''} · Có thể chỉnh sửa trực tiếp bên dưới
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0 flex-wrap">
                  <button
                    type="button"
                    disabled={isGenerating}
                    onClick={() =>
                      onGenerateBatch(
                        activeCurriculum,
                        isAutoTemplate ? null : activeTemplate,
                        [effectiveLessonEntry]
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#1D4ED8] bg-[#EFF6FF] hover:bg-[#DBEAFE] rounded-lg transition-colors whitespace-nowrap"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Soạn lại bài này
                  </button>
                  <button
                    type="button"
                    onClick={handleManualSaveConfirm}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-[#0B1F3A] hover:bg-[#102A43] rounded-lg transition-colors whitespace-nowrap"
                  >
                    <Save className="w-3.5 h-3.5" />
                    Cập nhật chỉnh sửa
                  </button>
                </div>
              </div>

              {savedNotice && (
                <div className="text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 px-3 py-2 rounded-lg flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4" />
                  {savedNotice}
                </div>
              )}

              {/* Header Administrative Fields */}
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-4">
                <h4 className="text-xs font-bold text-[#0B1F3A] mb-3">
                  Thông tin hành chính đầu giáo án
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {(() => {
                    const hv = currentPlan.headerValues || {};
                    const ensureStandard = {
                      'GIÁO ÁN SỐ':
                        hv['GIÁO ÁN SỐ'] ??
                        hv['Giáo án số'] ??
                        String(currentPlan.lessonOrder).padStart(2, '0'),
                      'Thời gian thực hiện':
                        hv['Thời gian thực hiện'] ??
                        `${currentPlan.durationHours} giờ (${currentPlan.durationMinutes} phút)`,
                      'Tên chương/bài học trước':
                        hv['Tên chương/bài học trước'] ??
                        findPreviousLessonLabel(activeCurriculum, currentPlan.lessonId),
                      'Thực hiện ngày/từ ngày':
                        hv['Thực hiện ngày/từ ngày'] ?? hv['Ngày thực hiện'] ?? '',
                      'TÊN BÀI':
                        hv['TÊN BÀI'] ??
                        hv['Tên bài'] ??
                        formatLessonDisplayTitle(currentPlan.lessonOrder, currentPlan.lessonTitle),
                    };
                    const mergedEntries: [string, string][] = Object.entries(ensureStandard);
                    const standardKeys = new Set([
                      'giáo án số',
                      'số giáo án',
                      'thời gian thực hiện',
                      'tên chương/bài học trước',
                      'thực hiện ngày/từ ngày',
                      'ngày thực hiện',
                      'tên bài',
                    ]);
                    for (const [k, v] of Object.entries(hv)) {
                      if (
                        !standardKeys.has(k.trim().toLowerCase()) &&
                        !isCoverPageDuplicateField(k)
                      ) {
                        mergedEntries.push([k, v]);
                      }
                    }
                    return mergedEntries.map(([field, val]) => (
                      <div key={field}>
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                          {field}
                        </label>
                        <input
                          type="text"
                          value={val}
                          onChange={(e) => updateHeaderValue(field, e.target.value)}
                          className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded-md bg-white focus:outline-none focus:border-[#1D4ED8]"
                        />
                      </div>
                    ));
                  })()}
                </div>
              </div>

              {/* Editable Template Sections */}
              <div className="space-y-5">
                {currentPlan.sections.map((sec) => (
                  <div
                    key={sec.sectionId}
                    className="border border-slate-200 rounded-lg p-4 space-y-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <h4 className="text-sm font-bold text-[#0B1F3A]">
                        {isClassStabilizationSection(sec.title)
                          ? cleanClassStabilizationTitle(sec.title)
                          : sec.title}
                      </h4>
                      {isClassStabilizationSection(sec.title) && (
                        <span className="text-xs font-medium text-slate-700">
                          {CLASS_STABILIZATION_TIME_LABEL}
                        </span>
                      )}
                      {!isSelfEvaluationSection(sec.title) &&
                        !isTeachingOrgHeadingSection(sec.title) &&
                        !isClassStabilizationSection(sec.title) &&
                        sec.type === 'table' && (
                          <button
                            type="button"
                            onClick={() => addTableRow(sec.sectionId)}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-[#1D4ED8] hover:underline whitespace-nowrap"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            Thêm dòng
                          </button>
                        )}
                      {!isSelfEvaluationSection(sec.title) &&
                        !isTeachingOrgHeadingSection(sec.title) &&
                        !isClassStabilizationSection(sec.title) &&
                        sec.type === 'list' && (
                          <button
                            type="button"
                            onClick={() => addSectionListItem(sec.sectionId)}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-[#1D4ED8] hover:underline whitespace-nowrap"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            Thêm ý
                          </button>
                        )}
                    </div>

                    {isTeachingOrgHeadingSection(sec.title) && sec.type !== 'table' ? (
                      <p className="text-xs text-slate-500 italic">
                        Đề mục lớn (không hiển thị đoạn giới thiệu).
                      </p>
                    ) : isClassStabilizationSection(sec.title) && sec.type !== 'table' ? (
                      <div className="bg-slate-50 border border-slate-200 rounded-md p-3 space-y-1 text-sm text-slate-900">
                        <div>{CLASS_STABILIZATION_ATTENDANCE_FIELD}</div>
                        <div>{CLASS_STABILIZATION_PPE_FIELD}</div>
                      </div>
                    ) : isSelfEvaluationSection(sec.title) ? (
                      <div className="bg-slate-50 border border-slate-200 rounded-md p-3 space-y-1.5 text-sm text-slate-900">
                        {getSelfEvaluationLines(sec).map((line, idx) => (
                          <div key={idx} className="font-normal">
                            {line}
                          </div>
                        ))}
                      </div>
                    ) : sec.type === 'table' && sec.columns ? (
                      <div className="overflow-x-auto border border-slate-200 rounded-lg">
                        <table className="w-full text-xs border-collapse min-w-[640px]">
                          <thead>
                            <tr className="bg-[#EFF6FF] text-[#0B1F3A]">
                              {sec.columns.map((col, cIdx) => (
                                <th
                                  key={cIdx}
                                  className="px-2.5 py-2 text-left font-bold border-b border-r border-slate-200 last:border-r-0"
                                >
                                  {col}
                                </th>
                              ))}
                              <th className="w-9 px-1 py-2 border-b border-slate-200 text-center">
                                <span className="sr-only">Xóa</span>
                              </th>
                            </tr>
                          </thead>
                          <tbody>
                            {(sec.rows || []).map((row, rIdx) => (
                              <tr key={rIdx} className="border-b border-slate-200 last:border-b-0">
                                {sec.columns!.map((_, cIdx) => (
                                  <td
                                    key={cIdx}
                                    className="p-1.5 border-r border-slate-200 align-top"
                                  >
                                    <textarea
                                      rows={3}
                                      value={row[cIdx] ?? ''}
                                      onChange={(e) =>
                                        updateTableCell(
                                          sec.sectionId,
                                          rIdx,
                                          cIdx,
                                          e.target.value
                                        )
                                      }
                                      className="w-full p-1.5 text-xs leading-relaxed border border-transparent hover:border-slate-300 focus:border-[#1D4ED8] rounded focus:outline-none resize-y bg-transparent"
                                    />
                                  </td>
                                ))}
                                <td className="p-1.5 text-center align-top">
                                  <button
                                    type="button"
                                    onClick={() => removeTableRow(sec.sectionId, rIdx)}
                                    className="p-1 text-red-500 hover:bg-red-50 rounded"
                                    title="Xóa dòng này"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : sec.type === 'list' ? (
                      <div className="space-y-2">
                        {(sec.listItems || []).map((item, idx) => {
                          const isSub =
                            !shouldUseDashBulletsOnly(sec.title) && isNumberedSubHeading(item);
                          const isBold = isSub && !shouldKeepSubheadingsRegular(sec.title);
                          return (
                            <div key={idx} className="flex items-start gap-2">
                              <span className="text-slate-400 mt-2 text-xs w-3 text-center shrink-0">
                                {isSub ? '' : '-'}
                              </span>
                              <textarea
                                rows={isSub ? 1 : 2}
                                value={item}
                                onChange={(e) =>
                                  updateSectionListItem(sec.sectionId, idx, e.target.value)
                                }
                                className={`flex-1 px-2.5 py-1.5 text-sm border border-slate-200 rounded-md focus:outline-none focus:border-[#1D4ED8] resize-y ${
                                  isBold ? 'font-bold text-[#0B1F3A] bg-slate-50' : ''
                                }`}
                              />
                              <button
                                type="button"
                                onClick={() => removeSectionListItem(sec.sectionId, idx)}
                                className="p-1.5 text-red-500 hover:bg-red-50 rounded mt-1"
                                title="Xóa ý này"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <textarea
                        rows={4}
                        value={sec.contentText || ''}
                        onChange={(e) => updateSectionText(sec.sectionId, e.target.value)}
                        className="w-full px-3 py-2 text-sm leading-relaxed border border-slate-200 rounded-lg focus:outline-none focus:border-[#1D4ED8] resize-y"
                      />
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
