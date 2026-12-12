import type { MainTab, CoverPageInfo, TeachingTimeMode } from '../types';

const LEGACY_DB_NAME = 'vktech_lessonpro_db';
const LEGACY_PREFS_KEY = 'vktech_lessonpro_prefs_v1';

export interface WorkspacePrefs {
  activeTab: MainTab;
  activeCurriculumId: string | null;
  activeTemplateId: string | null;
  teachingMode: TeachingTimeMode;
  lecturerName: string;
  className: string;
  coverPage: CoverPageInfo;
}

export function createDefaultCoverPage(): CoverPageInfo {
  return {
    lessonType: '',
    courseLabel: '',
    trainingProgram: '',
    level: '',
    occupation: '',
    className: '',
    cohort: '',
    faculty: '',
    lecturerName: '',
    academicYear: '',
    year: String(new Date().getFullYear()),
    includeCoverPage: true,
  };
}

export function createDefaultPrefs(): WorkspacePrefs {
  return {
    activeTab: 'upload',
    activeCurriculumId: null,
    activeTemplateId: null,
    teachingMode: 'auto',
    lecturerName: '',
    className: '',
    coverPage: createDefaultCoverPage(),
  };
}

// Clear any leftover localStorage or IndexedDB traces from older versions so every launch starts fresh.
export function clearLegacyBrowserStorage(): void {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage?.removeItem(LEGACY_PREFS_KEY);
      window.sessionStorage?.removeItem(LEGACY_PREFS_KEY);
      if (typeof window.indexedDB !== 'undefined') {
        window.indexedDB.deleteDatabase(LEGACY_DB_NAME);
      }
    }
  } catch {
    // ignore storage access errors in restricted contexts
  }
}
