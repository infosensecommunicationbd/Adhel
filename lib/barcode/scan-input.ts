/* Barcode scanners in HID mode are keyboards: they type the code as a burst
 * of keystrokes and finish with Enter (some with Tab). What separates a scan
 * from a person typing is pace — a scanner never pauses between characters,
 * a person always does. The buffer accepts one keystroke at a time with its
 * timestamp and hands back the code once a fast burst ends in a terminator.
 *
 * Pure and DOM-free so the timing rules are testable; the caller feeds it
 * KeyboardEvent.key / KeyboardEvent.timeStamp.
 */

export type ScanBuffer = {
  /* Returns the scanned code when `key` completes one, null otherwise. */
  feed: (key: string, at: number) => string | null;
};

export function createScanBuffer(options?: {
  minLength?: number;
  maxGapMs?: number;
}): ScanBuffer {
  const minLength = options?.minLength ?? 4;
  /* 80 ms tolerates slow Bluetooth scanners while staying well under the
     pace a person sustains across several characters plus Enter. */
  const maxGapMs = options?.maxGapMs ?? 80;

  let buffer = "";
  let lastAt = 0;

  return {
    feed(key, at) {
      /* Scanners hold Shift for capitals; the letter arrives separately. */
      if (key === "Shift") return null;
      const gap = at - lastAt;
      lastAt = at;

      if (key === "Enter" || key === "Tab") {
        const code = buffer;
        buffer = "";
        return code.length >= minLength && gap <= maxGapMs ? code : null;
      }
      if (key.length !== 1) {
        /* Arrows, function keys, modifiers — never part of a scan. */
        buffer = "";
        return null;
      }
      if (buffer && gap > maxGapMs) buffer = "";
      buffer += key;
      return null;
    },
  };
}
