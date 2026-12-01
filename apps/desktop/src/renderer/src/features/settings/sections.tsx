import type { ReactNode } from "react";

export function SectionTitle({ children }: { children: ReactNode }) {
  return <h2 className="mb-4 text-lg font-semibold text-fg">{children}</h2>;
}

interface FieldProps {
  label: string;
  help?: string;
  children: ReactNode;
}

/** A labelled setting on one line: name and help left, control right. */
export function Field({ label, help, children }: FieldProps) {
  return (
    <div className="flex items-center justify-between gap-6 border-b border-line-subtle py-3">
      <div className="min-w-0">
        <p className="text-base text-fg">{label}</p>
        {help ? <p className="mt-0.5 text-sm text-fg-muted">{help}</p> : null}
      </div>
      {children}
    </div>
  );
}
