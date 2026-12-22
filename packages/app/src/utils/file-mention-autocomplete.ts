import { canStartFileMention, formatFileMention } from "@/composer/prompt-tokens";

export interface FileMentionRange {
  start: number;
  end: number;
  query: string;
}

interface FindActiveFileMentionInput {
  text: string;
  cursorIndex: number;
}

interface ApplyFileMentionReplacementInput {
  text: string;
  mention: FileMentionRange;
  relativePath: string;
}

const INVALID_MENTION_QUERY_CHARS = /[\s\n\r\t"'<>]/;

export function findActiveFileMention(input: FindActiveFileMentionInput): FileMentionRange | null {
  const clampedCursor = Math.max(0, Math.min(input.cursorIndex, input.text.length));
  const beforeCursor = input.text.slice(0, clampedCursor);

  for (
    let atIndex = beforeCursor.lastIndexOf("@");
    atIndex >= 0;
    atIndex = atIndex === 0 ? -1 : beforeCursor.lastIndexOf("@", atIndex - 1)
  ) {
    // The same rule as the file token the picked file becomes, which skips an email address.
    if (!canStartFileMention(beforeCursor, atIndex)) {
      continue;
    }

    const query = beforeCursor.slice(atIndex + 1);
    if (INVALID_MENTION_QUERY_CHARS.test(query)) {
      continue;
    }
    return {
      start: atIndex,
      end: clampedCursor,
      query,
    };
  }

  return null;
}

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

export function formatQuotedFileMentionPath(relativePath: string): string {
  const safePath = relativePath.replace(/"/g, '\\"');
  return `"${safePath}"`;
}

export function applyFileMentionReplacement(input: ApplyFileMentionReplacementInput): string {
  const before = input.text.slice(0, input.mention.start);
  const after = input.text.slice(input.mention.end);
  return `${before}${formatQuotedFileMentionPath(input.relativePath)}${after}`;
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
