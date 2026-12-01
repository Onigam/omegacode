import { Segmented } from "@/components/Segmented";
import { updateSettings } from "@/state/actions";
import { useEngineStore } from "@/state/engine-store";
import { Field, SectionTitle } from "./sections";

type FontSize = "small" | "default" | "large";

const FONT_SCALE: Record<FontSize, number> = { small: -1, default: 0, large: 1 };

function fontSizeOf(scale: number): FontSize {
  return scale < 0 ? "small" : scale > 0 ? "large" : "default";
}

/** Theme and reading size. Both apply immediately (see `useAppearance`). */
export function GeneralSection() {
  const theme = useEngineStore((state) => state.settings.theme);
  const fontScale = useEngineStore((state) => state.settings.fontScale);
  return (
    <>
      <SectionTitle>General</SectionTitle>
      <Field label="Theme">
        <Segmented
          label="Theme"
          value={theme}
          onChange={(next) => void updateSettings({ theme: next })}
          options={[
            { value: "system", label: "System" },
            { value: "light", label: "Light" },
            { value: "dark", label: "Dark" },
          ]}
        />
      </Field>
      <Field
        label="Font size"
        help="Changes conversation text and code. Menus and panels stay the same size."
      >
        <Segmented
          label="Font size"
          value={fontSizeOf(fontScale)}
          onChange={(next) => void updateSettings({ fontScale: FONT_SCALE[next] })}
          options={[
            { value: "small", label: "Small" },
            { value: "default", label: "Default" },
            { value: "large", label: "Large" },
          ]}
        />
      </Field>
    </>
  );
}
