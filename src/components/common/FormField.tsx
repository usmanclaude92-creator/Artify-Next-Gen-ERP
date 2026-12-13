import React, { useId } from 'react';

// Shared form fields: consistent label, required marker, hint and error text in both themes,
// with the accessibility wiring (label/htmlFor, aria-invalid, aria-describedby) done once.

const controlClass = (hasError: boolean) =>
  `w-full px-3 py-2 text-xs rounded-lg border bg-white dark:bg-slate-950 text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:bg-slate-100 dark:disabled:bg-slate-800 disabled:text-slate-500 ${
    hasError ? 'border-rose-400 dark:border-rose-500' : 'border-slate-200 dark:border-slate-700'
  }`;

interface FieldShellProps {
  id: string;
  label: string;
  required?: boolean;
  hint?: string;
  error?: string;
  className?: string;
  children: React.ReactNode;
}

const FieldShell: React.FC<FieldShellProps> = ({ id, label, required, hint, error, className = '', children }) => (
  <div className={className}>
    <label htmlFor={id} className="block text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
      {label}
      {required && <span className="text-rose-600 dark:text-rose-400"> *</span>}
    </label>
    {children}
    {error ? (
      <p id={`${id}-error`} className="mt-1 text-[11px] text-rose-600 dark:text-rose-400">
        {error}
      </p>
    ) : hint ? (
      <p id={`${id}-hint`} className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
        {hint}
      </p>
    ) : null}
  </div>
);

const describedBy = (id: string, error?: string, hint?: string) => (error ? `${id}-error` : hint ? `${id}-hint` : undefined);

type CommonProps = { label: string; hint?: string; error?: string; containerClassName?: string };

export type TextFieldProps = CommonProps & React.InputHTMLAttributes<HTMLInputElement>;

export const TextField: React.FC<TextFieldProps> = ({ label, hint, error, containerClassName, id, className = '', ...input }) => {
  const autoId = useId();
  const fieldId = id ?? autoId;
  return (
    <FieldShell id={fieldId} label={label} required={input.required} hint={hint} error={error} className={containerClassName}>
      <input
        id={fieldId}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(fieldId, error, hint)}
        className={`${controlClass(!!error)} ${className}`}
        {...input}
      />
    </FieldShell>
  );
};

export type SelectFieldProps = CommonProps &
  React.SelectHTMLAttributes<HTMLSelectElement> & {
    options: { value: string; label: string; disabled?: boolean }[];
    placeholder?: string;
  };

export const SelectField: React.FC<SelectFieldProps> = ({ label, hint, error, containerClassName, id, className = '', options, placeholder, ...select }) => {
  const autoId = useId();
  const fieldId = id ?? autoId;
  return (
    <FieldShell id={fieldId} label={label} required={select.required} hint={hint} error={error} className={containerClassName}>
      <select
        id={fieldId}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(fieldId, error, hint)}
        className={`${controlClass(!!error)} ${className}`}
        {...select}
      >
        {placeholder !== undefined && <option value="">{placeholder}</option>}
        {options.map(o => (
          <option key={o.value} value={o.value} disabled={o.disabled}>
            {o.label}
          </option>
        ))}
      </select>
    </FieldShell>
  );
};

export type TextAreaFieldProps = CommonProps & React.TextareaHTMLAttributes<HTMLTextAreaElement>;

export const TextAreaField: React.FC<TextAreaFieldProps> = ({ label, hint, error, containerClassName, id, className = '', rows = 3, ...area }) => {
  const autoId = useId();
  const fieldId = id ?? autoId;
  return (
    <FieldShell id={fieldId} label={label} required={area.required} hint={hint} error={error} className={containerClassName}>
      <textarea
        id={fieldId}
        rows={rows}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(fieldId, error, hint)}
        className={`${controlClass(!!error)} ${className}`}
        {...area}
      />
    </FieldShell>
  );
};

/** Returns an error message per field for required values that are empty. */
export const requiredErrors = <T extends Record<string, unknown>>(values: T, fields: { key: keyof T; label: string }[]) =>
  Object.fromEntries(
    fields
      .filter(f => values[f.key] === undefined || values[f.key] === null || String(values[f.key]).trim() === '')
      .map(f => [f.key, `${f.label} is required.`])
  ) as Partial<Record<keyof T, string>>;
