import type { ReactNode } from "react";
import type { StyleProp, ViewStyle } from "react-native";
import type { ImageAttachment } from "@/composer/types";
import type { WorkspaceFileDragPayload } from "@/attachments/workspace-file-drag";

export interface FileDropZoneProps {
  children: ReactNode;
  /** When true, no drops are accepted and the backdrop stays hidden. */
  disabled?: boolean;
  /** Styles the drop area (defaults to filling its parent). The backdrop fills this area. */
  style?: StyleProp<ViewStyle>;
}

export interface DroppedFileItem {
  kind: "web-file";
  file: File;
}
export interface DroppedPathItem {
  kind: "desktop-path";
  path: string;
  isDirectory?: boolean;
}
export interface DroppedFileUriItem {
  kind: "file-uri";
  path: string;
}
export type DroppedItem = DroppedFileItem | DroppedPathItem | DroppedFileUriItem;

/**
 * What the user asked for by holding a modifier while dropping. `reference` (no modifier) writes
 * a file mention into the prompt and is the default, because a path the agent can read beats a
 * copy of the bytes. `attach` uploads a copy instead. Only path-bearing drops can honour
 * `reference` — a file dragged from the OS arrives as bytes with no path, so it is always attached.
 */
export type FileDropIntent = "reference" | "attach";

/**
 * What a consumer (e.g. a composer) registers to receive files dropped onto the
 * surrounding FileDropZone. Every file arrives raw via `onGenericFiles`; a sink that
 * also provides `onFiles` gets its raster images persisted as attachments.
 */
export interface FileDropSink {
  onFiles?: (images: ImageAttachment[]) => void;
  onGenericFiles?: (items: DroppedItem[], intent: FileDropIntent) => void;
  onWorkspaceFile?: (payload: WorkspaceFileDragPayload) => void;
}
