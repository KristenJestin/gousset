import { Input } from "@ui-sdk/react/input";

import { focusRing } from "../lib/form-classes";
import { cn } from "../lib/utils";
import { FormField } from "./text-field";
import type { FieldProps } from "./text-field";

export type TextAreaFieldProps = FieldProps & {
  value: string;
  onValueChange: (value: string) => void;
  /** How many lines it shows before it scrolls; the user may make it taller. */
  rows?: number;
  placeholder?: string;
  /** A table pasted as it is: monospaced, never wrapped, so that its columns line up. */
  monospace?: boolean;
};

/**
 * A labelled text area on ui-sdk's `Field`, for text of several lines: a table pasted from a bank's
 * site (#286). Its label, help and error are `FormField`'s, linked to it as a `TextField`'s are.
 */
export function TextAreaField({
  label,
  hideLabel,
  description,
  error,
  disabled,
  name,
  value,
  onValueChange,
  rows = 6,
  placeholder,
  monospace = false,
}: TextAreaFieldProps) {
  return (
    <FormField
      label={label}
      hideLabel={hideLabel}
      description={description}
      error={error}
      disabled={disabled}
      name={name}
    >
      <Input
        render={<textarea rows={rows} />}
        value={value}
        placeholder={placeholder}
        onChange={(event) => onValueChange(event.currentTarget.value)}
        className={cn(
          "w-full min-w-0 resize-y rounded-md border border-input bg-card p-3 text-sm text-foreground",
          "transition-colors duration-150 ease-out placeholder:text-muted-foreground",
          "data-disabled:cursor-not-allowed data-disabled:opacity-50",
          "aria-invalid:border-destructive group-data-invalid/field:border-destructive",
          monospace && "font-mono text-xs whitespace-pre",
          focusRing,
        )}
      />
    </FormField>
  );
}
