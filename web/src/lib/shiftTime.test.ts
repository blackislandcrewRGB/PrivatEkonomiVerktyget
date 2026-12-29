import { describe, expect, it } from "vitest";
import { formatShift, parseShift } from "./shiftTime";

describe("shift lengths", () => {
  it("are written as the schedule does", () => {
    expect(formatShift(460)).toBe("7:40");
    expect(formatShift(605)).toBe("10:05");
  });

  it.each([
    ["7:40", 460],
    ["07:40", 460],
    [" 7.40 ", 460],
    ["7,5", 450],
    ["8", 480],
  ])("reads %s", (text, minutes) => expect(parseShift(text)).toBe(minutes));

  it.each(["", "7:60", "7:2", "nio", "-9", "9,"])("refuses '%s'", (text) => expect(parseShift(text)).toBeNull());
});
