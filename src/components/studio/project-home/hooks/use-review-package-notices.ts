"use client";

import { useCallback, useState } from "react";

import type {
  ProjectExportNotice,
  ProjectImportNotice,
  ReviewExportNotice,
  ReviewImportNotice,
} from "./review-package-types";

export function useReviewPackageNotices() {
  const [reviewExport, setReviewExport] = useState<ReviewExportNotice | null>(null);
  const [reviewImport, setReviewImport] = useState<ReviewImportNotice | null>(null);
  const [projectExport, setProjectExport] = useState<ProjectExportNotice | null>(null);
  const [projectImport, setProjectImport] = useState<ProjectImportNotice | null>(null);

  const clearReviewExport = useCallback(() => {
    setReviewExport(null);
  }, []);
  const clearReviewImport = useCallback(() => {
    setReviewImport(null);
  }, []);
  const clearProjectExport = useCallback(() => {
    setProjectExport(null);
  }, []);
  const clearProjectImport = useCallback(() => {
    setProjectImport(null);
  }, []);

  return {
    clearProjectExport,
    clearProjectImport,
    clearReviewExport,
    clearReviewImport,
    projectExport,
    projectImport,
    reviewExport,
    reviewImport,
    setProjectExport,
    setProjectImport,
    setReviewExport,
    setReviewImport,
  };
}
