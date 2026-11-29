/**
 * The rules a class, grade, or subject code and capacity must satisfy before they are
 * sent anywhere.
 *
 * These are pure functions rather than only schema rules because both sides need the
 * same answer. The schema decides whether the server accepts a write; the form decides
 * whether to light up an input and disable its own submit button before the round trip.
 * Writing the rule twice — once in Zod and once in a component — is how the two come to
 * disagree, so the wording and the bounds live here and both callers read them.
 *
 * Nothing here decides authorization or tenancy: a duplicate is only ever detected
 * against the records the caller was already allowed to read.
 */
import { toAsciiDigits } from "@/lib/digits";

/**
 * How large a class may be declared.
 *
 * `1` is the database's own floor — `classrooms_capacity_check` refuses a capacity of
 * zero or less, because a class that holds no one is not a class with a small capacity,
 * it is a mistake. The ceiling is the bound the product already committed to when the
 * column was introduced; it is kept rather than tightened, because a school with a
 * genuinely large lecture group must not be refused by a limit invented here, and it is
 * kept rather than removed because an unbounded capacity is a typo away from an
 * integer that means nothing.
 */
export const MIN_CLASSROOM_CAPACITY = 1;
export const MAX_CLASSROOM_CAPACITY = 1000;

/** Values a capacity input means "nothing recorded" with, which is a legal state. */
const blankCapacity = /^\s*$/;

/**
 * Why a typed capacity is not acceptable, or null when it is.
 *
 * The message names the bound it failed rather than saying "invalid", because the
 * administrator is the one who has to correct it and the field is a number they chose.
 * Blank and absent are accepted: the column is nullable and a school that has not
 * decided a room's capacity yet is not making a mistake.
 */
/**
 * A bound as it is written inside a Persian sentence.
 *
 * The product renders every number it shows to a person in Persian digits, and these
 * bounds appear inside sentences rather than beside a figure, so they are converted here
 * rather than left as the Latin numerals the language would spell differently. Exported
 * because the schemas state the same two bounds and must say them the same way.
 */
export function persianNumber(value: number) {
  return String(value).replace(/\d/g, (digit) => "۰۱۲۳۴۵۶۷۸۹"[Number(digit)]);
}

export function classroomCapacityError(raw: string | null | undefined): string | null {
  const text = typeof raw === "string" ? raw : "";
  if (blankCapacity.test(text)) return null;
  // Grouping separators are stripped rather than treated as content: a capacity typed
  // as a grouped number is still that number. Both the Latin comma, the Arabic comma,
  // the Arabic decimal separator, and the Arabic thousands separator are covered,
  // because which one a keyboard produces depends on the layout it is set to.
  const ascii = toAsciiDigits(text).replace(/[٫٬،,\s]/g, "");
  if (!/^[+-]?\d+$/.test(ascii)) return "ظرفیت کلاس باید یک عدد درست باشد.";
  const value = Number(ascii);
  if (value < MIN_CLASSROOM_CAPACITY) {
    return `ظرفیت کلاس نمی‌تواند ${value === 0 ? "صفر" : "منفی"} باشد؛ حداقل ${persianNumber(MIN_CLASSROOM_CAPACITY)} نفر.`;
  }
  if (value > MAX_CLASSROOM_CAPACITY) return `ظرفیت کلاس نمی‌تواند بیشتر از ${persianNumber(MAX_CLASSROOM_CAPACITY)} نفر باشد.`;
  return null;
}

/**
 * Whether a code is already held by a record other than the one being edited.
 *
 * The comparison is trimmed and exact, which is the rule the database enforces: the
 * unique index is case-sensitive, so "A" and "a" are two codes to Postgres and a check
 * that folded their case would refuse a value the school is allowed to store. Being
 * stricter here than the storage would be worse than a near-miss the server can still
 * catch, because it makes the form refuse something the database would accept.
 *
 * The record being edited is excluded by id, which is what makes re-saving a form
 * without touching the code an ordinary no-op rather than a duplicate error.
 */
export function findDuplicateCode<T extends { id: string; code: string }>(
  records: readonly T[],
  code: string,
  excludeId?: string | null,
): T | null {
  const candidate = code.trim();
  if (candidate.length === 0) return null;
  return records.find((record) => record.code.trim() === candidate && record.id !== excludeId) ?? null;
}

/** What the administrator is told when a code is taken, naming the record that holds it. */
export function duplicateCodeMessage(record: { code: string; name: string }, label: string) {
  return `این کد برای ${label} «${record.name}» ثبت شده است؛ کد دیگری انتخاب کنید.`;
}
