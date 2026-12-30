export type ReviewExportNotice = {
  fileName: string;
  missingAssets: Array<string>;
  size: number;
  summary: { characters: number; frames: number; shots: number };
};

export type ReviewImportNotice = {
  applied: {
    characterVerdicts: number;
    script: boolean;
    shotRatings: number;
    shotVerdicts: number;
  };
  errors: Array<{ id: string; message: string; section: string }>;
  notes: Array<string>;
  stale: boolean;
  warning: string | null;
};

export type ProjectExportNotice = {
  assets: number;
  fileName: string;
  missingAssets: Array<string>;
  size: number;
};

export type ProjectImportNotice = {
  assetsWritten: number;
  missingAssets: Array<string>;
  name: string;
  projectId: string;
  warnings: Array<string>;
};

export type ReviewPackageBusyAction =
  | "exportProject"
  | "exportReview"
  | "importProject"
  | "importReview";
