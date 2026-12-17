import type { InputHTMLAttributes, ReactNode, Ref } from 'react'

interface TextFieldProps extends InputHTMLAttributes<HTMLInputElement> {
  id: string
  label: string
  ref?: Ref<HTMLInputElement>
  error?: string
  // Shown to the right inside the field, for example the show-password button
  trailing?: ReactNode
}

// The field reserves room for the error message (94 px), so nothing moves when it shows.
export const TextField = ({
  id,
  label,
  ref,
  error,
  trailing,
  ...input
}: TextFieldProps) => (
  <div className="relative flex min-h-[94px] flex-col">
    <label
      htmlFor={id}
      className="py-1 font-sans-bold text-[16px] leading-[1.3] font-bold text-input-field-content-default"
    >
      {label}
    </label>
    <div
      className={`flex items-center gap-2 rounded-[8px] border bg-container-surface-default pt-[7.5px] pr-3 pb-[6.5px] pl-3 transition-colors ${
        error
          ? 'border-input-border-error focus-within:shadow-[inset_0_0_0_1px_var(--input-border-error)]'
          : 'border-input-border-default focus-within:border-text-default focus-within:shadow-[inset_0_0_0_1px_var(--text-default)]'
      }`}
    >
      <input
        ref={ref}
        id={id}
        aria-invalid={error ? 'true' : 'false'}
        aria-describedby={`${id}-error`}
        className="min-w-0 flex-1 basis-0 appearance-none rounded-none bg-transparent font-serif text-[16px] leading-normal text-input-field-content-default outline-0"
        {...input}
      />
      {trailing}
    </div>
    <p
      id={`${id}-error`}
      aria-live="polite"
      className="pt-1 text-[14px] leading-normal text-error empty:hidden"
    >
      {error}
    </p>
  </div>
)
