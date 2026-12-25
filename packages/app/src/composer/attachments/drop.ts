import { isRasterImageFile, isRasterImagePath } from "@/attachments/file-types";
import { readDesktopFileBytes } from "@/attachments/read-desktop-file-bytes";
import {
  selectedFileFromDesktopPath,
  selectedFileFromWebFile,
  type SelectedFile,
} from "@/attachments/selected-file";
import type { DroppedItem } from "@/components/file-drop/types";

interface DroppedAttachmentsRuntime {
  readDesktopFileBytes(path: string, maxBytes: number | null): Promise<Uint8Array>;
}

const defaultRuntime: DroppedAttachmentsRuntime = {
  readDesktopFileBytes,
};

/**
 * Separates browser file URI drops that point at a raster image. `droppedItemsToSelectedFiles` skips those —
 * an image belongs in the composer as an image attachment, not as an uploaded file — so a caller
 * that does not persist them first drops the image on the floor. Desktop path drops are persisted
 * by the native drop delivery path.
 */
export function splitDroppedImagePaths(items: readonly DroppedItem[]): {
  imagePaths: string[];
  otherItems: DroppedItem[];
} {
  const imagePaths: string[] = [];
  const otherItems: DroppedItem[] = [];
  for (const item of items) {
    if (item.kind === "file-uri" && isRasterImagePath(item.path)) {
      imagePaths.push(item.path);
      continue;
    }
    otherItems.push(item);
  }
  return { imagePaths, otherItems };
}

export function droppedItemsToSelectedFiles(
  items: DroppedItem[],
  runtime: DroppedAttachmentsRuntime = defaultRuntime,
): SelectedFile[] {
  const files: SelectedFile[] = [];

  for (const item of items) {
    if (item.kind === "web-file") {
      if (isRasterImageFile(item.file)) {
        continue;
      }
      files.push(selectedFileFromWebFile(item.file));
      continue;
    }

    if ((item.kind === "desktop-path" && item.isDirectory) || isRasterImagePath(item.path)) {
      continue;
    }
    files.push(selectedFileFromDesktopPath(item.path, runtime.readDesktopFileBytes));
  }

  return files;
}
