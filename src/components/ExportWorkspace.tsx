import React, { useState } from 'react';
import {
  FileDown,
  FileText,
  FolderArchive,
  Files,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  Loader2,
  AlertTriangle,
  Eye,
  BookMarked,
} from 'lucide-react';
import type {
  ParsedCurriculum,
  ParsedTemplate,
  GeneratedLessonPlan,
  GenerationScope,
  ExportBundleMode,
  CoverPageInfo,
} from '../types';
import {
  buildLessonFileName,
  buildBatchFileName,
  exportSingleLessonDocx,
  exportMergedLessonsDocx,
  exportSeparateLessonsZip,
} from '../utils/docxExport';
import {
  CLASS_STABILIZATION_ATTENDANCE_FIELD,
  CLASS_STABILIZATION_MINUTES,
  CLASS_STABILIZATION_PPE_FIELD,
  cleanClassStabilizationTitle,
  formatChapterDisplayTitle,
  formatLessonDisplayTitle,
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
  resolvePlanLessonTypeLabel,
  resolvePlanTemplate,
  shouldKeepSubheadingsRegular,
  shouldUseDashBulletsOnly,
} from '../utils/lessonFormatting';
import { CoverPageForm } from './CoverPageForm';

interface ExportWorkspaceProps {
  curricula: ParsedCurriculum[];
  templates: ParsedTemplate[];
  activeCurriculumId: string | null;
  activeTemplateId: string | null;
  lessonPlans: GeneratedLessonPlan[];
  coverPage: CoverPageInfo;
  onUpdateCoverPage: (patch: Partial<CoverPageInfo>) => void;
  onSelectCurriculum: (id: string) => void;
  onGoToCompose: () => void;
  onNotify: (type: 'success' | 'error' | 'info', message: string) => void;
}

export const ExportWorkspace: React.FC<ExportWorkspaceProps> = ({
  curricula,
  templates,
  activeCurriculumId,
  activeTemplateId,
  lessonPlans,
  coverPage,
  onUpdateCoverPage,
  onSelectCurriculum,
  onGoToCompose,
  onNotify,
}) => {
  const activeCurriculum =
    curricula.find((c) => c.id === activeCurriculumId) || curricula[0] || null;
  const activeTemplate =
    templates.find((t) => t.id === activeTemplateId) || templates[0] || null;

  const [scope, setScope] = useState<GenerationScope>('lesson');
  const [bundleMode, setBundleMode] = useState<ExportBundleMode>('separate');
  const [showCoverForm, setShowCoverForm] = useState<boolean>(true);
  const [selectedChapterId, setSelectedChapterId] = useState<string>('');
  const [selectedLessonId, setSelectedLessonId] = useState<string>('');
  const [previewIdx, setPreviewIdx] = useState<number>(0);
  const [isExporting, setIsExporting] = useState(false);

  if (!activeCurriculum) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-center max-w-2xl mx-auto">
        <AlertTriangle className="w-10 h-10 text-[#1D4ED8] mx-auto mb-3" />
        <h2 className="text-lg font-bold text-[#0B1F3A]">Chưa có giáo án nào để xuất</h2>
        <p className="text-sm text-slate-600 mt-2">
          Vui lòng hoàn thành bước tải tài liệu và soạn giáo án bằng AI trước khi xuất file Word.
        </p>
        <button
          type="button"
          onClick={onGoToCompose}
          className="mt-5 inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors"
        >
          Chuyển đến Soạn giáo án
        </button>
      </div>
    );
  }

  const coursePlans = lessonPlans
    .filter((lp) => lp.curriculumId === activeCurriculum.id)
    .sort((a, b) => {
      const chA = activeCurriculum.chapters.findIndex((c) => c.id === a.chapterId);
      const chB = activeCurriculum.chapters.findIndex((c) => c.id === b.chapterId);
      if (chA !== chB) return chA - chB;
      return a.lessonOrder - b.lessonOrder;
    });

  if (coursePlans.length === 0) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-center max-w-2xl mx-auto">
        <FileText className="w-10 h-10 text-[#1D4ED8] mx-auto mb-3" />
        <h2 className="text-lg font-bold text-[#0B1F3A]">
          Môn &ldquo;{activeCurriculum.courseName}&rdquo; chưa có giáo án đã soạn
        </h2>
        <p className="text-sm text-slate-600 mt-2">
          Hãy chuyển sang khu vực Soạn giáo án để AI tạo nội dung cho ít nhất một bài học, sau đó quay lại đây để xem trước và xuất file DOCX.
        </p>
        <button
          type="button"
          onClick={onGoToCompose}
          className="mt-5 inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg transition-colors"
        >
          Đi tới Soạn giáo án
        </button>
      </div>
    );
  }

  const effectiveChapter =
    activeCurriculum.chapters.find((c) => c.id === selectedChapterId) ||
    activeCurriculum.chapters[0];

  const effectiveSinglePlan =
    coursePlans.find((p) => p.lessonId === selectedLessonId) || coursePlans[0];

  let targetPlans: GeneratedLessonPlan[] = [];
  let scopeLabel = '';

  if (scope === 'lesson' && effectiveSinglePlan) {
    targetPlans = [effectiveSinglePlan];
    scopeLabel = `Bai_${effectiveSinglePlan.lessonOrder}`;
  } else if (scope === 'chapter' && effectiveChapter) {
    targetPlans = coursePlans.filter((p) => p.chapterId === effectiveChapter.id);
    scopeLabel = `Chuong_${effectiveChapter.order}`;
  } else {
    targetPlans = coursePlans;
    scopeLabel = 'ToanBoMon';
  }

  const safePreviewIdx = Math.min(previewIdx, Math.max(0, targetPlans.length - 1));
  const previewPlan = targetPlans[safePreviewIdx] || null;
  const previewTemplate = previewPlan
    ? resolvePlanTemplate(previewPlan, templates, activeTemplate)
    : activeTemplate;
  const previewCoverLessonType = previewPlan
    ? resolvePlanLessonTypeLabel({
        coverPage,
        plan: previewPlan,
        template: previewTemplate,
        curriculum: activeCurriculum,
      })
    : 'LÝ THUYẾT';

  const expectedFileName =
    targetPlans.length === 0
      ? 'Chưa có bài học phù hợp'
      : scope === 'lesson' || targetPlans.length === 1
        ? buildLessonFileName(targetPlans[0])
        : bundleMode === 'merged'
          ? buildBatchFileName(activeCurriculum.courseName, `${scopeLabel}_TongHop`, 'docx')
          : buildBatchFileName(activeCurriculum.courseName, `${scopeLabel}_TungBai`, 'zip');

  const handleExport = async () => {
    if (targetPlans.length === 0) {
      onNotify('error', 'Không có bài giáo án nào đã soạn trong phạm vi này để xuất.');
      return;
    }
    setIsExporting(true);
    try {
      let exportedName = '';
      if (scope === 'lesson' || targetPlans.length === 1) {
        exportedName = await exportSingleLessonDocx(
          targetPlans[0],
          templates,
          coverPage,
          activeCurriculum
        );
      } else if (bundleMode === 'merged') {
        exportedName = await exportMergedLessonsDocx(
          targetPlans,
          activeCurriculum.courseName,
          scopeLabel,
          templates,
          coverPage,
          activeCurriculum
        );
      } else {
        exportedName = await exportSeparateLessonsZip(
          targetPlans,
          activeCurriculum.courseName,
          scopeLabel,
          templates,
          coverPage,
          activeCurriculum
        );
      }
      onNotify('success', `Đã xuất thành công tệp "${exportedName}".`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Lỗi tạo file Word.';
      onNotify('error', `Không thể xuất file Word: ${msg}`);
    } finally {
      setIsExporting(false);
    }
  };

  const handleDownloadIndividual = async (plan: GeneratedLessonPlan) => {
    try {
      const fileName = await exportSingleLessonDocx(
        plan,
        templates,
        coverPage,
        activeCurriculum
      );
      onNotify('success', `Đã tải xuống "${fileName}".`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Lỗi tải file.';
      onNotify('error', msg);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Left: Export Settings Panel */}
      <div className="lg:col-span-4 space-y-5">
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
          <div>
            <h2 className="text-base font-bold text-[#0B1F3A]">Tùy chọn xuất file Word (DOCX)</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Giữ đúng đề mục, thứ tự và bảng biểu theo mẫu của nhà trường.
            </p>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Môn học / Mô đun
            </label>
            <select
              value={activeCurriculum.id}
              onChange={(e) => {
                onSelectCurriculum(e.target.value);
                setSelectedChapterId('');
                setSelectedLessonId('');
                setPreviewIdx(0);
              }}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white text-[#0B1F3A]"
            >
              {curricula.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.courseName} ({c.courseCode})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Phạm vi xuất giáo án
            </label>
            <div className="grid grid-cols-1 gap-2">
              <button
                type="button"
                onClick={() => {
                  setScope('lesson');
                  setPreviewIdx(0);
                }}
                className={`text-left px-3.5 py-2.5 rounded-lg border text-sm font-medium transition-colors ${
                  scope === 'lesson'
                    ? 'bg-[#EFF6FF] border-[#1D4ED8] text-[#0B1F3A] font-semibold'
                    : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                Một bài học (.docx)
              </button>
              <button
                type="button"
                onClick={() => {
                  setScope('chapter');
                  setPreviewIdx(0);
                }}
                className={`text-left px-3.5 py-2.5 rounded-lg border text-sm font-medium transition-colors ${
                  scope === 'chapter'
                    ? 'bg-[#EFF6FF] border-[#1D4ED8] text-[#0B1F3A] font-semibold'
                    : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                Toàn bộ bài trong một chương
              </button>
              <button
                type="button"
                onClick={() => {
                  setScope('course');
                  setPreviewIdx(0);
                }}
                className={`text-left px-3.5 py-2.5 rounded-lg border text-sm font-medium transition-colors ${
                  scope === 'course'
                    ? 'bg-[#EFF6FF] border-[#1D4ED8] text-[#0B1F3A] font-semibold'
                    : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                Toàn bộ giáo án môn học ({coursePlans.length} bài đã soạn)
              </button>
            </div>
          </div>

          {scope === 'lesson' && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Chọn bài học cần xuất
              </label>
              <select
                value={effectiveSinglePlan?.lessonId || ''}
                onChange={(e) => {
                  setSelectedLessonId(e.target.value);
                  setPreviewIdx(0);
                }}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white text-[#0B1F3A]"
              >
                {coursePlans.map((p) => (
                  <option key={p.id} value={p.lessonId}>
                    {formatLessonDisplayTitle(p.lessonOrder, p.lessonTitle)} ({p.chapterTitle})
                  </option>
                ))}
              </select>
            </div>
          )}

          {scope === 'chapter' && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Chọn chương cần xuất
              </label>
              <select
                value={effectiveChapter?.id || ''}
                onChange={(e) => {
                  setSelectedChapterId(e.target.value);
                  setPreviewIdx(0);
                }}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white text-[#0B1F3A]"
              >
                {activeCurriculum.chapters.map((ch) => {
                  const countInCh = coursePlans.filter((p) => p.chapterId === ch.id).length;
                  return (
                    <option key={ch.id} value={ch.id}>
                      {formatChapterDisplayTitle(ch.order, ch.title)} ({countInCh}/{ch.lessons.length} bài đã soạn)
                    </option>
                  );
                })}
              </select>
            </div>
          )}

          {scope !== 'lesson' && targetPlans.length > 1 && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Cách đóng gói nhiều bài
              </label>
              <div className="space-y-2">
                <label className="flex items-start gap-2.5 p-3 border border-slate-200 rounded-lg cursor-pointer hover:bg-slate-50">
                  <input
                    type="radio"
                    name="bundleMode"
                    checked={bundleMode === 'separate'}
                    onChange={() => setBundleMode('separate')}
                    className="mt-0.5 accent-[#1D4ED8]"
                  />
                  <div className="text-xs">
                    <div className="font-semibold text-[#0B1F3A] flex items-center gap-1.5">
                      <FolderArchive className="w-3.5 h-3.5 text-[#1D4ED8]" />
                      Mỗi bài một file Word riêng (.zip)
                    </div>
                    <p className="text-slate-500 mt-0.5">
                      Tạo {targetPlans.length} file .docx riêng đặt tên theo từng bài và nén thành 1 tệp ZIP.
                    </p>
                  </div>
                </label>

                <label className="flex items-start gap-2.5 p-3 border border-slate-200 rounded-lg cursor-pointer hover:bg-slate-50">
                  <input
                    type="radio"
                    name="bundleMode"
                    checked={bundleMode === 'merged'}
                    onChange={() => setBundleMode('merged')}
                    className="mt-0.5 accent-[#1D4ED8]"
                  />
                  <div className="text-xs">
                    <div className="font-semibold text-[#0B1F3A] flex items-center gap-1.5">
                      <Files className="w-3.5 h-3.5 text-[#1D4ED8]" />
                      Gộp tất cả vào một file Word (.docx)
                    </div>
                    <p className="text-slate-500 mt-0.5">
                      Gộp {targetPlans.length} giáo án vào cùng 1 tệp Word, mỗi bài tự động ngắt sang trang mới.
                    </p>
                  </div>
                </label>
              </div>
            </div>
          )}

          <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs">
            <div className="text-slate-500">Tên tệp dự kiến:</div>
            <div className="font-mono text-[#0B1F3A] font-medium mt-0.5 break-all">
              {expectedFileName}
            </div>
          </div>

          <button
            type="button"
            disabled={isExporting || targetPlans.length === 0}
            onClick={handleExport}
            className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-bold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-lg transition-colors"
          >
            {isExporting ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <FileDown className="w-4 h-4" />
            )}
            {isExporting
              ? 'Đang tạo file Word...'
              : scope !== 'lesson' && targetPlans.length > 1 && bundleMode === 'separate'
                ? `XUẤT ${targetPlans.length} FILE WORD (.ZIP)`
                : 'XUẤT FILE WORD (.DOCX)'}
          </button>
        </div>

        {/* Cover Page Details Card */}
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <button
            type="button"
            onClick={() => setShowCoverForm((v) => !v)}
            className="w-full px-5 py-3.5 flex items-center justify-between gap-2 text-left hover:bg-slate-50 transition-colors"
          >
            <div className="flex items-center gap-2">
              <BookMarked className="w-4 h-4 text-[#1D4ED8]" />
              <span className="text-sm font-bold text-[#0B1F3A]">
                Thông tin trang bìa giáo án
              </span>
            </div>
            {showCoverForm ? (
              <ChevronUp className="w-4 h-4 text-slate-500" />
            ) : (
              <ChevronDown className="w-4 h-4 text-slate-500" />
            )}
          </button>

          {showCoverForm && (
            <div className="px-5 pb-5 pt-2 border-t border-slate-100">
              <CoverPageForm
                coverPage={coverPage}
                fallbackCourseName={activeCurriculum.courseName}
                fallbackLevel={activeCurriculum.level}
                onChange={onUpdateCoverPage}
              />
            </div>
          )}
        </div>

        {/* Quick individual download list when viewing chapter or full course */}
        {targetPlans.length > 1 && (
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <h3 className="text-xs font-bold text-[#0B1F3A] mb-2.5">
              Hoặc tải lẻ từng bài ({targetPlans.length} bài)
            </h3>
            <div className="divide-y divide-slate-100 max-h-64 overflow-y-auto">
              {targetPlans.map((p, idx) => (
                <div
                  key={p.id}
                  className="py-2 flex items-center justify-between gap-2 text-xs"
                >
                  <button
                    type="button"
                    onClick={() => setPreviewIdx(idx)}
                    className={`text-left truncate flex-1 hover:text-[#1D4ED8] ${
                      safePreviewIdx === idx ? 'font-bold text-[#1D4ED8]' : 'text-slate-700'
                    }`}
                  >
                    {formatLessonDisplayTitle(p.lessonOrder, p.lessonTitle)}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDownloadIndividual(p)}
                    className="px-2 py-1 text-[11px] font-semibold text-[#0B1F3A] bg-slate-100 hover:bg-slate-200 rounded shrink-0"
                  >
                    Tải .docx
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Right: A4 Document Print Preview */}
      <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3 bg-[#0B1F3A] text-white flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Eye className="w-4 h-4 text-blue-300" />
            <span className="text-sm font-bold">Xem trước bản in trước khi xuất Word</span>
          </div>

          {targetPlans.length > 1 && (
            <div className="flex items-center gap-2 text-xs">
              <button
                type="button"
                disabled={safePreviewIdx <= 0}
                onClick={() => setPreviewIdx((i) => Math.max(0, i - 1))}
                className="p-1 rounded hover:bg-white/10 disabled:opacity-40"
                aria-label="Bài trước"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="font-mono-tabular">
                Bài {safePreviewIdx + 1} / {targetPlans.length}
              </span>
              <button
                type="button"
                disabled={safePreviewIdx >= targetPlans.length - 1}
                onClick={() =>
                  setPreviewIdx((i) => Math.min(targetPlans.length - 1, i + 1))
                }
                className="p-1 rounded hover:bg-white/10 disabled:opacity-40"
                aria-label="Bài tiếp theo"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>

        <div className="p-4 sm:p-8 bg-slate-100 overflow-x-auto space-y-6">
          {!previewPlan ? (
            <div className="bg-white border border-slate-200 rounded-lg p-10 text-center text-sm text-slate-500">
              Không có bài giáo án nào đã soạn trong phạm vi lựa chọn.
            </div>
          ) : (
            <>
              {/* Cover Page Preview */}
              {coverPage.includeCoverPage && (
                <div
                  className="bg-white border border-slate-300 mx-auto p-8 sm:p-12 text-slate-900 max-w-[820px] min-h-[680px] flex flex-col justify-between"
                  style={{ fontFamily: '"Times New Roman", Times, serif' }}
                >
                  <div className="text-center space-y-1">
                    <div className="text-sm uppercase tracking-wide">
                      ỦY BAN NHÂN DÂN THÀNH PHỐ BẮC NINH
                    </div>
                    <div className="text-sm font-bold uppercase text-[#0B1F3A]">
                      TRƯỜNG CAO ĐẲNG CÔNG NGHỆ VIỆT-HÀN BẮC GIANG
                    </div>
                  </div>

                  <div className="text-center my-12">
                    <div className="text-3xl sm:text-4xl font-bold uppercase text-[#0B1F3A]">
                      GIÁO ÁN
                    </div>
                    <div className="text-xl sm:text-2xl font-bold uppercase text-[#0B1F3A] mt-2">
                      {previewCoverLessonType}
                    </div>
                  </div>

                  <div className="space-y-3 text-sm sm:text-base pl-4 sm:pl-10">
                    <div>
                      <span className="font-bold">MH/MĐ: </span>
                      <span>
                        {coverPage.courseLabel.trim() ||
                          previewPlan.courseName ||
                          '...........................................................................'}
                      </span>
                    </div>
                    <div>
                      <span className="font-bold">CTĐT: </span>
                      <span>
                        {coverPage.trainingProgram.trim() ||
                          '.............................................................................'}
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <div>
                        <span className="font-bold">Trình độ: </span>
                        <span>
                          {coverPage.level.trim() ||
                            activeCurriculum.level ||
                            '............................'}
                        </span>
                      </div>
                      <div>
                        <span className="font-bold">Nghề: </span>
                        <span>
                          {coverPage.occupation.trim() || '...............................'}
                        </span>
                      </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <div>
                        <span className="font-bold">Lớp: </span>
                        <span>
                          {coverPage.className.trim() || '............................'}
                        </span>
                      </div>
                      <div>
                        <span className="font-bold">Khóa: </span>
                        <span>
                          {coverPage.cohort.trim() || '.......................'}
                        </span>
                      </div>
                    </div>
                    <div>
                      <span className="font-bold">Khoa: </span>
                      <span>
                        {coverPage.faculty.trim() || '.....................................'}
                      </span>
                    </div>
                    <div>
                      <span className="font-bold">Họ và tên Nhà giáo: </span>
                      <span>
                        {coverPage.lecturerName.trim() ||
                          '........................................................'}
                      </span>
                    </div>
                    <div>
                      <span className="font-bold">Năm học: </span>
                      <span>
                        {coverPage.academicYear.trim() ||
                          '.........................................................................'}
                      </span>
                    </div>
                  </div>

                  <div className="text-center text-sm italic mt-12">
                    TP. Bắc Ninh, năm {coverPage.year.trim() || '20.....'}
                  </div>
                </div>
              )}

              {/* Lesson Plan Content Page */}
              {(() => {
                const header = resolveLessonHeaderData(
                  previewPlan,
                  activeCurriculum,
                  coverPage,
                  previewTemplate
                );
                return (
                  <div
                    className="bg-white border border-slate-300 mx-auto p-6 sm:p-10 text-slate-900 max-w-[820px]"
                    style={{ fontFamily: '"Times New Roman", Times, serif' }}
                  >
                    <div className="text-center mb-4">
                      <h3 className="text-lg font-bold uppercase text-[#0B1F3A]">
                        {header.docTitle}
                      </h3>
                    </div>

                    {/* Standard Lesson Header Block */}
                    <div className="space-y-1.5 text-sm mb-5 leading-relaxed">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <div>
                          <span className="font-bold">GIÁO ÁN SỐ: </span>
                          <span>{header.lessonNumber || '............................'}</span>
                        </div>
                        <div>
                          <span className="font-bold">Thời gian thực hiện: </span>
                          <span>{header.duration || '...........................................'}</span>
                        </div>
                      </div>
                      <div>
                        <span className="font-bold">Tên chương/bài học trước: </span>
                        <span>
                          {header.previousLesson ||
                            '.........................................................................................'}
                        </span>
                      </div>
                      <div>
                        <span className="font-bold">Thực hiện ngày/từ ngày: </span>
                        <span>
                          {header.executionDate ||
                            '.............................................................................................'}
                        </span>
                      </div>
                      <div>
                        <span className="font-bold">TÊN BÀI: </span>
                        <span className="font-bold text-[#0B1F3A]">{header.lessonName}</span>
                      </div>
                      {header.extraEntries.map(([k, v]) =>
                        v && v.trim() ? (
                          <div key={k}>
                            <span className="font-bold">{k}: </span>
                            <span>{v}</span>
                          </div>
                        ) : null
                      )}
                    </div>

                    {/* Sections strictly matching template */}
                    <div className="space-y-4">
                      {(() => {
                        const implTargetMinutes = getImplementationTargetMinutes(
                          previewPlan.durationMinutes,
                          previewPlan.sections
                        );
                        return [...previewPlan.sections]
                          .sort((a, b) => a.order - b.order)
                          .map((sec) => {
                            const allowBoldSub = !shouldKeepSubheadingsRegular(sec.title);
                            const dashOnly = shouldUseDashBulletsOnly(sec.title);

                            if (isTeachingOrgHeadingSection(sec.title) && sec.type !== 'table') {
                              return (
                                <div key={sec.sectionId}>
                                  <h4 className="text-sm font-bold text-[#0B1F3A]">{sec.title}</h4>
                                </div>
                              );
                            }

                            if (isClassStabilizationSection(sec.title) && sec.type !== 'table') {
                              return (
                                <div key={sec.sectionId} className="space-y-1.5">
                                  <div className="flex flex-wrap items-baseline gap-x-10 gap-y-1">
                                    <h4 className="text-sm font-bold text-[#0B1F3A]">
                                      {cleanClassStabilizationTitle(sec.title)}
                                    </h4>
                                    <span className="text-sm text-slate-900">
                                      <span className="font-bold">Thời gian: </span>
                                      {CLASS_STABILIZATION_MINUTES} phút
                                    </span>
                                  </div>
                                  <div className="space-y-1 text-sm text-slate-900">
                                    <div className="pl-2.5 -indent-2.5">
                                      {CLASS_STABILIZATION_ATTENDANCE_FIELD}
                                    </div>
                                    <div className="pl-2.5 -indent-2.5">
                                      {CLASS_STABILIZATION_PPE_FIELD}
                                    </div>
                                  </div>
                                </div>
                              );
                            }

                            return (
                              <div key={sec.sectionId}>
                                <h4 className="text-sm font-bold text-[#0B1F3A] mb-1.5">
                                  {sec.title}
                                </h4>

                                {isSelfEvaluationSection(sec.title) ? (
                                  <div className="space-y-1.5 text-sm leading-relaxed text-slate-900">
                                    {getSelfEvaluationLines(sec).map((evalLine, eIdx) => (
                                      <div key={eIdx} className="font-normal">
                                        {evalLine}
                                      </div>
                                    ))}
                                  </div>
                                ) : sec.type === 'table' && sec.columns ? (
                                  <div className="overflow-x-auto">
                                    <table className="w-full text-xs border-collapse border border-slate-700">
                                      <thead>
                                        <tr className="bg-[#E2ECF7]">
                                          {sec.columns.map((col, idx) => (
                                            <th
                                              key={idx}
                                              className="px-2 py-1.5 text-center font-bold border border-slate-700 text-[#0B1F3A]"
                                            >
                                              {col}
                                            </th>
                                          ))}
                                        </tr>
                                      </thead>
                                      <tbody>
                                        {normalizeImplementationTableRows(
                                          sec.rows || [],
                                          sec.columns,
                                          sec.title,
                                          implTargetMinutes
                                        ).map((row, rIdx) => (
                                        <tr key={rIdx}>
                                          {sec.columns!.map((colName, cIdx) => {
                                            const colLower = colName.toLowerCase();
                                            const isNarrowCenter =
                                              colLower === 'tt' ||
                                              colLower === 'stt' ||
                                              colLower.includes('thời gian') ||
                                              colLower.includes('phút');
                                            const rawCell = String(row[cIdx] ?? '');
                                            const lines = (
                                              dashOnly
                                                ? normalizeTextBlock(rawCell, true)
                                                : normalizeTableCellText(rawCell, colName, sec.title)
                                            ).split('\n');
                                            const cellAllowBoldSub =
                                              allowBoldSub &&
                                              !isContentColumnInImplementation(colName, sec.title);
                                            return (
                                              <td
                                                key={cIdx}
                                                className={`px-2 py-1.5 border border-slate-700 align-top leading-relaxed ${
                                                  isNarrowCenter
                                                    ? 'text-center whitespace-nowrap'
                                                    : 'text-justify'
                                                }`}
                                              >
                                                <div className="space-y-1">
                                                  {lines.map((line, lIdx) => {
                                                    const parsed = parseFormattedLine(line, {
                                                      boldSubheadings: cellAllowBoldSub,
                                                    });
                                                    if (!parsed.text) return null;
                                                    return (
                                                      <div
                                                        key={lIdx}
                                                        className={
                                                          parsed.isBold
                                                            ? 'font-bold text-[#0B1F3A] pt-1 first:pt-0'
                                                            : !isNarrowCenter && parsed.kind === 'bullet'
                                                              ? 'pl-2.5 -indent-2 text-slate-900'
                                                              : 'text-slate-900'
                                                        }
                                                      >
                                                        {parsed.text}
                                                      </div>
                                                    );
                                                  })}
                                                </div>
                                              </td>
                                            );
                                          })}
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </div>
                              ) : sec.type === 'list' ? (
                                <div className="space-y-1 text-sm leading-relaxed text-justify">
                                  {normalizeSectionListItems(sec.listItems || [], sec.title).map(
                                    (cleanItem, idx) => {
                                      const isSub = !dashOnly && isNumberedSubHeading(cleanItem);
                                      const isBold = isSub && allowBoldSub;
                                      return (
                                        <div
                                          key={idx}
                                          className={
                                            isBold
                                              ? 'font-bold text-[#0B1F3A] pt-1.5 first:pt-0'
                                              : isSub
                                                ? 'font-normal text-slate-900 pt-1.5 first:pt-0'
                                                : 'pl-2.5 -indent-2.5 text-slate-900'
                                          }
                                        >
                                          {isSub ? cleanItem : `- ${cleanItem}`}
                                        </div>
                                      );
                                    }
                                  )}
                                </div>
                              ) : (
                                <div className="text-sm leading-relaxed space-y-1 text-justify">
                                  {normalizeSectionText(sec.contentText || '', sec.title)
                                    .split('\n')
                                    .map((line, lIdx) => {
                                      const parsed = parseFormattedLine(line, {
                                        boldSubheadings: allowBoldSub,
                                      });
                                      if (!parsed.text) return <div key={lIdx} className="h-2" />;
                                      return (
                                        <div
                                          key={lIdx}
                                          className={
                                            parsed.isBold
                                              ? 'font-bold text-[#0B1F3A] pt-1.5 first:pt-0'
                                              : parsed.kind === 'subheading'
                                                ? 'font-normal text-slate-900 pt-1.5 first:pt-0'
                                                : parsed.kind === 'bullet'
                                                  ? 'pl-2.5 -indent-2.5 text-slate-900'
                                                  : 'text-slate-900'
                                          }
                                        >
                                          {parsed.text}
                                        </div>
                                      );
                                    })}
                                </div>
                              )}
                              </div>
                            );
                          });
                      })()}
                    </div>
                    {/* Signature Block */}
                    <div className="mt-8 pt-2 grid grid-cols-2 gap-4 text-center text-sm text-slate-900">
                      <div className="col-start-2 italic text-xs sm:text-sm">
                        Ngày ..... tháng ..... năm 20.....
                      </div>
                      <div className="space-y-1">
                        <div className="font-bold uppercase text-xs sm:text-sm text-[#0B1F3A]">
                          TRƯỞNG KHOA/TỔ TRƯỞNG BM
                        </div>
                        <div className="italic text-xs">(Ký, ghi rõ họ tên)</div>
                        <div className="h-12" />
                      </div>
                      <div className="space-y-1">
                        <div className="font-bold uppercase text-xs sm:text-sm text-[#0B1F3A]">
                          GIẢNG VIÊN
                        </div>
                        <div className="italic text-xs">(Ký, ghi rõ họ tên)</div>
                        <div className="h-12" />
                      </div>
                    </div>
                  </div>
                );
              })()}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
