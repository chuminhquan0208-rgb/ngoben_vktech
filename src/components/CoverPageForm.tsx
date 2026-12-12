import React from 'react';
import type { CoverPageInfo } from '../types';

interface CoverPageFormProps {
  coverPage: CoverPageInfo;
  fallbackCourseName?: string;
  fallbackLevel?: string;
  onChange: (patch: Partial<CoverPageInfo>) => void;
}

export const CoverPageForm: React.FC<CoverPageFormProps> = ({
  coverPage,
  fallbackCourseName = '',
  fallbackLevel = '',
  onChange,
}) => {
  return (
    <div className="space-y-3">
      <label className="flex items-center gap-2 text-xs font-semibold text-[#0B1F3A] cursor-pointer">
        <input
          type="checkbox"
          checked={coverPage.includeCoverPage}
          onChange={(e) => onChange({ includeCoverPage: e.target.checked })}
          className="accent-[#1D4ED8] w-4 h-4"
        />
        Xuất kèm trang bìa chuẩn CĐCN Việt-Hàn Bắc Giang
      </label>

      {coverPage.includeCoverPage && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              Loại giáo án
            </label>
            <select
              value={coverPage.lessonType}
              onChange={(e) => onChange({ lessonType: e.target.value })}
              className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white focus:outline-none focus:border-[#1D4ED8]"
            >
              <option value="">Tự động theo mẫu & loại bài</option>
              <option value="LÝ THUYẾT">LÝ THUYẾT</option>
              <option value="THỰC HÀNH">THỰC HÀNH</option>
              <option value="TÍCH HỢP">TÍCH HỢP</option>
              {coverPage.lessonType &&
                !['LÝ THUYẾT', 'THỰC HÀNH', 'TÍCH HỢP'].includes(coverPage.lessonType) && (
                  <option value={coverPage.lessonType}>{coverPage.lessonType}</option>
                )}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              MH/MĐ
            </label>
            <input
              type="text"
              placeholder={fallbackCourseName || 'Tên môn học / mô đun'}
              value={coverPage.courseLabel}
              onChange={(e) => onChange({ courseLabel: e.target.value })}
              className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white focus:outline-none focus:border-[#1D4ED8]"
            />
          </div>

          <div className="sm:col-span-2">
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              CTĐT (Chương trình đào tạo)
            </label>
            <input
              type="text"
              placeholder="VD: Chương trình đào tạo trình độ Cao đẳng..."
              value={coverPage.trainingProgram}
              onChange={(e) => onChange({ trainingProgram: e.target.value })}
              className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white focus:outline-none focus:border-[#1D4ED8]"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              Trình độ
            </label>
            <input
              type="text"
              placeholder={fallbackLevel || 'Cao đẳng'}
              value={coverPage.level}
              onChange={(e) => onChange({ level: e.target.value })}
              className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white focus:outline-none focus:border-[#1D4ED8]"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              Nghề
            </label>
            <input
              type="text"
              placeholder="VD: Công nghệ thông tin"
              value={coverPage.occupation}
              onChange={(e) => onChange({ occupation: e.target.value })}
              className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white focus:outline-none focus:border-[#1D4ED8]"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              Lớp
            </label>
            <input
              type="text"
              placeholder="VD: CĐ CNTT K15"
              value={coverPage.className}
              onChange={(e) => onChange({ className: e.target.value })}
              className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white focus:outline-none focus:border-[#1D4ED8]"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              Khóa
            </label>
            <input
              type="text"
              placeholder="VD: K15 (2024 - 2027)"
              value={coverPage.cohort}
              onChange={(e) => onChange({ cohort: e.target.value })}
              className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white focus:outline-none focus:border-[#1D4ED8]"
            />
          </div>

          <div className="sm:col-span-2">
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              Khoa
            </label>
            <input
              type="text"
              placeholder="VD: Công nghệ thông tin"
              value={coverPage.faculty}
              onChange={(e) => onChange({ faculty: e.target.value })}
              className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white focus:outline-none focus:border-[#1D4ED8]"
            />
          </div>

          <div className="sm:col-span-2">
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              Họ và tên Nhà giáo
            </label>
            <input
              type="text"
              placeholder="VD: Ngô Bến"
              value={coverPage.lecturerName}
              onChange={(e) => onChange({ lecturerName: e.target.value })}
              className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white focus:outline-none focus:border-[#1D4ED8]"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              Năm học
            </label>
            <input
              type="text"
              placeholder="VD: 2026 - 2027"
              value={coverPage.academicYear}
              onChange={(e) => onChange({ academicYear: e.target.value })}
              className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white focus:outline-none focus:border-[#1D4ED8]"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              TP. Bắc Ninh, năm
            </label>
            <input
              type="text"
              placeholder="2026"
              value={coverPage.year}
              onChange={(e) => onChange({ year: e.target.value })}
              className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white focus:outline-none focus:border-[#1D4ED8]"
            />
          </div>
        </div>
      )}
    </div>
  );
};
