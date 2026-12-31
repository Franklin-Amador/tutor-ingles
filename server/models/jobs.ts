/** One download at a time, with progress and cancel. Partial files are kept so it can resume. */
import type { DownloadJob } from '../../shared/tutor.js';
import type { CatalogEntry } from './catalog.js';
import { installEntry } from './install.js';

export interface Downloads {
  current(): DownloadJob | null;
  /** false when another download is running. */
  start(entry: CatalogEntry): boolean;
  cancel(id: string): boolean;
  close(): void;
}

export function createDownloads(base: string, install = installEntry): Downloads {
  let job: DownloadJob | null = null;
  let controller: AbortController | null = null;
  return {
    current: () => job,
    start(entry) {
      if (controller) return false;
      const mine = (controller = new AbortController());
      job = { id: entry.id, state: 'descargando', bytes: 0, total: entry.files.reduce((n, f) => n + f.bytes, 0), error: null };
      install(base, entry, (p) => job && Object.assign(job, { bytes: p.bytes, state: p.step }), mine.signal)
        .then(() => job && (job.state = 'listo'))
        .catch((error: unknown) => {
          if (!job) return;
          job.state = mine.signal.aborted ? 'cancelado' : 'error';
          job.error = mine.signal.aborted ? null : error instanceof Error ? error.message : String(error);
        })
        .finally(() => (controller = null));
      return true;
    },
    cancel(id) {
      if (!controller || job?.id !== id) return false;
      controller.abort();
      return true;
    },
    close: () => controller?.abort(),
  };
}
