/**
 * Password rules, as one pure module.
 *
 * The same five rules are stated wherever a password is *chosen*: teacher
 * registration, the public password reset, and the signed-in account's own password
 * change. They are checked in the browser so the person sees which requirement is
 * still unmet, and in Zod so a crafted submission cannot skip them, and the two must
 * agree — writing the rules twice is how a field comes to say "acceptable" about a
 * value the server refuses.
 *
 * ## Why ASCII only
 *
 * A password typed on a Persian keyboard can pick up characters that are visually
 * identical to Latin ones but are different code points (Arabic-Indic digits,
 * Persian `ی`/`ک`). Those values are stored and hashed correctly but cannot be typed
 * again from a keyboard that renders the other glyph, so the account is locked out
 * by a password its owner believes they know. Requiring ASCII removes the whole
 * class of problem: the character set is one a keyboard can reproduce, and it is
 * refused with a sentence rather than silently transformed, because quietly
 * rewriting what someone chose for a secret is how a password becomes unknowable.
 *
 * ## What is deliberately absent
 *
 * No upper bound beyond the storage limit, no dictionary or breach check, no
 * rotation policy, and no "cannot contain your name" rule: each would be a claim
 * about strength that the product cannot actually verify, and a rule stated as a
 * strength guarantee but implemented as a character-class count is worse than no
 * rule at all. The length floor, the two character classes, and the ASCII
 * restriction are the parts that can be enforced honestly.
 */

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;

/**
 * Printable ASCII punctuation, which is what "a special character" means here.
 *
 * Stated as an explicit set rather than as `[^a-zA-Z0-9]`: the negation would also
 * accept a space, a Persian letter, and a control character, so a password could
 * satisfy "has a special character" with a space while failing the separate
 * no-space rule — a contradiction the field would then display as one requirement
 * met and another unmet by the same keystroke.
 */
const SPECIAL_CHARACTER = /[!-/:-@[-`{-~]/;

/** Persian numerals, for the bounds stated inside a sentence a person reads. */
function persianNumber(value: number) {
  return String(value).replace(/\d/g, (digit) => "۰۱۲۳۴۵۶۷۸۹"[Number(digit)]);
}

/** One requirement, its rule, and the sentence shown while it is unmet. */
export type PasswordRequirement = {
  key: "length" | "ascii" | "no-space" | "letter" | "digit" | "special";
  /** What the person reads next to the field, and in the refusal. */
  label: string;
  test: (value: string) => boolean;
};

/**
 * The requirements in the order the interface lists them.
 *
 * The character-set rules come before the character-class ones, so a value holding a
 * Persian digit is told its characters are not English rather than that it "needs a
 * digit" while one is plainly visible in the field. Each class is stated separately
 * because the field marks them separately: folding "letter, digit, and symbol" into
 * one line would leave the person unable to tell which of the three is missing.
 *
 * Only the length rule is skipped for an empty value by the status helper below; the
 * rest are tested literally, and the ones that cannot fail on no input (the character
 * sets) are reported as unmet rather than as met, which is what keeps an untouched
 * field from showing two checkmarks before anything has been typed.
 */
export const PASSWORD_REQUIREMENTS: readonly PasswordRequirement[] = [
  { key: "length", label: `حداقل ${persianNumber(PASSWORD_MIN_LENGTH)} نویسه`, test: (value) => value.length >= PASSWORD_MIN_LENGTH },
  { key: "ascii", label: "فقط نویسه‌های انگلیسی؛ حروف و ارقام فارسی یا عربی مجاز نیست", test: (value) => /^[\x20-\x7E]*$/.test(value) },
  { key: "no-space", label: "بدون فاصله", test: (value) => !/\s/.test(value) },
  { key: "letter", label: "حداقل یک حرف انگلیسی (a-z یا A-Z)", test: (value) => /[a-zA-Z]/.test(value) },
  { key: "digit", label: "حداقل یک رقم انگلیسی (0-9)", test: (value) => /[0-9]/.test(value) },
  { key: "special", label: "حداقل یک نویسه‌ی ویژه مانند !@#$%^&*", test: (value) => SPECIAL_CHARACTER.test(value) },
];

/**
 * Every requirement with whether the value currently satisfies it.
 *
 * The state the field renders from. An empty value satisfies *nothing* — the two
 * character-set rules are vacuously true on no input, and marking them with a checkmark
 * in an untouched field would be a claim about a password that has not been typed.
 *
 * A helper rather than a filter written at the call site, because "an empty value meets
 * no requirement" is a rule about this list and belongs beside it.
 */
export function passwordRequirementStatus(value: string) {
  const empty = value.length === 0;
  return PASSWORD_REQUIREMENTS.map((requirement) => ({
    requirement,
    met: !empty && requirement.test(value),
  }));
}

/** The requirement keys still unmet by a value, in the interface's order. */
export function unmetPasswordRequirements(value: string) {
  return passwordRequirementStatus(value)
    .filter((entry) => !entry.met)
    .map((entry) => entry.requirement);
}

/** Whether a value satisfies every rule. An empty value never does. */
export function isAcceptablePassword(value: string) {
  return value.length > 0 && unmetPasswordRequirements(value).length === 0;
}

/**
 * Why a password was refused, as one sentence naming the first unmet rule.
 *
 * The first unmet rule rather than all of them: the field lists every rule and marks
 * the ones already satisfied, so a sentence repeating the whole list would say
 * nothing the field does not already show. Naming the first is what turns the
 * message into the next thing to do.
 */
export function passwordRefusal(value: string): string | null {
  if (value.length === 0) return "گذرواژه را وارد کنید.";
  if (value.length > PASSWORD_MAX_LENGTH) return `گذرواژه نمی‌تواند بیشتر از ${persianNumber(PASSWORD_MAX_LENGTH)} نویسه باشد.`;
  const [unmet] = unmetPasswordRequirements(value);
  if (!unmet) return null;
  return `گذرواژه باید ${unmet.label} داشته باشد.`;
}

/**
 * The rules as verdicts a Zod schema can turn into issues.
 *
 * Beside the pure rules rather than inside each schema, so the three password schemas —
 * teacher registration, public password reset, and the account's own change — cannot
 * drift from the six requirements the field displays.
 *
 * The value's length is deliberately not re-checked here beyond the upper bound. The
 * length floor is one of the six requirements and therefore already reported, and adding
 * a second message for it would tell the person the same thing twice under one field.
 */
export type PasswordRejection = { message: string };

export function passwordRejections(value: string): PasswordRejection[] {
  if (value.length > PASSWORD_MAX_LENGTH) {
    return [{ message: `گذرواژه نمی‌تواند بیشتر از ${persianNumber(PASSWORD_MAX_LENGTH)} نویسه باشد.` }];
  }
  return unmetPasswordRequirements(value).map((requirement) => ({
    message: `گذرواژه باید ${requirement.label} داشته باشد.`,
  }));
}
