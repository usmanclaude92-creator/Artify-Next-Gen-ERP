// Hooks of the order-to-cash screens that run against the AFE API (plan T-18b). The shared look (status pills, buttons, the
// reason dialog) is the procure-to-pay one, so both cycles read the same.

import React, { useState } from 'react';
import { notify } from '@/src/components/common/Feedback';
import { actionButton } from '@/src/modules/procurement/components/server/serverShared';
import { useSalesCrm, type SalesServerState } from '../../services/salesCrmStore';
import type { O2CApi } from '../../services/salesRepository';

/** The server state; these screens are only rendered when the module runs against the API. */
export const useServer = (): SalesServerState => {
  const { server } = useSalesCrm();
  if (!server) throw new Error('The order-to-cash server screens need the API (VITE_DATA_SOURCE=http)');
  return server;
};

/** Runs a server action with a busy flag, then reports success or the server's reasons. */
export const useServerAction = () => {
  const { run } = useServer();
  const [busy, setBusy] = useState(false);
  const act = async (action: (api: O2CApi, scope: { companyId?: string }) => Promise<unknown>, done: string): Promise<boolean> => {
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
      <span>{status === 'error' ? 'Sales documents could not be loaded from the server.' : 'Loading sales documents…'}</span>
      {status === 'error' && (
        <button type="button" className={actionButton} onClick={() => void reload()}>
          Try again
        </button>
      )}
    </div>
  );
};
