import { Radio, RadioGroup } from "@ui-sdk/react/radio";
import { useId, useState } from "react";

import { useUiMessages } from "../hooks/use-ui-messages";
import { focusRing } from "../lib/form-classes";
import { cn } from "../lib/utils";
import { Icon } from "./icon";
import { CATEGORY_ICON_NAMES } from "./icons";
import type { CategoryIconName } from "./icons";

export type CategoryIconChoiceProps = {
  /** What the icon is for, shown above the grid and naming the group ("Icon"). */
  label: string;
  /** The icon chosen; null for none yet. */
  value: CategoryIconName | null;
  onChange: (icon: CategoryIconName) => void;
  disabled?: boolean;
};

/**
 * One of the category icons (`icons.ts`, docs/design.md, "Icons"), in the order they are offered,
 * as a grid of tiles in a radio group the arrow keys move through, each named for screen readers
 * by what it means. Its rows are as wide as the room allows, the last one centred. The chosen tile
 * is ringed, the colour swatches' mark (#294); the name of the icon pointed at or focused, else of
 * the chosen one, is written beside the label, where no edge can cut it.
 *
 * Motion: a tile's colours and ring change in 150 ms (ease-out). Cut under reduced motion.
 */
export function CategoryIconChoice({
  label,
  value,
  onChange,
  disabled = false,
}: CategoryIconChoiceProps) {
  const names = useUiMessages().categoryIcons;
  const labelId = useId();
  const [pointed, setPointed] = useState<CategoryIconName | null>(null);
  const named = pointed ?? value;

  return (
    <div className="flex flex-col gap-1.5" data-slot="category-icon-choice">
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span id={labelId} className="font-medium text-foreground">
          {label}
        </span>
        {/* Each tile already says its name to a screen reader. */}
        <span aria-hidden="true" data-slot="icon-name" className="truncate text-muted-foreground">
          {named === null ? null : names[named]}
        </span>
      </div>
      <RadioGroup
        aria-labelledby={labelId}
        className="flex flex-wrap justify-center gap-1 p-1"
        value={value}
        disabled={disabled}
        onValueChange={(next) => {
          const chosen = CATEGORY_ICON_NAMES.find((icon) => icon === next);

          if (chosen !== undefined) {
            onChange(chosen);
          }
        }}
        onPointerLeave={() => setPointed(null)}
      >
        {CATEGORY_ICON_NAMES.map((icon) => (
          <Radio
            key={icon}
            value={icon}
            aria-label={names[icon]}
            data-icon={icon}
            onPointerEnter={() => setPointed(icon)}
            onFocus={() => setPointed(icon)}
            onBlur={() => setPointed(null)}
            className={cn(
              "grid size-9 cursor-pointer place-items-center rounded-md text-muted-foreground",
              "transition duration-150 ease-out hover:bg-muted hover:text-foreground",
              "data-checked:text-foreground data-checked:ring-2 data-checked:ring-foreground",
              "data-checked:ring-offset-2 data-checked:ring-offset-popover",
              "data-disabled:cursor-not-allowed data-disabled:opacity-50",
              focusRing,
            )}
          >
            <Icon name={icon} size="lg" />
          </Radio>
        ))}
      </RadioGroup>
    </div>
  );
}
