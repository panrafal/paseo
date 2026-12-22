import { useCallback, useEffect, useMemo, useRef } from "react";
import { useSharedValue } from "react-native-reanimated";
import type { FileDropContextValue } from "./context";
import type { FileDropSink } from "./types";

interface FileDropRegistration {
  getSink: () => FileDropSink | null;
  isActive: () => boolean;
}

/**
 * Shared drop-zone state controller across platforms: owns sink registration, UI-thread
 * drag/suppression flags, resetting active drag state when disabled, and the single
 * eligibility check that decides whether a zone can accept or deliver a drop.
 */
export function useFileDropZoneController({ disabled }: { disabled: boolean }) {
  const isDragging = useSharedValue(false);
  const suppressed = useSharedValue(false);
  const hasSink = useSharedValue(false);
  const registrations = useRef<FileDropRegistration[]>([]);
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;

  useEffect(() => {
    if (disabled) {
      isDragging.value = false;
    }
  }, [disabled, isDragging]);

  const registerSink = useCallback(
    (getSink: () => FileDropSink | null, isActive: () => boolean) => {
      const registration: FileDropRegistration = { getSink, isActive };
      registrations.current = [...registrations.current, registration];
      hasSink.value = true;
      return () => {
        registrations.current = registrations.current.filter((entry) => entry !== registration);
        hasSink.value = registrations.current.length > 0;
      };
    },
    [hasSink],
  );

  const getEligibleSink = useCallback((): FileDropSink | null => {
    if (disabledRef.current || suppressed.value || !hasSink.value) {
      return null;
    }
    // The focused consumer takes priority over background composers.
    const entries = registrations.current;
    for (let index = entries.length - 1; index >= 0; index -= 1) {
      const entry = entries[index];
      if (entry?.isActive()) {
        return entry.getSink();
      }
    }
    return entries[entries.length - 1]?.getSink() ?? null;
  }, [hasSink, suppressed]);

  const ctx = useMemo<FileDropContextValue>(
    () => ({ isDragging, suppressed, hasSink, registerSink }),
    [isDragging, suppressed, hasSink, registerSink],
  );

  return {
    isDragging,
    getEligibleSink,
    ctx,
  };
}
