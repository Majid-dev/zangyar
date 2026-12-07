const persianDigits = "۰۱۲۳۴۵۶۷۸۹";
const arabicDigits = "٠١٢٣٤٥٦٧٨٩";

/**
 * Converts Persian (۰-۹) and Arabic-Indic (٠-٩) numerals to ASCII digits.
 *
 * Shared by every user-supplied identifier in the product (national ID, mobile,
 * admission number) so Persian keyboard input never fails validation or
 * comparison against stored ASCII values.
 */
export function toAsciiDigits(value: string) {
  return [...value].map((character) => {
    const persianIndex = persianDigits.indexOf(character);
    if (persianIndex >= 0) return String(persianIndex);
    const arabicIndex = arabicDigits.indexOf(character);
    return arabicIndex >= 0 ? String(arabicIndex) : character;
  }).join("");
}

/**
 * Canonicalizes a value *and* strips everything that is not an ASCII digit.
 *
 * The companion to `toAsciiDigits`, and the difference is the question each answers.
 * That one translates a value that may legitimately hold non-digits — a capacity
 * string, a pasted list with separators — and keeps whatever it cannot translate.
 * This one restricts a field whose whole content is an identifier, so every numeric
 * input in the product holds one canonical spelling and nothing downstream has to
 * consider localized numerals again.
 *
 * Dropping is deliberately silent rather than reported. A person typing a mobile
 * number into a numeric field is not making a mistake to be corrected with a
 * sentence; the keystroke is merely not a digit. Length and format rules still
 * apply to the result, and those are what say something to the person.
 */
export function toDigitsOnly(value: string) {
  return toAsciiDigits(value).replace(/\D+/g, "");
}
