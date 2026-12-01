import { useEffect, useState } from "react";
import { api } from "@/lib/bridge";

/** Project files matching `query`, or null while there is nothing to search for. */
export function useFileSearch(threadId: string, query: string | null, limit = 8): string[] | null {
  const [results, setResults] = useState<string[] | null>(null);

  useEffect(() => {
    if (query === null) {
      setResults(null);
      return;
    }
    let current = true;
    // A short pause so fast typing sends one search, not one per key.
    const timer = setTimeout(() => {
      api.call("files.search", { threadId, query, limit }).then(
        (files) => {
          if (current) setResults(files);
        },
        () => {
          if (current) setResults([]);
        },
      );
    }, 60);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [threadId, query, limit]);

  return results;
}
