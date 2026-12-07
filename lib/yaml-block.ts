/**
 * Last line (1-based, inclusive) of the YAML block that starts at `line`: the
 * following lines stay in the block while they are blank or indented deeper
 * than the block's first line. A blank tail is trimmed. Unknown lines map to themselves.
 */
export function blockEnd(content: string, line: number): number {
  const lines = content.split("\n");
  if (line < 1 || line > lines.length) return Math.max(1, line);
  const indentOf = (text: string) => text.match(/^[ \t]*/)?.[0].length ?? 0;
  const first = lines[line - 1];
  const dash = first.match(/^([ \t]*)-\s/);
  const depth = dash ? dash[1].length + 1 : indentOf(first);
  let end = line;
  for (let index = line; index < lines.length; index += 1) {
    const text = lines[index];
    if (text.trim() === "") continue;
    if (indentOf(text) <= depth) break;
    end = index + 1;
  }
  return end;
}
