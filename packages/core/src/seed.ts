import type { Manifest } from '@lomi/shared';

/** The brief seeds version 1 only; later versions exist so re-extraction can be exercised. */
export function firstVersions(manifest: Manifest) {
  return manifest.map(({ id, type, title, versions }) => {
    const first = versions.find((candidate) => candidate.version === 1);
    if (!first) throw new Error(`${id} has no version 1`);
    return { id, type, title, file: first.file };
  });
}
