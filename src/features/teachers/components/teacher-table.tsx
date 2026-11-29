"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useTransition } from "react";

import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/field";
import { Panel, SectionHeading } from "@/components/ui/panel";
import { SearchPicker } from "@/components/ui/search-picker";
import { formatPersianDateShort } from "@/lib/date";
import { toPersianDigits } from "@/lib/jalali";

import type { TeacherListRow } from "../queries";
import { TEACHER_DISPLAY_STATUS_LABELS, TEACHER_DISPLAY_STATUS_TONES } from "../status";
import { TeacherRowActions } from "./teacher-row-actions";
import { BulkAddMobileDialog } from "./teacher-mobile-dialogs";

type SortField = "name" | "mobile" | "status" | "verification" | "personnel";
type Direction = "asc" | "desc";

/**
 * Digits render in Persian and group as `0912 345 6789`, while the value stays
 * `dir="ltr"` so the number reads left-to-right the way a phone number does.
 */
function formatMobileForDisplay(mobile: string | null) {
  if (!mobile) return null;
  const groups = [mobile.slice(0, 4), mobile.slice(4, 7), mobile.slice(7)].filter((part) => part.length > 0);
  return groups.map((part) => toPersianDigits(part)).join(" ");
}

const VERIFICATION_LABELS: Record<string, string> = {
  true: "تأییدشده",
  false: "تأییدنشده",
  none: "—",
};

const VERIFICATION_TONES: Record<string, "success" | "warning" | "neutral"> = {
  true: "success",
  false: "warning",
  none: "neutral",
};

type TeacherTableProps = {
  rows: TeacherListRow[];
  total: number;
  page: number;
  pageSize: number;
  name?: string;
  mobile?: string;
  personnelCode?: string;
  status?: string;
  sort?: SortField;
  dir?: Direction;
  /** The year hours are recorded against, or null when the school has none. */
  activeAcademicYearId: string | null;
  activeAcademicYearName: string | null;
};

/**
 * Teachers data table.
 *
 * A row is anchored on the authorized mobile number, so it exists before the
 * person registers; the name and status fill in once they do. Each column owns the
 * filter for the field it shows, and every control writes to the URL, so filtering
 * is a soft navigation, is shareable, and always returns to the first page.
 */
export function TeacherTable({
  rows,
  total,
  page,
  pageSize,
  name = "",
  mobile = "",
  personnelCode = "",
  status,
  sort = "name",
  dir = "asc",
  activeAcademicYearId,
  activeAcademicYearName,
}: TeacherTableProps) {
  const router = useRouter();
  const pathname = usePathname();
  const currentParams = useSearchParams();
  const [isPending, startTransition] = useTransition();
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const hasFilters = Boolean(name || mobile || personnelCode || status);

  function updateParams(changes: Record<string, string | null>) {
    const params = new URLSearchParams(currentParams.toString());
    for (const [key, value] of Object.entries(changes)) {
      if (value) params.set(key, value);
      else params.delete(key);
    }
    params.delete("page");
    startTransition(() => router.replace(`${pathname}${params.size ? `?${params.toString()}` : ""}`, { scroll: false }));
  }

  function sortBy(field: SortField) {
    updateParams({ sort: field, dir: sort === field && dir === "asc" ? "desc" : "asc" });
  }

  const previous = new URLSearchParams(currentParams.toString());
  previous.set("page", String(Math.max(1, page - 1)));
  const next = new URLSearchParams(currentParams.toString());
  next.set("page", String(Math.min(pageCount, page + 1)));

  return (
    <div className="space-y-3">
      {/* Filters sit in their own panel above the table, as they do on the classes page:
          a school narrows the list and then reads it, and the two are separate acts. The
          counts and the add controls live in the table's own header, because they belong
          to the list rather than to the question being asked of it. */}
      <Panel className="p-3 sm:p-4">
        <TeacherFilters
          name={name}
          mobile={mobile}
          personnelCode={personnelCode}
          status={status}
          onSubmit={(changes) => updateParams(changes)}
          hasFilters={hasFilters}
          onClear={() => updateParams({ name: null, mobile: null, personnelCode: null, status: null })}
        />
      </Panel>

      <Panel className="overflow-hidden p-0">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border p-4 sm:p-5">
          <div className="flex items-center gap-3">
            <p className="text-sm font-black text-primary">فهرست دبیران</p>
            {isPending ? <span className="text-xs font-bold text-secondary" role="status">در حال به‌روزرسانی…</span> : null}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <span className="rounded-full bg-sage px-3 py-1.5 text-xs font-bold text-primary" aria-live="polite">{total} دبیر</span>
            {/* The page's one primary action. It is the only way to authorize numbers,
                because authorizing them is a batch act: a school onboards its staff from
                a list, and a form that took one number at a time was a second, worse
                route to the same decision rather than a simpler one. The dialog collects
                the batch and reports what happened to each entry, so a single number is
                still one paste. */}
            <BulkAddMobileDialog />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[60rem] border-collapse text-start text-sm" dir="rtl">
            <caption className="sr-only">فهرست شماره‌های همراه ثبت‌شده، وضعیت ثبت‌نام و تأیید شماره</caption>
            <thead className="bg-sage/50 text-xs text-muted">
              {/* Every column is end-aligned, header and cell alike. In RTL that is the
                  right edge — the side a Persian reader starts from — so the columns line
                  up on the axis the eye travels down, and a value and its heading can
                  never disagree about which edge they belong to. The one exception is the
                  actions column, whose cells hold the menu trigger. */}
              <tr>
                <HeaderCell label="دبیر" sortField="name" sort={sort} dir={dir} onSort={sortBy} align="end" />
                <HeaderCell label="شماره همراه" sortField="mobile" sort={sort} dir={dir} onSort={sortBy} align="end" />
                <HeaderCell label="کد پرسنلی" sortField="personnel" sort={sort} dir={dir} onSort={sortBy} align="end" />
                <HeaderCell label="ساعت موظفی" sortField="personnel" sort={sort} dir={dir} onSort={sortBy} hideSort align="end" />
                <HeaderCell label="وضعیت" sortField="status" sort={sort} dir={dir} onSort={sortBy} align="end" />
                <HeaderCell label="تأیید شماره همراه" sortField="verification" sort={sort} dir={dir} onSort={sortBy} hideSort align="end" />
                <th scope="col" className="px-5 py-3 text-end align-top font-bold"><span className="sr-only">عملیات</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map((teacher) => {
                const verification = teacher.mobileVerified === null ? "none" : teacher.mobileVerified ? "true" : "false";
                return (
                  <tr key={teacher.registrationId} className="transition-colors hover:bg-sage/30">
                    <th scope="row" className="px-5 py-3 text-end">
                      {teacher.firstName && teacher.lastName ? (
                        <Link href={`/teachers/${teacher.registrationId}`} className="text-sm font-black text-primary hover:text-secondary">
                          {teacher.firstName} {teacher.lastName}
                        </Link>
                      ) : (
                        // Before registration there is no name: the school authorized a
                        // number, and the person has not identified themselves yet.
                        <Link href={`/teachers/${teacher.registrationId}`} className="text-xs text-muted hover:text-primary">در انتظار ثبت‌نام</Link>
                      )}
                    </th>
                    <td className="px-4 py-3 text-end text-xs">
                      <span dir="ltr" className="inline-block font-bold tabular-nums text-primary">{formatMobileForDisplay(teacher.phoneNumber)}</span>
                    </td>
                    <td className="px-4 py-3 text-end text-xs text-muted"><span dir="ltr" className="inline-block">{teacher.personnelCode ?? "—"}</span></td>
                    <td className="px-4 py-3 text-end">
                      {teacher.requiredWeeklyHours === null ? (
                        // Missing and zero read the same to the rule, so they read the
                        // same here: both mean the school has not said what the
                        // teacher owes, which is what blocks scheduling.
                        <Badge tone="warning">تعیین نشده</Badge>
                      ) : (
                        <span className="text-xs font-bold tabular-nums text-primary">{toPersianDigits(String(teacher.requiredWeeklyHours))} ساعت</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-end">
                      <Badge tone={TEACHER_DISPLAY_STATUS_TONES[teacher.displayStatus]}>{TEACHER_DISPLAY_STATUS_LABELS[teacher.displayStatus]}</Badge>
                      {teacher.registeredAt ? <span className="mt-1 block text-[11px] text-muted/80">ثبت‌نام {formatPersianDateShort(toIsoDate(teacher.registeredAt))}</span> : null}
                    </td>
                    <td className="px-4 py-3 text-end">
                      <Badge tone={VERIFICATION_TONES[verification]}>{VERIFICATION_LABELS[verification]}</Badge>
                    </td>
                    <td className="px-5 py-2 text-end">
                      <TeacherRowActions
                        registrationId={teacher.registrationId}
                        teacherName={teacher.firstName && teacher.lastName ? `${teacher.firstName} ${teacher.lastName}` : teacher.phoneNumber}
                        phoneNumber={teacher.phoneNumber}
                        statusAction={teacher.statusAction}
                        rejectionAction={teacher.rejectionAction}
                        canEditMobile={teacher.canEditMobile}
                        canDeleteRegistration={teacher.canDeleteRegistration}
                        hasActiveAcademicYear={activeAcademicYearId !== null}
                        activeAcademicYearName={activeAcademicYearName}
                      />
                    </td>
                  </tr>
                );
              })}
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="p-6">
                    <SectionHeading
                      title={hasFilters ? "دبیری با این فیلترها پیدا نشد" : "هنوز دبیری ثبت نشده است"}
                      description={hasFilters
                        ? "هیچ دبیری با فیلترهای انتخاب‌شده هم‌خوان نیست. آن‌ها را پاک کنید یا تغییر دهید."
                        : "برای دعوت دبیران، شماره همراه آن‌ها را از دکمه‌های بالا ثبت کنید."}
                    />
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-5 py-3 text-xs text-muted">
          <span>نمایش {rows.length} از {total} دبیر</span>
          {pageCount > 1 ? (
            <div className="flex gap-1">
              <Link href={`?${previous}`} className="flex size-8 items-center justify-center rounded-lg bg-sage font-bold text-primary" aria-label="صفحه قبل">›</Link>
              <span className="flex size-8 items-center justify-center rounded-lg bg-primary font-bold text-white" aria-current="page">{page}</span>
              <Link href={`?${next}`} className="flex size-8 items-center justify-center rounded-lg hover:bg-sage" aria-label="صفحه بعد">‹</Link>
            </div>
          ) : null}
        </div>
      </Panel>
    </div>
  );
}

/**
 * The teacher table's filters, one per column.
 *
 * The same controls the classes table uses — a debounced text field per text column and
 * a `SearchPicker` for the one that is a fixed list — laid out in the same bar, so the
 * two managers are read the same way. They were inside the header cells before, which
 * made every row's height follow the tallest filter and left the sort buttons competing
 * with an input directly beneath them.
 *
 * Every value lives in the URL, so a filtered list is a link, and `router.replace` is
 * what keeps the back button leaving the page rather than unwinding the term a character
 * at a time.
 */
function TeacherFilters({
  name,
  mobile,
  personnelCode,
  status,
  onSubmit,
  onClear,
  hasFilters,
}: {
  name: string;
  mobile: string;
  personnelCode: string;
  status?: string;
  onSubmit: (changes: Record<string, string | null>) => void;
  onClear: () => void;
  hasFilters: boolean;
}) {
  return (
    <div className="flex flex-wrap items-end gap-3">
      <TextFilter label="نام دبیر" placeholder="نام یا نام خانوادگی" value={name} onSubmit={(value) => onSubmit({ name: value || null })} />
      <TextFilter label="شماره همراه" placeholder="۰۹…" value={mobile} onSubmit={(value) => onSubmit({ mobile: value || null })} dir="ltr" />
      <TextFilter label="کد پرسنلی" placeholder="کد" value={personnelCode} onSubmit={(value) => onSubmit({ personnelCode: value || null })} dir="ltr" />
      <div className="grid min-w-0 flex-1 gap-2 text-xs font-bold text-primary sm:min-w-[10rem]">
        <span>وضعیت</span>
        <SearchPicker
          label="فیلتر وضعیت"
          value={status ?? ""}
          onChange={(next) => onSubmit({ status: next || null })}
          allLabel="همه وضعیت‌ها"
          options={[
            { value: "PENDING_REGISTRATION", label: "در انتظار ثبت‌نام" },
            { value: "PENDING_ADMIN_APPROVAL", label: "در انتظار تأیید مدیر" },
            { value: "AWAITING_HOURS", label: "در انتظار تعیین ساعت موظفی" },
            { value: "ACTIVE", label: "فعال" },
            { value: "REJECTED", label: "رد‌شده" },
            { value: "DEACTIVATED", label: "غیرفعال" },
          ]}
        />
      </div>
      {hasFilters ? (
        <div className="pb-1">
          <button
            type="button"
            onClick={onClear}
            className="min-h-9 rounded-xl border border-border bg-surface px-3 text-xs font-bold text-primary transition-colors hover:border-secondary/40 hover:text-secondary"
          >
            پاک کردن فیلترها
          </button>
        </div>
      ) : null}
    </div>
  );
}

function toIsoDate(value: Date | string) {
  const date = typeof value === "string" ? new Date(value) : value;
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
}

function HeaderCell({ label, sortField, sort, dir, onSort, children, hideSort = false, align = "start" }: { label: string; sortField: SortField; sort: SortField; dir: Direction; onSort: (field: SortField) => void; children?: React.ReactNode; hideSort?: boolean; align?: "start" | "end" }) {
  const active = sort === sortField;
  return (
    <th scope="col" className={`px-4 py-3 align-top font-bold first:ps-5 ${align === "end" ? "text-end" : "text-start"}`}>
      {hideSort ? (
        <span>{label}</span>
      ) : (
        <button type="button" onClick={() => onSort(sortField)} aria-label={`مرتب‌سازی بر اساس ${label}`} className={`inline-flex items-center gap-1 font-bold transition ${active ? "text-primary" : "text-muted hover:text-primary"}`}>
          <span>{label}</span>
          <span aria-hidden="true" className={active ? "" : "opacity-30"}>{active && dir === "desc" ? "↓" : "↑"}</span>
        </button>
      )}
      {children ? <div className="mt-2 grid gap-1.5 font-normal">{children}</div> : null}
    </th>
  );
}

/**
 * Debounced column search.
 *
 * Uncontrolled on purpose: a controlled input would need an effect to follow external
 * changes from back/forward navigation, and a remount would drop focus mid-typing. The
 * DOM node stays the source of truth. The label is visible, as it is on the classes
 * filters — a placeholder disappears the moment anything is typed, and a filter whose
 * name vanishes cannot be re-read.
 */
function TextFilter({ label, placeholder, value, onSubmit, dir }: { label: string; placeholder: string; value: string; onSubmit: (value: string) => void; dir?: "ltr" | "rtl" }) {
  const formRef = useRef<HTMLFormElement>(null);
  const submitRef = useRef(onSubmit);
  const inputId = `teacher-filter-${label}`;

  useEffect(() => {
    submitRef.current = onSubmit;
  }, [onSubmit]);

  useEffect(() => {
    const input = formRef.current?.elements.namedItem(inputId);
    if (input instanceof HTMLInputElement && input.value !== value) input.value = value;
  }, [value, inputId]);

  useEffect(() => {
    const form = formRef.current;
    if (!form) return;
    let timer: number | undefined;
    const read = () => {
      const input = form.elements.namedItem(inputId);
      return input instanceof HTMLInputElement ? input.value.trim() : "";
    };
    const handleInput = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => submitRef.current(read()), 350);
    };
    form.addEventListener("input", handleInput);
    function handleSubmit(event: SubmitEvent) {
      event.preventDefault();
      window.clearTimeout(timer);
      submitRef.current(read());
    }
    form.addEventListener("submit", handleSubmit);
    return () => {
      window.clearTimeout(timer);
      form.removeEventListener("input", handleInput);
      form.removeEventListener("submit", handleSubmit);
    };
  }, [inputId]);

  return (
    <form ref={formRef} onSubmit={(event) => event.preventDefault()} className="grid min-w-0 flex-1 gap-2 text-xs font-bold text-primary sm:min-w-[9rem]">
      <label htmlFor={inputId}>{label}</label>
      <Input
        id={inputId}
        name={inputId}
        defaultValue={value}
        placeholder={placeholder}
        dir={dir}
        className={dir === "ltr" ? "text-start" : undefined}
      />
    </form>
  );
}
