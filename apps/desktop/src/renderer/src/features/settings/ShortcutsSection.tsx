import { useState } from "react";
import { Kbd } from "@/components/Kbd";
import { SHORTCUT_GROUPS, SHORTCUT_IDS, shortcutKeys, shortcutSpec } from "@/lib/keyboard";
import { SectionTitle } from "./sections";

/** A searchable, read-only view of the keyboard map: rendered from the same table that binds the keys. */
export function ShortcutsSection() {
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const matches = SHORTCUT_IDS.filter((id) => {
    if (needle === "") return true;
    const spec = shortcutSpec(id);
    return `${spec.label} ${spec.group} ${shortcutKeys(id)}`.toLowerCase().includes(needle);
  });

  return (
    <>
      <SectionTitle>Keyboard shortcuts</SectionTitle>
      <input
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        aria-label="Search shortcuts"
        placeholder="Search shortcuts"
        className="mb-3 h-control w-full rounded-sm border border-line-control bg-surface-2 px-2 text-base text-fg"
      />
      {matches.length === 0 ? <p className="text-sm text-fg-muted">No matches.</p> : null}
      {SHORTCUT_GROUPS.map((group) => {
        const ids = matches.filter((id) => shortcutSpec(id).group === group);
        if (ids.length === 0) return null;
        return (
          <table key={group} className="mb-4 w-full border-collapse text-base">
            <caption className="pb-1 text-left text-xs font-medium text-fg-subtle">{group}</caption>
            <tbody>
              {ids.map((id) => (
                <tr key={id} className="border-b border-line-subtle">
                  <td className="py-1.5 pr-4 text-fg">{shortcutSpec(id).label}</td>
                  <td className="py-1.5 text-right whitespace-nowrap">
                    <Kbd>{shortcutKeys(id)}</Kbd>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        );
      })}
    </>
  );
}
