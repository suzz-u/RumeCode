'use client';

import * as React from 'react';
import { Input, Label } from '@rumecode/ui';

/**
 * Numeric input that only commits valid, clamped values on blur. The parent
 * draft is never left holding NaN or an out-of-range number.
 */
export function NumberField({
  id,
  label,
  hint,
  value,
  onChange,
  min,
  max,
  step = 1,
  nullable = false,
  integer = true,
  placeholder,
  disabled = false,
}: {
  id: string;
  label: string;
  hint?: string;
  value: number | null;
  onChange: (value: number | null) => void;
  min?: number;
  max?: number;
  step?: number;
  nullable?: boolean;
  integer?: boolean;
  placeholder?: string;
  disabled?: boolean;
}) {
  const [text, setText] = React.useState(value === null ? '' : String(value));
  const focusedRef = React.useRef(false);

  React.useEffect(() => {
    if (focusedRef.current) return;
    setText(value === null ? '' : String(value));
  }, [value]);

  const restore = () => setText(value === null ? '' : String(value));

  const commit = (raw: string) => {
    const trimmed = raw.trim();
    if (trimmed === '') {
      if (nullable) {
        setText('');
        if (value !== null) onChange(null);
      } else {
        restore();
      }
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) {
      restore();
      return;
    }
    let normalized = integer ? Math.trunc(parsed) : parsed;
    if (min !== undefined) normalized = Math.max(min, normalized);
    if (max !== undefined) normalized = Math.min(max, normalized);
    setText(String(normalized));
    if (value === null || normalized !== value) onChange(normalized);
  };

  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        type="number"
        inputMode={integer ? 'numeric' : 'decimal'}
        min={min}
        max={max}
        step={step}
        value={text}
        placeholder={placeholder}
        disabled={disabled}
        onFocus={() => {
          focusedRef.current = true;
        }}
        onChange={(event) => setText(event.target.value)}
        onBlur={(event) => {
          focusedRef.current = false;
          commit(event.target.value);
        }}
      />
      {hint ? <p className="text-[11px] leading-4 text-muted">{hint}</p> : null}
    </div>
  );
}
