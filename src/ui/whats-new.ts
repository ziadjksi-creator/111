import type { SettingsRepo } from '../db/settings-repo';
import { notesSince } from '../release-notes';

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);

export function showReleaseNotes(entries: { version: string; notes: string[] }[]): void {
  if (entries.length === 0) return;
  const dlg = document.createElement('dialog');
  dlg.innerHTML = `<h3>🆕 الجديد في الإصدار</h3><div class="wn">${entries
    .map((e) => `<h4>v${esc(e.version)}</h4><ul>${e.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>`)
    .join('')}</div><div class="row"><button data-v="1">تمام</button></div>`;
  dlg.addEventListener('click', (e) => {
    if ((e.target as HTMLElement).dataset?.v === undefined) return;
    dlg.close();
    dlg.remove();
  });
  dlg.addEventListener('cancel', () => dlg.remove());
  document.body.appendChild(dlg);
  dlg.showModal();
}

/** Shows the notes once after an update, then remembers this version. First install shows nothing. */
export async function maybeShowWhatsNew(settings: SettingsRepo, current: string, hasBooks: boolean): Promise<void> {
  const seen = await settings.get('app.lastSeenVersion', '');
  await settings.set('app.lastSeenVersion', current);
  if (seen === current) return;
  if (seen === '' && !hasBooks) return; // fresh install: nothing "new" to announce
  const entries = notesSince(seen === '' ? null : seen, current);
  showReleaseNotes(seen === '' ? entries.slice(0, 1) : entries);
}
