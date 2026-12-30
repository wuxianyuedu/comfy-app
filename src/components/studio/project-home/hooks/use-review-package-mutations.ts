"use client";

import { useMutation } from "@tanstack/react-query";

import { useTRPC } from "~/trpc/react";

export function useReviewPackageMutations() {
  const trpc = useTRPC();
  const exportReviewMutation = useMutation(
    trpc.reviewPackage.exportReviewPackage.mutationOptions(),
  );
  const importReviewMutation = useMutation(
    trpc.reviewPackage.importReviewPackage.mutationOptions(),
  );
  const exportProjectMutation = useMutation(
    trpc.reviewPackage.exportProjectPackage.mutationOptions(),
  );
  const importProjectMutation = useMutation(
    trpc.reviewPackage.importProjectPackage.mutationOptions(),
  );
  return {
    exportProjectMutation,
    exportReviewMutation,
    importProjectMutation,
    importReviewMutation,
  };
}
