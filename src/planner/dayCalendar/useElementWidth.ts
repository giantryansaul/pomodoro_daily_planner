import { useCallback, useSyncExternalStore, type RefObject } from "react";

/** The element's inner width in px, kept up to date as it resizes; null until it is on the page. */
export function useElementWidth(ref: RefObject<HTMLElement | null>): number | null {
  const subscribe = useCallback(
    (onChange: () => void) => {
      if (!ref.current) return () => {};
      const observer = new ResizeObserver(onChange);
      observer.observe(ref.current);
      return () => observer.disconnect();
    },
    [ref],
  );
  return useSyncExternalStore(subscribe, () => ref.current?.clientWidth ?? null);
}
