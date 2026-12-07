import { toAsciiDigits } from "@/lib/digits";
import { todayIso } from "@/lib/jalali";

/**
 * Student identity rules, as one pure module.
 *
 * Three identifiers cross the registration boundary — the school's student number,
 * the national ID, and the birth date — and each rule is stated here once so the
 * browser (which must tell the person what is wrong before they submit), the Zod
 * schema (which a crafted request cannot skip), and the database (which is the only
 * place a race between two concurrent saves can be settled) all agree.
 *
 * Nothing here imports `server-only`, because the registration form and the wizard
 * run the same functions in the browser that the Server Action runs on the server.
 */

export const STUDENT_ID_MIN_LENGTH = 8;
export const STUDENT_ID_MAX_LENGTH = 11;

/** A student must be *strictly* younger than this; exactly 19 is refused. */
export const STUDENT_MAX_AGE_YEARS = 19;

/** How far back the birth-date picker reaches. */
export const BIRTH_DATE_SPAN_YEARS = 20;

export const STUDENT_ID_PATTERN = new RegExp(`^\\d{${STUDENT_ID_MIN_LENGTH},${STUDENT_ID_MAX_LENGTH}}$`);
export const NATIONAL_ID_PATTERN = /^\d{10}$/;

export const STUDENT_ID_MESSAGE = "کد دانش‌آموزی باید بین ۸ تا ۱۱ رقم باشد و فقط شامل عدد شود.";
export const NATIONAL_ID_LENGTH_MESSAGE = "کد ملی باید دقیقاً ۱۰ رقم باشد.";
export const NATIONAL_ID_CHECKSUM_MESSAGE = "کد ملی واردشده معتبر نیست.";
export const BIRTH_DATE_MESSAGE = "تاریخ تولد را وارد کنید.";
export const BIRTH_DATE_FUTURE_MESSAGE = "تاریخ تولد نمی‌تواند بعد از امروز باشد.";
export const BIRTH_DATE_RANGE_MESSAGE = "تاریخ تولد نمی‌تواند بیشتر از ۲۰ سال پیش از امروز باشد.";
export const BIRTH_DATE_AGE_MESSAGE = "دانش‌آموز هنگام ثبت‌نام باید کمتر از ۱۹ سال سن داشته باشد.";

/**
 * Translates Persian and Arabic numerals and trims, and nothing else.
 *
 * Deliberately *not* the digit-stripping used for free-text identifiers: an
 * admission number containing a letter is not a number with a typo to be cleaned
 * up, it is a value to refuse, and silently deleting the letter would store
 * something the operator never typed.
 */
export function normalizeStudentId(value: string | null | undefined) {
  return value == null ? "" : toAsciiDigits(value).trim();
}

export function normalizeNationalIdInput(value: string | null | undefined) {
  return value == null ? "" : toAsciiDigits(value).trim();
}

/** The student-number sentence, or `null` when the value is acceptable. */
export function studentIdRefusal(value: string | null | undefined): string | null {
  return STUDENT_ID_PATTERN.test(normalizeStudentId(value)) ? null : STUDENT_ID_MESSAGE;
}

/**
 * Iranian national ID checksum.
 *
 * Nine weighted digits, a mod-11 remainder, and a tenth check digit; a value whose
 * digits are all identical is also refused. Ten random digits pass this roughly one
 * time in eleven, which is why it is a *plausibility* check and not proof of a real
 * person — the uniqueness index is what stops the same number being entered twice.
 */
export function isValidNationalIdChecksum(value: string): boolean {
  if (!NATIONAL_ID_PATTERN.test(value)) return false;
  if (/^(\d)\1{9}$/.test(value)) return false;

  let sum = 0;
  for (let index = 0; index < 9; index += 1) {
    sum += Number(value[index]) * (10 - index);
  }
  const remainder = sum % 11;
  const check = Number(value[9]);
  return remainder < 2 ? check === remainder : check === 11 - remainder;
}

/** The national-ID sentence, or `null` when the value is acceptable. */
export function nationalIdRefusal(value: string | null | undefined): string | null {
  const normalized = normalizeNationalIdInput(value);
  if (!NATIONAL_ID_PATTERN.test(normalized)) return NATIONAL_ID_LENGTH_MESSAGE;
  return isValidNationalIdChecksum(normalized) ? null : NATIONAL_ID_CHECKSUM_MESSAGE;
}

/**
 * Completes nine digits to a checksum-valid national ID.
 *
 * The inverse of {@link isValidNationalIdChecksum}, and it exists because a test
 * fixture or a seed that invents ten digits at random is almost always invalid —
 * roughly ten times in eleven — so every fixture would have to carry a
 * hand-checked constant. The nine supplied digits are kept and the tenth is
 * computed, which makes "a plausible identity" a one-liner at the call site.
 */
export function nationalIdWithChecksum(firstNine: string): string {
  const base = toAsciiDigits(firstNine).replace(/\D/g, "").padStart(9, "0").slice(-9);
  let sum = 0;
  for (let index = 0; index < 9; index += 1) sum += Number(base[index]) * (10 - index);
  const remainder = sum % 11;
  const check = remainder < 2 ? remainder : 11 - remainder;
  return `${base}${check}`;
}

/** Calendar arithmetic over `YYYY-MM-DD`, without a timezone ever shifting the day. */
function parts(iso: string) {
  const [year, month, day] = iso.split("-").map(Number);
  return { year, month, day };
}

/** The same calendar day `years` earlier, clamping 29 February to the 28th. */
export function shiftIsoYears(iso: string, years: number): string {
  const { year, month, day } = parts(iso);
  const targetYear = year - years;
  const lastDay = new Date(Date.UTC(targetYear, month, 0)).getUTCDate();
  const clamped = Math.min(day, lastDay);
  return `${String(targetYear).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(clamped).padStart(2, "0")}`;
}

/** Whole years lived at `todayIso`, by calendar comparison rather than subtraction. */
export function ageInYears(birthIso: string, todayIsoValue: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(birthIso) || !/^\d{4}-\d{2}-\d{2}$/.test(todayIsoValue)) return null;
  const birth = parts(birthIso);
  const today = parts(todayIsoValue);
  let age = today.year - birth.year;
  // The birthday has not arrived yet this year, so the last year is not complete.
  if (today.month < birth.month || (today.month === birth.month && today.day < birth.day)) {
    age -= 1;
  }
  return age;
}

/**
 * The selectable window, inclusive at both ends.
 *
 * The earliest day is the picker's floor (twenty years back); the latest is today.
 * The registration rule is stricter than the picker floor — a student must be under
 * nineteen — so the picker deliberately offers a slightly wider window and the
 * validation refuses the top of it with a sentence rather than hiding those days.
 */
export function birthDateWindow(todayIsoValue: string = todayIso()) {
  return { earliest: shiftIsoYears(todayIsoValue, BIRTH_DATE_SPAN_YEARS), latest: todayIsoValue };
}

export function isIsoOnOrAfter(iso: string, floor: string) {
  return iso >= floor;
}

/** The birth-date sentence, or `null`. `todayIsoValue` is injectable for tests. */
export function birthDateRefusal(birthIso: string | null | undefined, todayIsoValue: string = todayIso()): string | null {
  if (!birthIso) return BIRTH_DATE_MESSAGE;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(birthIso)) return BIRTH_DATE_MESSAGE;

  const { earliest, latest } = birthDateWindow(todayIsoValue);
  if (birthIso > latest) return BIRTH_DATE_FUTURE_MESSAGE;
  if (!isIsoOnOrAfter(birthIso, earliest)) return BIRTH_DATE_RANGE_MESSAGE;

  const age = ageInYears(birthIso, todayIsoValue);
  if (age === null) return BIRTH_DATE_MESSAGE;
  if (age >= STUDENT_MAX_AGE_YEARS) return BIRTH_DATE_AGE_MESSAGE;
  return null;
}
