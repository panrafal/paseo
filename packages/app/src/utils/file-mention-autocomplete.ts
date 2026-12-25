import { formatFileMention } from "@/rich-text";

/**
 * Appends an editor selection to a mention path as `:line:column-line:column`. Matches the
 * suffix the assistant file-link parser reads back (`assistant-file-links/parse.ts`), so a
 * mention Paseo writes stays a link Paseo can open. A selection inside one line keeps both
 * columns; a caret with no selection never gets here.
 */
export function formatFileMentionTarget(
  path: string,
  selection?: { startLine: number; startColumn: number; endLine: number; endColumn: number },
): string {
  if (!selection) {
    return path;
  }
  const start = `${selection.startLine}:${selection.startColumn}`;
  const end = `${selection.endLine}:${selection.endColumn}`;
  return `${path}:${start}-${end}`;
}

export function appendFileMentionPaths(input: {
  text: string;
  relativePaths: readonly string[];
}): string {
  const mentions = input.relativePaths
    .filter((path) => path.trim().length > 0)
    .map(formatFileMention)
    .join(" ");
  if (!mentions) {
    return input.text;
  }
  const separator = input.text.length === 0 || /\s$/.test(input.text) ? "" : " ";
  return `${input.text}${separator}${mentions}`;
}
