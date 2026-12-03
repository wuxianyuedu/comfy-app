"use client";

import { useCallback, useRef } from "react";

import { createReentrancyLock, type ReentrancyLock } from "~/components/ui/use-reentrancy-lock";
import { createThrottleGate, type ThrottleGate } from "~/components/ui/use-throttled-progress";

/** 每格一把同步重入闸 + 进度节流闸；不同格互不拦。 */
export function useModelTestGates(): {
  gateFor: (key: string) => ThrottleGate;
  lockFor: (key: string) => ReentrancyLock;
} {
  const locksRef = useRef<Map<string, ReentrancyLock>>(new Map());
  const progressGatesRef = useRef<Map<string, ThrottleGate>>(new Map());
  const lockFor = useCallback((key: string): ReentrancyLock => {
    const existing = locksRef.current.get(key);
    if (existing !== undefined) {
      return existing;
    }
    const created = createReentrancyLock();
    locksRef.current.set(key, created);
    return created;
  }, []);
  const gateFor = useCallback((key: string): ThrottleGate => {
    const existing = progressGatesRef.current.get(key);
    if (existing !== undefined) {
      return existing;
    }
    const created = createThrottleGate();
    progressGatesRef.current.set(key, created);
    return created;
  }, []);
  return { gateFor, lockFor };
}
