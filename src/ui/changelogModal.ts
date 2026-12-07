import changelogSource from '../../CHANGELOG.md?raw';
import { formatChangelogDate, parseChangelog } from '../state/changelog';
import { h } from './dom';
import { renderMarkup } from './markup';
import { openModal } from './modal';

/** The "Changelog" pop-up: every release in CHANGELOG.md, newest first. Resolves once closed. */
export function openChangelog(): Promise<void> {
  const entries = parseChangelog(changelogSource);
  let dialogRef: HTMLDialogElement | undefined;
  return openModal<void>({
    title: 'Changelog',
    cancelValue: undefined,
    className: 'modal--wide modal--changelog',
    // No form controls: focus the ✕ so the list starts at the top.
    initialFocus: () => dialogRef?.querySelector<HTMLElement>('.modal-head .icon-button'),
    content: (_close, dialog) => {
      dialogRef = dialog;
      if (entries.length === 0) return h('div', { class: 'modal-body changelog' }, h('p', { class: 'modal-hint' }, 'No changes recorded yet.'));
      return h(
        'div',
        { class: 'modal-body changelog' },
        ...entries.map((entry) =>
          h(
            'article',
            { class: 'changelog-entry' },
            h(
              'header',
              { class: 'changelog-entry-head' },
              h('h3', {}, `Version ${entry.version}`),
              entry.date ? h('time', { datetime: entry.date }, formatChangelogDate(entry.date)) : null,
            ),
            h('div', { class: 'markup' }, ...renderMarkup(entry.body)),
          ),
        ),
      );
    },
  });
}
