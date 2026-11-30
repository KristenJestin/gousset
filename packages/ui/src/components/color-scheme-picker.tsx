import type { ColorSchemeValue } from "@ui-sdk/core";
import { usePreference } from "@ui-sdk/react/preferences";
import { Radio, RadioGroup } from "@ui-sdk/react/radio";

import { Loader } from "@gousset/ui/components/loader";
import { useUnhurried } from "@gousset/ui/hooks/use-unhurried";
import { colorScheme } from "@gousset/ui/lib/color-scheme";

const CHOICES = ["system", "light", "dark"] as const satisfies ReadonlyArray<ColorSchemeValue>;

export type ColorSchemePickerProps = {
  /** The group's accessible name, translated ("Colour scheme"). */
  label: string;
  /** Each choice's words, translated. */
  choices: { readonly [Choice in ColorSchemeValue]: string };
  /** Shows the choice without letting it change, like while a setting saves. */
  disabled?: boolean;
  /**
   * While the choice it shows is being kept beyond this browser: `aria-busy`, and the loader beside
   * it once the save lasts (after about 300 ms, then at least 500 ms, as a button's). Its choices
   * keep their focus.
   */
  pending?: boolean;
  /** Called once the choice changed, already applied: to keep it beyond this browser. */
  onChange?: (choice: ColorSchemeValue) => void;
};

/**
 * Chooses the colour scheme: follow the system, or force light or dark. The choice applies at
 * once, everywhere, without a reload, and is kept for the next visit: in this browser, and
 * wherever `onChange` keeps it, `pending` until that save ends: only then would a reload find it.
 * Needs `ThemeProvider` above it.
 */
export function ColorSchemePicker({
  label,
  choices,
  disabled = false,
  pending = false,
  onChange,
}: ColorSchemePickerProps) {
  const { value } = usePreference(colorScheme);
  const loading = useUnhurried(pending);

  return (
    <div className="flex items-center gap-2">
      <RadioGroup
        aria-label={label}
        aria-busy={pending || undefined}
        className="inline-flex w-fit gap-1 rounded-lg border bg-muted p-1"
        value={value}
        disabled={disabled}
        onValueChange={(next, details) => {
          if (
            next !== null &&
            colorScheme.set(next, { reason: details.reason, event: details.event })
          ) {
            onChange?.(next);
          }
        }}
      >
        {CHOICES.map((choice) => (
          <Radio
            key={choice}
            value={choice}
            className="rounded-md px-3 py-1 text-sm text-muted-foreground transition-colors hover:text-foreground data-checked:bg-card data-checked:text-foreground data-checked:shadow-sm data-disabled:cursor-not-allowed data-disabled:opacity-50 data-disabled:hover:text-muted-foreground"
          >
            {choices[choice]}
          </Radio>
        ))}
      </RadioGroup>
      {loading ? (
        <span className="flex text-muted-foreground">
          <Loader size="md" />
        </span>
      ) : null}
    </div>
  );
}
