import "server-only";

/**
 * Maps domain error messages to user-facing Persian feedback.
 *
 * Domain services throw plain `Error`s with stable English messages. Translating
 * them here keeps the domain layer free of presentation concerns and guarantees
 * that an unmapped failure is reported generically rather than leaking internal
 * detail to the operator.
 */

const DOMAIN_MESSAGES: Record<string, string> = {
  "A record with these unique values already exists.": "رکوردی با این مقادیر تکراری از قبل وجود دارد.",
  // Field-scoped duplicate refusals. These are raised as `FieldConflictError`, so the
  // sentence is rendered under the input the field names rather than as a banner; they
  // are translated here like every other service message so the wording stays in one
  // place and stays Persian.
  "This grade code is already used in this school.": "این کد پایه در این مدرسه قبلاً ثبت شده است؛ کد دیگری انتخاب کنید.",
  "This subject code is already used in this school.": "این کد درس در این مدرسه قبلاً ثبت شده است؛ کد دیگری انتخاب کنید.",
  "This class code is already used in this academic year.": "این کد کلاس در این سال تحصیلی قبلاً ثبت شده است؛ کد دیگری انتخاب کنید.",
  "This academic year code is already used in this school.": "این کد سال تحصیلی قبلاً ثبت شده است.",
  "Academic year range overlaps another year.": "بازه زمانی انتخاب‌شده با سال تحصیلی دیگری هم‌پوشانی دارد.",
  "Academic year end date must be after its start date.": "تاریخ پایان سال تحصیلی باید بعد از تاریخ شروع باشد.",
  "Academic year is not available for classrooms.": "سال تحصیلی انتخاب‌شده برای ساخت کلاس در دسترس نیست.",
  "Academic year not found.": "سال تحصیلی پیدا نشد.",
  "Academic year is not editable.": "این سال تحصیلی قابل ویرایش نیست. فقط سال‌های پیش‌نویس و فعال ویرایش می‌شوند.",
  "A school academic year is defined by the platform calendar and cannot be edited here.":
    "سال تحصیلی مدرسه از تقویم سکو تعیین می‌شود و از این‌جا قابل ویرایش نیست.",
  "A school academic year cannot be deleted. Close it instead, so its records stay readable.":
    "سال تحصیلی مدرسه حذف‌شدنی نیست. برای پایان دادن به آن، سال را ببندید تا سوابقش خواندنی بماند.",
  "An academic year that has already ended cannot be added to a school.":
    "سال تحصیلی‌ای که پایان یافته است را نمی‌توان دوباره به مدرسه اضافه کرد؛ فقط سال‌های جاری و پیش‌رو قابل افزودن‌اند.",
  "This global academic year is not published yet.": "این سال تحصیلی هنوز منتشر نشده است؛ تا انتشار، افزودن آن به مدرسه ممکن نیست.",
  "No global academic year matches this code.": "سال تحصیلی جهانی با این کد پیدا نشد.",
  "Academic year is not deletable.": "این سال تحصیلی قابل حذف نیست. فقط سال‌های پیش‌نویس و فعال حذف می‌شوند.",
  "Academic year has enrollments.": "این سال تحصیلی ثبت‌نام دانش‌آموز دارد و حذف آن سابقه‌ی مدرسه را از بین می‌برد؛ در عوض آن را ببندید.",
  "Academic year has attendance history.": "برای این سال تحصیلی حضور و غیاب ثبت شده است و حذف آن سابقه‌ی مدرسه را از بین می‌برد؛ در عوض آن را ببندید.",
  "Academic year is used by classrooms.": "این سال تحصیلی کلاس دارد؛ ابتدا کلاس‌های آن را حذف یا به سال دیگری منتقل کنید.",
  "Academic year is used by the timetable.": "این سال تحصیلی در برنامه هفتگی استفاده شده است؛ ابتدا آن ساعت‌ها را از برنامه بردارید.",
  "Academic year has class activities.": "این سال تحصیلی فعالیت کلاسی دارد؛ حذف آن این سابقه را از بین می‌برد.",
  "Academic year has teacher weekly hours.": "برای دبیران این سال تحصیلی ساعت موظفی ثبت شده است؛ ابتدا آن‌ها را حذف کنید.",
  "Academic year changed concurrently.": "این سال تحصیلی همزمان تغییر کرده است. صفحه را دوباره بارگذاری کنید.",
  "Academic year status changed concurrently.": "وضعیت این سال تحصیلی همزمان تغییر کرده است. صفحه را دوباره بارگذاری کنید.",
  "Another academic year is already active.": "سال تحصیلی دیگری از قبل فعال است. ابتدا آن را ببندید، سپس این سال را فعال کنید.",
  "Active enrollment not found.": "ثبت‌نام فعالی برای این دانش‌آموز پیدا نشد.",
  "Archived guardians cannot be linked.": "ولی بایگانی‌شده را نمی‌توان به دانش‌آموز متصل کرد.",
  "Attendance includes a student outside the effective classroom roster.": "فهرست حضور شامل دانش‌آموزی خارج از ترکیب مؤثر کلاس است.",
  "Attendance session could not be created.": "ایجاد جلسه‌ی حضور و غیاب انجام نشد.",
  "Attendance student is not in the effective roster.": "دانش‌آموز انتخاب‌شده در ترکیب مؤثر این کلاس نیست.",
  "Classroom is not available for teacher assignment.": "کلاس انتخاب‌شده برای تخصیص دبیر در دسترس نیست.",
  "Classroom not found.": "کلاس پیدا نشد.",
  "Classroom still has enrolled students.": "این کلاس دانش‌آموز ثبت‌نام‌شده دارد؛ ابتدا ثبت‌نام آن‌ها را ببندید یا کلاس را به پایه‌ی دیگری منتقل کنید.",
  "Classroom has attendance history.": "برای این کلاس حضور و غیاب ثبت شده است و حذف آن سابقه‌ی مدرسه را از بین می‌برد؛ در عوض کلاس را بایگانی کنید.",
  "Classroom is not available in this academic year.": "این کلاس در سال تحصیلی انتخاب‌شده در دسترس نیست.",
  "Classroom is not available.": "کلاس انتخاب‌شده در دسترس نیست.",
  "Enrollment dates must fit within the academic year.": "تاریخ‌های ثبت‌نام باید داخل بازه‌ی سال تحصیلی باشد.",
  "Enrollment dates overlap an existing enrollment.": "این بازه با یک ثبت‌نام قبلی هم‌پوشانی دارد.",
  "Enrollment end date must be after its start date.": "تاریخ پایان ثبت‌نام باید بعد از تاریخ شروع آن باشد.",
  "Grade is not available for classrooms.": "پایه‌ی انتخاب‌شده برای ساخت کلاس در دسترس نیست.",
  "Grade not found.": "پایه پیدا نشد.",
  "Grade is used by classrooms.": "این پایه در کلاس‌ها استفاده شده است و تا زمانی که کلاسی روی آن ساخته شده باشد قابل حذف نیست؛ ابتدا کلاس‌های این پایه را حذف یا به پایه‌ی دیگری منتقل کنید.",
  "Guardian mobile must be a valid Iranian mobile number.": "شماره همراه ولی باید یک شماره‌ی همراه معتبر ایران باشد.",
  "Guardian not found.": "ولی پیدا نشد.",
  "Guardian relationship not found.": "ارتباط ولی و دانش‌آموز پیدا نشد.",
  "National ID must contain 10 digits.": "کد ملی باید ۱۰ رقم باشد.",
  "This student number is already used.": "این کد دانش‌آموزی از قبل برای دانش‌آموزی دیگر ثبت شده است؛ حتی در مدرسه‌ای دیگر.",
  "This national ID is already registered.": "این کد ملی از قبل برای دانش‌آموزی دیگر ثبت شده است؛ حتی در مدرسه‌ای دیگر.",
  "Only an active academic year is available for enrollment.": "برای ثبت‌نام، فقط سال تحصیلی فعال در دسترس است.",
  "School is not operational.": "مدرسه در وضعیت عملیاتی نیست.",
  // Classroom activities
  "Activity not found.": "فعالیت پیدا نشد.",
  "Activity can only be changed by its creator or a School Admin.": "فقط ثبت‌کننده‌ی فعالیت یا مدیر مدرسه می‌تواند آن را تغییر دهد.",
  "Archived activities cannot be changed.": "فعالیت بایگانی‌شده قابل تغییر نیست؛ ابتدا آن را بازگردانید.",
  "An activity cannot be moved to another classroom.": "فعالیت را نمی‌توان به کلاس دیگری منتقل کرد.",
  "Only a School Admin may change notification settings.": "تغییر تنظیمات اطلاع‌رسانی فقط با مدیر مدرسه است.",
  "Activity outcome not found.": "نتیجه‌ی این دانش‌آموز برای فعالیت پیدا نشد.",
  "Student is not in the activity's classroom on its date.": "این دانش‌آموز در تاریخ فعالیت در کلاس آن نبوده است.",
  // Platform school administration
  "A school with this code already exists.": "مدرسه‌ای با این کد از قبل ثبت شده است؛ کد دیگری انتخاب کنید.",
  "A school with these unique values already exists.": "مدرسه‌ای با این مشخصات از قبل ثبت شده است.",
  "School not found.": "مدرسه پیدا نشد.",
  // Global academic years (platform)
  "A global academic year with this code already exists.": "سال تحصیلی جهانی با این کد از قبل ثبت شده است؛ کد دیگری انتخاب کنید.",
  "A global academic year with these unique values already exists.": "سال تحصیلی جهانی با این مشخصات از قبل ثبت شده است.",
  "Global academic year range overlaps another year.": "بازه‌ی انتخاب‌شده با سال تحصیلی جهانی دیگری هم‌پوشانی دارد.",
  "Published academic year dates cannot be changed.": "تاریخ‌های سال تحصیلی منتشرشده قابل تغییر نیستند؛ فقط عنوان آن اصلاح می‌شود.",
  "School status changed concurrently.": "وضعیت مدرسه هم‌زمان تغییر کرده است. صفحه را دوباره بارگذاری کنید.",
  "No account exists for this mobile number.": "حسابی با این شماره همراه وجود ندارد؛ ابتدا حساب ساخته شود.",
  "This person already belongs to this school.": "این شخص از قبل عضو این مدرسه است.",
  "Selected classroom is not available for this account.": "کلاس انتخاب‌شده برای این حساب در دسترس نیست.",
  // Platform administration (ADR-003, ADR-064)
  "This account belongs to a school and cannot hold platform access. Remove the school membership first.":
    "این حساب عضو یک مدرسه است و نمی‌تواند دسترسی مدیریت سکو داشته باشد. ابتدا عضویت مدرسه را لغو کنید.",
  "This account is a Platform Admin and cannot belong to a school.":
    "این حساب مدیر سکو است و نمی‌تواند عضو مدرسه باشد.",
  "This account is already a Platform Admin.": "این حساب از قبل مدیر سکو است.",
  "Platform Admin not found.": "مدیر سکوی موردنظر پیدا نشد.",
  "A Platform Admin cannot revoke their own platform access.":
    "مدیر سکو نمی‌تواند دسترسی مدیریت سکوی خودش را لغو کند.",
  "This user still belongs to a school. Remove their membership from the school's page first.":
    "این کاربر هنوز عضو یک مدرسه است. ابتدا عضویت او را از صفحه‌ی همان مدرسه حذف کنید.",
  "This account has been used and cannot be deleted. Its records must stay attributable.":
    "این حساب سابقه دارد و حذف نمی‌شود؛ سوابق باید به صاحب خود نسبت داده‌شده بمانند.",
  "SMS recipients require a guardian mobile.": "برای دریافت پیامک، ثبت شماره همراه ولی لازم است.",
  "Student is not available for enrollment.": "دانش‌آموز انتخاب‌شده برای ثبت‌نام در دسترس نیست.",
  "Student not found.": "دانش‌آموز پیدا نشد.",
  "This student is already enrolled in this academic year.": "این دانش‌آموز در همین سال تحصیلی ثبت‌نام فعال دارد؛ برای مشاهده‌ی پرونده‌ی موجود، آن را باز کنید.",
  "This student has an active enrollment at another school in this academic year.": "این دانش‌آموز در همین سال تحصیلی در مدرسه‌ی دیگری ثبت‌نام فعال دارد. تا زمانی که آن مدرسه ثبت‌نام را با دلیل «انتقال» نبندد، ثبت‌نام در این مدرسه ممکن نیست.",
  "This student already has an active enrollment in this academic year.": "این دانش‌آموز در همین سال تحصیلی ثبت‌نام فعال دارد؛ برای مشاهده‌ی پرونده‌ی موجود، آن را باز کنید.",
  "The national ID and student number belong to different students.": "کد ملی و کد دانش‌آموزی به دو دانش‌آموز متفاوت تعلق دارند. برای جلوگیری از ادغام نادرست، ثبت‌نام متوقف شد؛ اطلاعات را اصلاح کنید.",
  "Student identity details are required for a new student.": "برای دانش‌آموز جدید، مشخصات هویتی الزامی است.",
  "Student or guardian not found.": "دانش‌آموز یا ولی پیدا نشد.",
  "Subject not found.": "درس پیدا نشد.",
  "Subject is used by the timetable.": "این درس در برنامه هفتگی استفاده شده است و تا زمانی که در برنامه‌ی کلاسی باشد قابل حذف نیست؛ ابتدا آن ساعت‌ها را از برنامه هفتگی بردارید.",
  "Teacher assignment dates must fit within the academic year.": "تاریخ‌های تخصیص دبیر باید داخل بازه‌ی سال تحصیلی باشد.",
  "Teacher is already assigned to this classroom and subject.": "این دبیر قبلاً به همین کلاس و درس تخصیص یافته است.",
  "Teacher is not assigned to this classroom for this date.": "این دبیر برای تاریخ انتخاب‌شده به کلاس تخصیص نیافته است.",
  "Teacher is not assigned to this classroom.": "این دبیر به این کلاس تخصیص نیافته است.",
  "Teacher membership not found.": "عضویت دبیر پیدا نشد.",
  "Teachers can only submit attendance for today.": "دبیران فقط می‌توانند حضور و غیاب امروز را ثبت کنند.",
  "Transfer must start after the previous enrollment.": "شروع انتقال باید بعد از ثبت‌نام قبلی باشد.",
  "User not found.": "کاربر پیدا نشد.",
  "A School Admin cannot change their own membership status.": "مدیر مدرسه نمی‌تواند وضعیت عضویت خود را تغییر دهد.",
  "A teacher with this mobile number already belongs to this school.": "دبیری با این شماره همراه از قبل در این مدرسه ثبت شده است.",
  "An activated teacher's mobile number cannot be changed.": "شماره همراه دبیری که حسابش فعال شده قابل تغییر نیست.",
  "This is already the teacher's mobile number.": "این همان شماره همراه فعلی دبیر است.",
  "This mobile number already belongs to another account.": "این شماره همراه از قبل به حساب دیگری تعلق دارد.",
  "The teacher's mobile number could not be updated.": "تغییر شماره همراه دبیر انجام نشد.",
  "A code was sent recently. Try again in": "کد تأیید به‌تازگی ارسال شده است. کمی بعد دوباره تلاش کنید.",
  "No OTP provider is configured, so codes cannot be issued.": "سامانه‌ی ارسال کد تأیید در دسترس نیست.",
  "OTP_PROVIDER=development is refused in production: it issues a fixed, publicly known code.": "این تنظیم در محیط عملیاتی مجاز نیست.",
  "OTP_PROVIDER=sms is reserved but no SMS provider is implemented yet.": "ارسال پیامک هنوز راه‌اندازی نشده است.",
  "The mobile number is not a valid Iranian mobile number.": "شماره همراه واردشده معتبر نیست.",
  "The verification code could not be sent.": "ارسال کد تأیید انجام نشد. لطفاً دوباره تلاش کنید.",
  "The verification code is invalid or has expired.": "کد تأیید نامعتبر است یا منقضی شده است.",
  "This code is invalid or has expired.": "کد تأیید نامعتبر است یا منقضی شده است.",
  "Too many codes were requested for this number. Try again later.": "تعداد درخواست کد برای این شماره زیاد بوده است. کمی بعد دوباره تلاش کنید.",
  "An activated teacher cannot be invited again.": "این دبیر حساب خود را فعال کرده و نمی‌توان دوباره برای او دعوت فرستاد.",
  "Personnel code is already in use at this school.": "این کد پرسنلی در این مدرسه قبلاً استفاده شده است.",
  "School membership is not active.": "عضویت این کاربر در مدرسه فعال نیست.",
  // Teacher registration
  "A registered teacher cannot be deleted here. Deactivate them instead.": "دبیری که ثبت‌نام کرده را نمی‌توان حذف کرد؛ به‌جای آن دسترسی او را غیرفعال کنید.",
  "A registered teacher's mobile number cannot be changed here.": "شماره همراه دبیری که ثبت‌نام کرده از این‌جا قابل تغییر نیست.",
  "No school has authorized this mobile number.": "هیچ مدرسه‌ای این شماره همراه را مجاز نکرده است.",
  "Registration could not be completed.": "تکمیل ثبت‌نام انجام نشد.",
  "This mobile number is already registered at this school.": "این شماره همراه قبلاً برای این مدرسه ثبت شده است.",
  "This registration can no longer be changed.": "این ثبت دیگر قابل تغییر نیست؛ می‌توانید آن را حذف کنید.",
  "This registration changed while it was being deleted.": "وضعیت این ثبت همزمان تغییر کرد و حذف انجام نشد. صفحه را دوباره بارگذاری کنید.",
  "This teacher has not registered yet.": "این دبیر هنوز ثبت‌نام نکرده است.",
  "Teacher status changed concurrently. Reload the page and try again.": "وضعیت این دبیر همزمان تغییر کرده است. صفحه را دوباره بارگذاری کنید.",
  "This is already the registered mobile number.": "این همان شماره همراه ثبت‌شده است.",
  "Teacher registration not found.": "ثبت‌نام دبیر پیدا نشد.",
  "Teacher profile not found.": "پرونده‌ی دبیر پیدا نشد.",
  "Training or configuration data is invalid.": "اطلاعات واردشده معتبر نیست.",
  "Teachers cannot record attendance for a future date.": "دبیران فقط می‌توانند حضور و غیاب امروز را ثبت کنند.",
  // Account settings
  "The current password is incorrect.": "گذرواژه‌ی فعلی درست نیست.",
  "This account has no password credential.": "این حساب گذرواژه ندارد؛ برای تعیین گذرواژه با مدیر مدرسه تماس بگیرید.",
  "The new password is too short.": "گذرواژه‌ی تازه باید حداقل ۸ نویسه باشد.",
};

const TRUNCATION = 300;

function transitionMessage(raw: string) {
  if (raw.startsWith("Invalid academic year transition")) return "این تغییر وضعیت برای سال تحصیلی مجاز نیست.";
  if (raw.startsWith("Invalid school status transition")) return "این تغییر وضعیت برای مدرسه مجاز نیست.";
  if (raw.startsWith("Invalid teacher status transition")) return "این تغییر وضعیت برای دبیر مجاز نیست. صفحه را دوباره بارگذاری کنید.";
  return null;
}

/**
 * The already-active-year refusal, which embeds the name of the year in the way.
 *
 * Matched by prefix because the sentence carries a value the administrator needs, and a
 * fixed entry could not. The name is taken verbatim from the database, which is the
 * school's own text rather than anything a request supplied, so passing it through is
 * showing the operator their own data and not a leak.
 */
/**
 * The bulk-marking refusal, which embeds the students who failed the eligibility rule.
 *
 * Matched by prefix because the sentence carries names the caller needs, and a fixed entry
 * could not. The names are read from the school's own enrollment rows rather than supplied
 * by the request, so passing them through is showing the operator their own data.
 */
function ineligibleStudentMessage(raw: string) {
  const prefix = "This student is not enrolled in the activity's classroom on its date: ";
  if (!raw.startsWith(prefix)) return null;
  const names = raw.slice(prefix.length).trim();
  return names
    ? `این دانش‌آموزان در تاریخ فعالیت در این کلاس نبوده‌اند: ${names}`
    : "برخی دانش‌آموزان انتخاب‌شده در تاریخ فعالیت عضو این کلاس نبوده‌اند.";
}

function activeYearMessage(raw: string) {
  const prefix = "Another academic year is already active: ";
  if (!raw.startsWith(prefix)) return null;
  const name = raw.slice(prefix.length).trim();
  return name
    ? `«${name}» از قبل فعال است. ابتدا آن را ببندید، سپس این سال را فعال کنید.`
    : "سال تحصیلی دیگری از قبل فعال است. ابتدا آن را ببندید، سپس این سال را فعال کنید.";
}

/**
 * OTP refusals that carry a retry hint, so the operator learns how long to wait.
 * These embed a computed number, so they are matched by prefix rather than exactly.
 */
function otpThrottleMessage(raw: string) {
  if (raw.startsWith("A code was sent recently.")) return "کد تأیید به‌تازگی ارسال شده است. کمی بعد دوباره تلاش کنید.";
  if (raw.startsWith("Too many codes were requested")) return "تعداد درخواست کد برای این شماره زیاد بوده است. کمی بعد دوباره تلاش کنید.";
  return null;
}

/**
 * Whether a message is already the operator's sentence.
 *
 * Two conventions meet here. Services that speak about records which exist only
 * inside this application raise English messages and let this module translate
 * them, so one place decides the wording. The scheduling and attendance services —
 * where a refusal is about the admin's own timetable, bell times, and operating
 * week — write the sentence directly, because a message like "the school does not
 * operate on this day" is a statement about this school's configuration and
 * translating it through an English key would be a longer route to the same words,
 * with a second place for the two to disagree.
 *
 * Those already-Persian messages are passed through rather than collapsed to the
 * generic failure: the alternative is a refusal the operator cannot act on, which
 * is exactly what these sentences exist to prevent. A message that has been
 * *translated* is safe to show because it was written for a reader, and an
 * untranslated internal one still falls through to the generic sentence below —
 * so this widens what is legible without widening what leaks.
 */
function isOperatorMessage(raw: string) {
  // Arabic and Persian both live in the Arabic script block; either is enough to
  // say the sender wrote this for a person rather than for a log.
  return /[؀-ۿ]/.test(raw);
}

/**
 * Returns a safe Persian message. Unknown failures deliberately collapse to a
 * generic sentence; the original is logged server-side by the caller.
 */
export function toUserMessage(error: unknown): { message: string; known: boolean } {
  if (!(error instanceof Error)) return { message: "خطای غیرمنتظره در انجام عملیات رخ داد.", known: false };

  const exact = DOMAIN_MESSAGES[error.message];
  if (exact) return { message: exact, known: true };

  const transition = transitionMessage(error.message);
  if (transition) return { message: transition, known: true };

  const activeYear = activeYearMessage(error.message);
  if (activeYear) return { message: activeYear, known: true };

  const ineligible = ineligibleStudentMessage(error.message);
  if (ineligible) return { message: ineligible, known: true };

  const throttle = otpThrottleMessage(error.message);
  if (throttle) return { message: throttle, known: true };

  const message = error.message.trim();
  if (isOperatorMessage(message)) return { message, known: true };

  return { message: "انجام این عملیات ممکن نشد. لطفاً دوباره تلاش کنید.", known: false };
}

/**
 * A failure, reduced to what is safe to write to a log.
 *
 * `DrizzleQueryError` is the reason this is not just `error.message`: its message is
 * `Failed query: … params: …`, and the params are the row being written. A failed insert on
 * the notification outbox therefore carried the message body and the guardian's number into
 * the log — truncated to 300 characters, which shortens them without removing them.
 *
 * So a postgres-shaped error is reported by its SQLSTATE, constraint, and table instead, none
 * of which carry a value. Everything else keeps its message, because a domain refusal like
 * "School is not operational." is the useful part and has no parameters in it.
 */
export function safeLogMessage(error: unknown) {
  const postgres = postgresDetail(error);
  if (postgres) return postgres;

  if (error instanceof Error) return stripQueryParams(`${error.name}: ${error.message}`).slice(0, TRUNCATION);
  return stripQueryParams(String(error)).slice(0, TRUNCATION);
}

/** The driver's own fields, from the error or a wrapped cause. */
type PostgresError = { code?: string; constraint?: string; table?: string; name?: string };

function postgresDetail(error: unknown): string | null {
  const cases: PostgresError[] = [];
  for (let current: unknown = error, depth = 0; current && depth < 4; depth += 1) {
    const candidate = current as PostgresError & { cause?: unknown };
    cases.push(candidate);
    current = candidate.cause;
  }

  for (const candidate of cases) {
    // `23505`, `23503`, `23514`, `42703` … a constraint or syntax failure. The fields below
    // identify which rule was broken without quoting a row.
    if (typeof candidate.code === "string" && /^[0-9A-Z]{5}$/.test(candidate.code)) {
      const parts = [`${candidate.name ?? "PostgresError"} ${candidate.code}`];
      if (candidate.constraint) parts.push(`constraint=${candidate.constraint}`);
      if (candidate.table) parts.push(`table=${candidate.table}`);
      return parts.join(" ");
    }
  }
  return null;
}

/**
 * Removes the `params: …` tail Drizzle appends to a query error.
 *
 * A second belt beside the check above, for a driver error whose code is missing but whose
 * message still carries the bound values.
 */
function stripQueryParams(message: string) {
  const marker = message.indexOf("params: ");
  return marker === -1 ? message : `${message.slice(0, marker).trimEnd()} [params omitted]`;
}
