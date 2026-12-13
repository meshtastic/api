// What: the character rules `pnpm validate` applies to mqttRoots roots and subdivision segments.
// Why: current data is all ASCII, so the data check alone never exercises the non-Latin paths.
// Guards: an invisible character slipping into a root users copy into their radio, an NFD root
// dodging the duplicate check, and letters with combining marks (Devanagari, Thai) being refused.
import { describe, expect, it } from "vitest";
import { isValidSegment, rootTextProblem } from "../../tools/mqttRootText.js";

describe("rootTextProblem", () => {
  it.each([
    ["msh/US/CA"],
    ["msh/EU_868/NO/Østlandet"],
    ["msh/IN/दिल्ली"],
    ["msh/TH/กรุงเทพ"],
  ])("accepts %s", (root) => {
    expect(rootTextProblem(root)).toBeUndefined();
  });

  it.each([
    ["space", "msh/US CA"],
    ["zero width space U+200B", "msh/US/\u200BCA"],
    ["right-to-left override U+202E", "msh/US/\u202ECA"],
    ["combining grapheme joiner U+034F", "msh/US/CA\u034F"],
    ["variation selector U+FE0F", "msh/US/CA\uFE0F"],
    ["Hangul filler U+3164", "msh/KR/\u3164"],
    ["braille blank U+2800", "msh/US/\u2800"],
    ["private use U+E000", "msh/US/\uE000"],
    ["unassigned U+0378", "msh/US/\u0378"],
    ["lone surrogate", "msh/US/\uD800"],
    ["NFD", "msh/EU_868/SE/A\u030A"],
  ])("rejects %s", (_, root) => {
    expect(rootTextProblem(root)).toBeDefined();
  });
});

describe("isValidSegment", () => {
  it.each([
    ["ca"],
    ["Østlandet"],
    ["दिल्ली"],
    ["กรุงเทพ"],
    ["new_york-2"],
    ["_ca"],
  ])("accepts %s", (segment) => {
    expect(isValidSegment(segment)).toBe(true);
  });

  it.each([
    ["empty", ""],
    ["slash", "a/b"],
    ["leading combining mark", "\u0301a"],
    ["combining grapheme joiner U+034F", "ca\u034F"],
    ["NFD", "A\u030A"],
  ])("rejects %s", (_, segment) => {
    expect(isValidSegment(segment)).toBe(false);
  });
});
