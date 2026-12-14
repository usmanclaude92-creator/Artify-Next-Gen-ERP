import React, { StrictMode } from 'react';
import { describe, expect, it } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { AdministrationProvider, useAdmin } from '@/src/modules/administration/services/administrationStore';

// StrictMode (used in main.tsx) runs state updaters twice in development; issuing stock must still deduct once.
const wrapper = ({ children }: { children: React.ReactNode }) => (
  <StrictMode>
    <AdministrationProvider>{children}</AdministrationProvider>
  </StrictMode>
);

describe('Administration stationery issue', () => {
  it('deducts each requested quantity from stock exactly once', () => {
    localStorage.clear();
    const { result } = renderHook(() => useAdmin(), { wrapper });
    const stock = (id: string) => result.current.stationeryItems.find(i => i.id === id)!.availableStock;
    const notebooksBefore = stock('st-02');
    const pensBefore = stock('st-03');

    let approved: { success: boolean; error?: string } = { success: false };
    act(() => {
      approved = result.current.approveStationeryRequest('str-02');
    });
    expect(approved.error).toBeUndefined();

    let issued: { success: boolean; error?: string } = { success: false };
    act(() => {
      issued = result.current.issueStationeryRequest('str-02');
    });
    expect(issued.error).toBeUndefined();

    expect(result.current.stationeryRequests.find(r => r.id === 'str-02')!.status).toBe('Completed');
    expect(notebooksBefore - stock('st-02')).toBe(10);
    expect(pensBefore - stock('st-03')).toBe(3);
  });
});
