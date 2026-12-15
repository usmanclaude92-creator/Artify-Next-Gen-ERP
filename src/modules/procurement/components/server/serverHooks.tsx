// Hooks of the procure-to-pay screens that run against the AFE API (plan T-17b). Kept apart from serverShared.tsx so the
// Finance payables panel can use the shared pieces without loading the Procurement store.

import React, { useState } from 'react';
import { notify } from '@/src/components/common/Feedback';
import { useProcurement, type ProcurementServerState } from '../../services/procurementStore';
import type { P2PApi } from '../../services/procurementRepository';
import { actionButton } from './serverShared';

/** The server state; these screens are only rendered when the module runs against the API. */
export const useServer = (): ProcurementServerState => {
  const { server } = useProcurement();
  if (!server) throw new Error('The procure-to-pay server screens need the API (VITE_DATA_SOURCE=http)');
  return server;
};

/** Runs a server action with a busy flag, then reports success or the server's reasons. */
export const useServerAction = () => {
  const { run } = useServer();
  const [busy, setBusy] = useState(false);
  const act = async (action: (api: P2PApi, scope: { companyId?: string }) => Promise<unknown>, done: string): Promise<boolean> => {
    if (busy) return false;
    setBusy(true);
    try {
      const result = await run(action);
      if (result.ok === false) {
        notify(result.errors.join(' '), 'error');
        return false;
      }
      notify(done);
      return true;
    } finally {
      setBusy(false);
    }
  };
  return { busy, act };
};

/** Loading and error state of the server documents. */
export const ServerLoadState: React.FC = () => {
  const { status, reload } = useServer();
  if (status === 'ready') return null;
  return (
    <div
      role="status"
      className={`px-4 py-3 rounded-2xl border text-sm flex items-center justify-between gap-3 ${
        status === 'error'
          ? 'bg-rose-50 dark:bg-rose-500/10 border-rose-200 dark:border-rose-500/30 text-rose-800 dark:text-rose-200'
          : 'bg-indigo-50 dark:bg-indigo-500/10 border-indigo-200 dark:border-indigo-500/30 text-indigo-800 dark:text-indigo-200'
      }`}
    >
      <span>{status === 'error' ? 'Procurement documents could not be loaded from the server.' : 'Loading procurement documents…'}</span>
      {status === 'error' && (
        <button type="button" className={actionButton} onClick={() => void reload()}>
          Try again
        </button>
      )}
    </div>
  );
};

