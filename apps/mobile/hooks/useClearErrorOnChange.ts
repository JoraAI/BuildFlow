import { useEffect, useRef } from 'react';

/**
 * Clears a form error as soon as the user edits any of the watched fields, so a
 * stale "required" message never sits next to a field that is now filled in.
 * The error set by a submit survives until the next edit (not the same render).
 */
export function useClearErrorOnChange(
  error: string | null | undefined,
  clear: () => void,
  deps: ReadonlyArray<unknown>,
): void {
  const errorRef = useRef(error);
  errorRef.current = error;
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (errorRef.current) clear();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}
