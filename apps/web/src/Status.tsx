import { VersionStatus, type VersionInfo } from '@lomi/shared';
import { useEffect, useState } from 'react';
import { elapsed } from './view-model';

const TICK_MS = 1000;

function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/** Ticks locally; no requests. */
function Extracting({ since }: { since: string }) {
  return <span className={`status ${VersionStatus.Extracting}`}>Extracting for {elapsed(since, useNow())}</span>;
}

const WORDS: Record<VersionStatus, string> = {
  [VersionStatus.Queued]: 'Waiting to start',
  [VersionStatus.Extracting]: 'Extracting',
  [VersionStatus.Extracted]: 'Extracted',
  [VersionStatus.Failed]: 'Failed',
  [VersionStatus.Superseded]: 'Superseded',
};

export function Status({ version }: { version: VersionInfo }) {
  if (version.status === VersionStatus.Extracting && version.claimedAt) {
    return <Extracting since={version.claimedAt} />;
  }
  return <span className={`status ${version.status}`}>{WORDS[version.status]}</span>;
}
