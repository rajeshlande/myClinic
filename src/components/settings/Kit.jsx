/**
 * Two kits, one panel markup.
 *
 * Phase 3 renders whole Settings tabs through BoardUI without copying them. A panel
 * reads its controls from a `kit` prop — `Field`, `Input`, `Select`, `Textarea`,
 * `Button` — and this file supplies both answers:
 *
 *   - `classicKit` is the app's own `src/components/ui.jsx`. It is the default, so a
 *     panel rendered with no `kit` behaves exactly as it did before Phase 3.
 *   - `boardUiKit` is the same five controls built on the vendored BoardUI
 *     primitives. It adapts the app's prop shapes onto BoardUI's, which is the only
 *     place the two APIs meet.
 *
 * Why an adapter instead of a second copy of every panel: the panels hold the
 * validation, the copy and the save calls, and a copy of a panel is a copy of those.
 * Swapping controls keeps one source of markup per tab, so parity is a control-level
 * question and never a behaviour-level one.
 *
 * What deliberately stays app-owned in both kits: `Card`, `CardHead`, `Badge`,
 * `Modal`, `Segmented`, `Tabs`, `EmptyState`, `Kpi`. They are layout and chrome, not
 * form primitives, and BoardUI's equivalents are a later, separately measured step.
 */
import { Children, cloneElement } from 'react';
import {
  Button as AppButton,
  Field as AppField,
  Input as AppInput,
  Select as AppSelect,
  Textarea as AppTextarea,
} from '../ui.jsx';
import { Button as BuiButton } from '../base/buttons/button.tsx';
import { Input as BuiInput } from '../base/input/input.tsx';
import { Select as BuiSelect, SelectItem } from '../select/select.tsx';
import { Textarea as BuiTextarea } from '../textarea/textarea.tsx';

/* ------------------------------------------------------------------ classic */

export const classicKit = {
  Field: AppField,
  Input: AppInput,
  Select: AppSelect,
  Textarea: AppTextarea,
  Button: AppButton,
};

/* ------------------------------------------------------------- BoardUI kit */

/** Marks a control as label-owning, so `Field` knows it can hand the label over. */
const control = (Component) => {
  Component.kitControl = true;
  return Component;
};

/**
 * BoardUI's composed `Input` owns its label, hint and error message, so the app's
 * `Field` steps aside for it (see `Field` below). `onChange` keeps the app's event
 * shape — panels read `e.target.value` and must not learn a second convention.
 */
export const Input = control(function Input({ onChange, error, hint, label, disabled, ...rest }) {
  return (
    <BuiInput
      label={label}
      isDisabled={disabled}
      hint={error ? undefined : hint}
      errorMessage={error}
      isInvalid={Boolean(error)}
      onChange={onChange ? (value) => onChange({ target: { value } }) : undefined}
      {...rest}
    />
  );
});

export const Textarea = control(function Textarea({ onChange, error, hint, label, disabled, ...rest }) {
  return (
    <BuiTextarea
      label={label}
      isDisabled={disabled}
      hint={error ? undefined : hint}
      isInvalid={Boolean(error)}
      onChange={onChange ? (value) => onChange({ target: { value } }) : undefined}
      {...rest}
    />
  );
});

/**
 * BoardUI's `Select` is a React Aria list box, not a `<select>`, so `<option>`
 * children are translated. An unmatched value falls back to the first option
 * without firing `onChange` — what a native select shows and does in the same
 * situation, so a form never silently rewrites itself on render.
 */
export const Select = control(function Select({ value, onChange, children, disabled, error, hint, label, ...rest }) {
  const entries = Children.toArray(children)
    .filter((child) => child?.type === 'option')
    .map((child) => ({
      id: String(child.props.value ?? child.props.children),
      value: child.props.value ?? child.props.children,
      label: child.props.children,
    }));
  const selected = entries.find((entry) => String(entry.value) === String(value ?? '')) ?? entries[0];
  return (
    <>
      <BuiSelect
        label={label}
        size="sm"
        isInvalid={Boolean(error)}
        isDisabled={disabled}
        selectedKey={selected?.id}
        onSelectionChange={(key) => {
          const entry = entries.find((candidate) => candidate.id === String(key));
          if (entry) onChange?.({ target: { value: entry.value } });
        }}
        {...rest}
      >
        {entries.map((entry) => (
          <SelectItem key={entry.id} id={entry.id}>{entry.label}</SelectItem>
        ))}
      </BuiSelect>
      {!error && hint ? <span className="hint">{hint}</span> : null}
    </>
  );
});

/**
 * The app's `Button` names its looks `default`/`subtle`, BoardUI names them
 * `secondary`/`ghost`, and its sizes are words, not abbreviations. BoardUI has no
 * loading state, so the spinner is the app's own and the button is disabled while
 * it turns — the behaviour the panels already rely on.
 */
export function Button({ variant = 'default', size, icon: Icon, loading = false, block = false, children, className = '', ...rest }) {
  const variants = { default: 'secondary', primary: 'primary', subtle: 'secondary', ghost: 'ghost', danger: 'danger' };
  return (
    <BuiButton
      variant={variants[variant] ?? 'secondary'}
      size={size === 'sm' ? 'small' : 'medium'}
      leadingIcon={Icon}
      className={[block ? 'w-full' : '', className].filter(Boolean).join(' ')}
      isDisabled={rest.disabled || loading}
      {...rest}
      disabled={undefined}
    >
      {loading ? <span aria-hidden className="kit-spinner" /> : children}
    </BuiButton>
  );
}

/**
 * The label owner. When the only child is a BoardUI control, the label, hint and
 * error are handed to the control so its own React Aria wiring describes the field
 * (`aria-describedby`, focus ring, invalid styling). Anything else — a segmented
 * control, an editor, a file input — keeps the app's plain label, exactly as the
 * classic `Field` does when it cannot prove which child to associate.
 */
export function Field({ label, htmlFor, error, hint, children, className = '' }) {
  const ownsLabel = children?.type?.kitControl === true;
  if (ownsLabel) {
    return (
      <div className={`field ${className}`}>
        {Children.map(children, (child) => (child?.type?.kitControl
          ? cloneElement(child, { label, hint, error })
          : child))}
      </div>
    );
  }
  return (
    <div className={`field ${className}`}>
      {label ? <label htmlFor={htmlFor}>{label}</label> : null}
      {children}
      {error ? <span className="err" role="alert">{error}</span> : hint ? <span className="hint">{hint}</span> : null}
    </div>
  );
}

export const boardUiKit = { Field, Input, Select, Textarea, Button };
