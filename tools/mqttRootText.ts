// A root is typed into the radio and shown to people, so nothing in it may be invisible: whitespace,
// controls, format and default-ignorable characters, private-use, unassigned, lone surrogates, and
// the blank braille cell. Text must be NFC, or the same name in NFD is a different topic.
const HIDDEN =
  /[\s\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Default_Ignorable_Code_Point}\u2800]/u;

// Combining marks are part of many scripts' letters (दिल्ली, กรุงเทพ), but never a segment's start.
const SEGMENT = /^[\p{L}\p{N}_-][\p{L}\p{M}\p{N}_-]*$/u;

const isNfc = (s: string) => s === s.normalize("NFC");

export const rootTextProblem = (root: string): string | undefined => {
  if (HIDDEN.test(root))
    return "contains whitespace, a control or an invisible character";
  if (!isNfc(root)) return "is not NFC normalized";
  return undefined;
};

export const isValidSegment = (segment: string): boolean =>
  SEGMENT.test(segment) && !HIDDEN.test(segment) && isNfc(segment);
