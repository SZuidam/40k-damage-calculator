import { describe, expect, it } from 'vitest';
import { formatChangelogDate, parseChangelog } from './changelog';

describe('parseChangelog', () => {
  it('reads one entry per release heading, in file order', () => {
    const source = '# Changelog\n\n## 1.1.0 · 2026-12-01\n- Newer\n\n## 1.0.0 · 2026-11-29\n- Older\n';
    expect(parseChangelog(source)).toEqual([
      { version: '1.1.0', date: '2026-12-01', body: '- Newer' },
      { version: '1.0.0', date: '2026-11-29', body: '- Older' },
    ]);
  });

  it('accepts ·, | and - as the separator', () => {
    const source = '## 1.2.0 · 2026-12-03\n## 1.1.0 | 2026-12-02\n## 1.0.0 - 2026-12-01\n';
    expect(parseChangelog(source).map((e) => [e.version, e.date])).toEqual([
      ['1.2.0', '2026-12-03'],
      ['1.1.0', '2026-12-02'],
      ['1.0.0', '2026-12-01'],
    ]);
  });

  it('ignores the title, text before the first release and HTML comments', () => {
    const source = '# Changelog\n\nIntro text.\n\n<!-- One "## <version> · <date>" heading\n## 9.9.9 · 2026-01-01 -->\n\n## 1.0.0 · 2026-11-29\nBody <!-- hidden --> text\n';
    expect(parseChangelog(source)).toEqual([{ version: '1.0.0', date: '2026-11-29', body: 'Body  text' }]);
  });

  it('keeps multi-line bodies with paragraphs and lists, trimmed', () => {
    const source = '## 1.0.0 · 2026-11-29\n\nFirst **paragraph**.\n\n- One\n- Two\n\n\n';
    expect(parseChangelog(source)[0].body).toBe('First **paragraph**.\n\n- One\n- Two');
  });

  it('keeps a heading without a valid date, with an empty date', () => {
    const source = '## 1.2.0\n- No date\n## 1.1.0 · 2026-13-40\n- Bad date\n## 1.0.0 · soon\n- Not a date\n';
    expect(parseChangelog(source)).toEqual([
      { version: '1.2.0', date: '', body: '- No date' },
      { version: '1.1.0 · 2026-13-40', date: '', body: '- Bad date' },
      { version: '1.0.0 · soon', date: '', body: '- Not a date' },
    ]);
  });

  it('does not treat ### subheadings as releases', () => {
    expect(parseChangelog('## 1.0.0 · 2026-11-29\n### Added\n- One\n')).toEqual([{ version: '1.0.0', date: '2026-11-29', body: '### Added\n- One' }]);
  });

  it('returns [] for an empty file or one with only a title and comment', () => {
    expect(parseChangelog('')).toEqual([]);
    expect(parseChangelog('# Changelog\n\n<!-- format -->\n')).toEqual([]);
  });

  it('handles CRLF line endings', () => {
    expect(parseChangelog('# Changelog\r\n\r\n## 1.0.0 · 2026-11-29\r\n- One\r\n- Two\r\n')).toEqual([{ version: '1.0.0', date: '2026-11-29', body: '- One\n- Two' }]);
  });
});

describe('formatChangelogDate', () => {
  it('writes a YYYY-MM-DD date out in full', () => {
    expect(formatChangelogDate('2026-12-07')).toBe('7 December 2026');
    expect(formatChangelogDate('2026-01-01')).toBe('1 January 2026');
    expect(formatChangelogDate('2026-12-31')).toBe('31 December 2026');
  });

  it('passes anything else through unchanged', () => {
    expect(formatChangelogDate('')).toBe('');
    expect(formatChangelogDate('soon')).toBe('soon');
    expect(formatChangelogDate('2026-02-30')).toBe('2026-02-30');
  });
});
