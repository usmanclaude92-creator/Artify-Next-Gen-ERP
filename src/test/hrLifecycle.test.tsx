import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { HrProvider, resolveClearanceChecklist, useHrStore } from '../modules/hr/services/hrStore';
import { EmployeeLifecycleView } from '../modules/hr/components/lifecycle/EmployeeLifecycleView';

const AddMinimalDisciplinaryAction: React.FC = () => {
  const { recordDisciplinaryAction } = useHrStore();
  return (
    <button
      onClick={() =>
        recordDisciplinaryAction({ employeeId: 'EMP-00108', employeeName: 'Test Employee', description: 'Late arrival' })
      }
    >
      add action
    </button>
  );
};

const renderView = () =>
  render(
    <HrProvider>
      <AddMinimalDisciplinaryAction />
      <EmployeeLifecycleView onNavigate={vi.fn()} />
    </HrProvider>
  );

describe('Employee Lifecycle tabs', () => {
  it('shows the seeded disciplinary case instead of crashing', () => {
    renderView();
    fireEvent.click(screen.getByRole('button', { name: /Disciplinary Registry/ }));
    expect(screen.getByText('DISC-CASE-2026-002')).toBeTruthy();
  });

  it('shows the seeded separation with its settlement and clearance sign-offs', () => {
    renderView();
    fireEvent.click(screen.getByRole('button', { name: /Separation & EOSB Gratuity/ }));
    expect(screen.getByText('SEP-ART-2026-007')).toBeTruthy();
    expect(screen.getByText(/110,000\.00 AED/)).toBeTruthy();
    expect(screen.getByText(/142,266\.67 AED/)).toBeTruthy();
  });

  it('renders a disciplinary action recorded without a warning level', () => {
    renderView();
    fireEvent.click(screen.getByRole('button', { name: 'add action' }));
    fireEvent.click(screen.getByRole('button', { name: /Disciplinary Registry/ }));
    expect(screen.getByText('Late arrival')).toBeTruthy();
  });
});

describe('resolveClearanceChecklist', () => {
  const clearanceStatus = {
    itAssetsCleared: true,
    facilitiesAccessBadgeReturned: false,
    financeDuesSettled: true,
    operationsHandoverCompleted: false
  };

  it('derives the sign-offs from clearanceStatus when no checklist is stored', () => {
    expect(resolveClearanceChecklist({ clearanceStatus })).toEqual({
      it: true,
      finance: true,
      facilities: false,
      hrAdmin: false,
      lineManager: false
    });
  });

  it('keeps an explicit checklist unchanged', () => {
    const clearanceChecklist = { it: false, finance: false, facilities: true, hrAdmin: true, lineManager: true };
    expect(resolveClearanceChecklist({ clearanceStatus, clearanceChecklist })).toBe(clearanceChecklist);
  });
});
