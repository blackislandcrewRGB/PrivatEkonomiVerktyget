/** Shift lengths: minutes, written as the work schedule does ('7:40'). */

export const formatShift = (minutes: number) => `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`;

/** '7:40', '7.40' or '07:40' as hours and minutes, '8' as whole hours, '7,5' as decimal hours. Null when it is neither. */
export function parseShift(text: string): number | null {
  const s = text.trim();
  const clock = /^(\d{1,2})[:.]([0-5]\d)$/.exec(s);
  if (clock) return Number(clock[1]) * 60 + Number(clock[2]);
  if (/^\d{1,2}(,\d+)?$/.test(s)) return Math.round(Number(s.replace(",", ".")) * 60);
  return null;
}
