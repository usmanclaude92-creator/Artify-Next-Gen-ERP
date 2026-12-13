import React from 'react';
import { describe, expect, it } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { DataTable } from '@/src/components/common/DataTable';
import { TextField, SelectField, requiredErrors } from '@/src/components/common/FormField';

type Row = { id: string; name: string; balance: number };
const rows: Row[] = [
  { id: '1', name: 'Cash', balance: 500 },
  { id: '2', name: 'Allowance', balance: -180 },
  { id: '3', name: 'Inventory', balance: 20 }
];

describe('DataTable', () => {
  const renderTable = () =>
    render(
      <DataTable<Row>
        data={rows}
        keyExtractor={r => r.id}
        columns={[
          { key: 'name', header: 'Name', sortable: true },
          { key: 'balance', header: 'Balance', sortable: true, searchable: false }
        ]}
      />
    );

  it('sorts numbers numerically, including negatives', () => {
    renderTable();
    fireEvent.click(screen.getByText('Balance'));
    const names = screen.getAllByRole('row').slice(1).map(r => within(r).queryByText(/Cash|Allowance|Inventory/)?.textContent);
    expect(names).toEqual(['Allowance', 'Inventory', 'Cash']);
  });

  it('searches across searchable columns', () => {
    renderTable();
    fireEvent.change(screen.getByPlaceholderText('Search records...'), { target: { value: 'inv' } });
    expect(screen.queryByText('Cash')).toBeNull();
    expect(screen.getByText('Inventory')).toBeTruthy();
  });
});

describe('FormField', () => {
  it('links label, hint and error to the control', () => {
    render(<TextField label="Title" required hint="Short title" value="" onChange={() => {}} />);
    const input = screen.getByLabelText(/Title/);
    expect(input.getAttribute('aria-describedby')).toMatch(/-hint$/);
    expect(input.hasAttribute('required')).toBe(true);
  });

  it('marks invalid fields', () => {
    render(<SelectField label="Class" error="Class is required." options={[{ value: 'A', label: 'A' }]} value="A" onChange={() => {}} />);
    const select = screen.getByLabelText('Class');
    expect(select.getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByText('Class is required.')).toBeTruthy();
  });

  it('requiredErrors reports empty values', () => {
    expect(requiredErrors({ a: '', b: 'x', c: '  ' }, [{ key: 'a', label: 'A' }, { key: 'b', label: 'B' }, { key: 'c', label: 'C' }])).toEqual({
      a: 'A is required.',
      c: 'C is required.'
    });
  });
});
