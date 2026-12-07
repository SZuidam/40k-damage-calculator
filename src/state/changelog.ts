/**
 * The release notes in CHANGELOG.md (repo root), shown under ☰ → Changelog. Each release is a
 * `## <version> · <YYYY-MM-DD>` heading (the separator may also be `|` or `-`), newest first,
 * with light markup (ui/markup.ts) under it. HTML comments and the `# ` title are ignored.
 */

export interface ChangelogEntry {
  version: string;
  /** `YYYY-MM-DD`, or '' when the heading has no valid date. */
  date: string;
  /** The markup under the heading, trimmed. */
  body: string;
}

const HEADING = /^##(?!#)\s*(.*)$/;
const VERSION_AND_DATE = /^(.+?)\s+[·|-]\s+(\d{4}-\d{2}-\d{2})$/;

/** The releases in `source`, in file order. A heading without a valid date keeps `date: ''`. */
export function parseChangelog(source: string): ChangelogEntry[] {
  const text = source.replace(/\r\n?/g, '\n').replace(/<!--[\s\S]*?-->/g, '');
  const entries: ChangelogEntry[] = [];
  let current: { version: string; date: string; lines: string[] } | null = null;
  const flush = () => {
    if (current) entries.push({ version: current.version, date: current.date, body: current.lines.join('\n').trim() });
  };

  for (const line of text.split('\n')) {
    const heading = HEADING.exec(line);
    if (heading) {
      flush();
      const title = heading[1].trim();
      const match = VERSION_AND_DATE.exec(title);
      current = match && isValidDate(match[2]) ? { version: match[1].trim(), date: match[2], lines: [] } : { version: title, date: '', lines: [] };
    } else if (current) {
      current.lines.push(line);
    }
  }
  flush();
  return entries;
}

function isValidDate(iso: string): boolean {
  const [year, month, day] = iso.split('-').map(Number);
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
}

/** `2026-12-07` → "7 December 2026"; anything that isn't a valid `YYYY-MM-DD` is returned as it is. */
export function formatChangelogDate(iso: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso) || !isValidDate(iso)) return iso;
  const [year, month, day] = iso.split('-').map(Number);
  return new Date(year, month - 1, day).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
}
