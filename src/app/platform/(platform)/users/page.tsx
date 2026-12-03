import type { Metadata } from "next";

import { AppPage } from "@/components/layout/app-shell";
import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { Panel } from "@/components/ui/panel";
import { listSchoolManagers, listSchoolsForManagerForms } from "@/features/school-managers/services";
import { schoolManagerFilterSchema } from "@/features/school-managers/schema";
import { requirePlatformPageAccess } from "@/features/shell/route-access";
import { toPersianDigits } from "@/lib/jalali";

import {
  CreateSchoolManagerDialog,
  EditSchoolManagerDialog,
  ManagerMembershipActions,
  RemoveSchoolManagerControl,
} from "../../_components/school-manager-forms";

export const metadata: Metadata = { title: "کاربران مدرسه‌ها | زنگ‌یار" };

const ROLE_LABELS: Record<string, string> = { SCHOOL_ADMIN: "مدیر مدرسه", TEACHER: "دبیر" };
const MEMBERSHIP_LABELS: Record<string, string> = {
  ACTIVE: "فعال",
  SUSPENDED: "معلق",
  REVOKED: "لغوشده",
  PENDING_ADMIN_APPROVAL: "در انتظار تأیید",
  REJECTED: "ردشده",
};
const MEMBERSHIP_TONES: Record<string, "success" | "warning" | "neutral" | "info" | "danger"> = {
  ACTIVE: "success",
  SUSPENDED: "warning",
  REVOKED: "neutral",
  PENDING_ADMIN_APPROVAL: "info",
  REJECTED: "danger",
};

/**
 * The people connected to schools, and the platform's hand on that connection.
 *
 * This is the school-manager counterpart of `/platform/admins`, and deliberately a separate
 * page: a platform administrator belongs to no school (ADR-064), so one list of "all users"
 * would mix two account kinds the product keeps apart. The unit of the table is the account,
 * because a manager may run two schools and replacing them at one must not read as two
 * people. The memberships sit under the name as a compact list, each with its own
 * suspend/restore control, so a per-school decision is still one row.
 *
 * The platform can create and edit the person and suspend or remove their access. It does
 * not edit a school's internal records here, and it grants no operational access: an
 * operator with a school's own membership is impossible by construction.
 */
export default async function PlatformUsersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const access = await requirePlatformPageAccess();
  if (access.blocked) return access.blocked;

  const params = await searchParams;
  const filters = schoolManagerFilterSchema.parse({
    search: typeof params.search === "string" && params.search.length > 0 ? params.search : undefined,
    role: typeof params.role === "string" && params.role.length > 0 ? params.role : undefined,
    schoolId: typeof params.schoolId === "string" && params.schoolId.length > 0 ? params.schoolId : undefined,
    page: typeof params.page === "string" ? params.page : undefined,
  });

  const [{ rows, total }, schools] = await Promise.all([
    listSchoolManagers({ headers: access.headers, filters }),
    listSchoolsForManagerForms({ headers: access.headers }),
  ]);

  const managerCount = rows.filter((row) => row.memberships.some((membership) => membership.role === "SCHOOL_ADMIN")).length;

  return (
    <AppPage>
      <PageHeader
        eyebrow="سطح سکو"
        title="کاربران مدرسه‌ها"
        description="کسانی که به مدرسه‌ها متصل‌اند. مدیر سکو می‌تواند مدیر مدرسه بسازد، اطلاعاتش را اصلاح کند و دسترسی‌اش را تعلیق یا لغو کند؛ این صفحه به کارهای روزمره‌ی مدرسه دسترسی نمی‌دهد."
        action={<CreateSchoolManagerDialog schools={schools} />}
      />

      <dl className="mt-6 flex flex-wrap gap-x-10 gap-y-3 border-b border-border pb-5 text-sm">
        <div>
          <dt className="text-xs text-muted">کاربران متصل به مدرسه</dt>
          <dd className="mt-1 text-2xl font-black tabular-nums text-primary">{toPersianDigits(total)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted">مدیر مدرسه در این صفحه</dt>
          <dd className="mt-1 text-2xl font-black tabular-nums text-secondary">{toPersianDigits(managerCount)}</dd>
        </div>
      </dl>

      <ManagerFilters schools={schools} initialSearch={filters.search ?? ""} initialRole={filters.role} initialSchool={filters.schoolId} />

      <div className="mt-4">
        {rows.length === 0 ? (
          <Panel>
            <p className="text-sm leading-7 text-muted">
              {filters.search || filters.role || filters.schoolId
                ? "کاربری با این فیلترها پیدا نشد."
                : "هنوز هیچ کاربری به مدرسه‌ای متصل نشده است. نخستین مدیر را از دکمه‌ی بالا اضافه کنید."}
            </p>
          </Panel>
        ) : (
          <Panel className="overflow-hidden p-0">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[56rem] border-collapse text-start text-sm">
                <caption className="sr-only">کاربران متصل به مدرسه‌ها</caption>
                <thead>
                  <tr className="bg-sage/50 text-xs font-bold text-muted">
                    <th scope="col" className="px-4 py-2.5 text-start font-bold">نام</th>
                    <th scope="col" className="px-3 py-2.5 text-start font-bold">شماره همراه</th>
                    <th scope="col" className="px-3 py-2.5 text-start font-bold">مدرسه‌ها و نقش</th>
                    <th scope="col" className="px-3 py-2.5 text-end font-bold">اقدام‌ها</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {rows.map((manager) => (
                    <tr key={manager.userId} className="align-top transition-colors hover:bg-sage/30">
                      <th scope="row" className="max-w-[16rem] px-4 py-3 text-start">
                        <span className="block truncate text-sm font-black text-primary">{manager.name}</span>
                        <span className="mt-0.5 block text-[11px] text-muted">{manager.mobileVerified ? "شماره تأییدشده" : "شماره تأییدنشده"}</span>
                      </th>
                      <td className="px-3 py-3 text-xs text-muted" dir="ltr">{manager.mobile ?? "—"}</td>
                      <td className="px-3 py-3">
                        <ul className="space-y-1.5">
                          {manager.memberships.map((membership) => (
                            <li key={membership.membershipId} className="flex flex-wrap items-center gap-2 text-xs">
                              <span className="font-bold text-primary">{membership.schoolName}</span>
                              <span className="rounded-full bg-sage px-2 py-0.5 font-bold text-primary">{ROLE_LABELS[membership.role] ?? membership.role}</span>
                              <Badge tone={MEMBERSHIP_TONES[membership.status] ?? "neutral"}>{MEMBERSHIP_LABELS[membership.status] ?? membership.status}</Badge>
                            </li>
                          ))}
                        </ul>
                      </td>
                      <td className="px-3 py-3">
                        <div className="flex flex-col items-end gap-1.5">
                          <div className="flex flex-wrap justify-end gap-1.5">
                            <EditSchoolManagerDialog manager={manager} />
                            <RemoveSchoolManagerControl manager={manager} />
                          </div>
                          <div className="flex flex-wrap justify-end gap-1.5">
                            {manager.memberships.map((membership) => (
                              <ManagerMembershipActions
                                key={membership.membershipId}
                                schoolId={membership.schoolId}
                                membershipId={membership.membershipId}
                                status={membership.status}
                                schoolName={membership.schoolName}
                              />
                            ))}
                          </div>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
        )}
      </div>

      <p className="mt-4 text-xs leading-6 text-muted">
        مدیر سکو عضو هیچ مدرسه‌ای نیست؛ برای اداره‌ی روزمره‌ی یک مدرسه، باید حساب مدیر آن مدرسه از مسیر ورود خودش استفاده کند.
      </p>
    </AppPage>
  );
}

/**
 * The filters, written to the URL.
 *
 * A small client component rather than a form per column: this table has three narrow
 * questions — who, which role, which school — and a single row of them answers all three.
 * Every control writes to the query string, so a filtered view is shareable and the back
 * button returns to the previous view.
 */
function ManagerFilters({ schools, initialSearch, initialRole, initialSchool }: {
  schools: { id: string; name: string }[];
  initialSearch: string;
  initialRole?: string;
  initialSchool?: string;
}) {
  return (
    <form className="mt-6 flex flex-wrap items-end gap-3" method="get">
      <label className="grid gap-1.5 text-xs font-bold text-primary">
        جست‌وجو
        <input
          name="search"
          defaultValue={initialSearch}
          placeholder="نام یا شماره همراه"
          className="min-h-10 w-56 rounded-xl border border-border bg-surface px-3 text-sm font-normal text-foreground outline-none focus:border-secondary focus:ring-4 focus:ring-secondary/10"
        />
      </label>
      <label className="grid gap-1.5 text-xs font-bold text-primary">
        نقش
        <select
          name="role"
          defaultValue={initialRole ?? ""}
          className="min-h-10 w-44 rounded-xl border border-border bg-surface px-3 text-sm font-normal text-foreground outline-none focus:border-secondary focus:ring-4 focus:ring-secondary/10"
        >
          <option value="">همه‌ی نقش‌ها</option>
          <option value="SCHOOL_ADMIN">مدیر مدرسه</option>
          <option value="TEACHER">دبیر</option>
        </select>
      </label>
      <label className="grid gap-1.5 text-xs font-bold text-primary">
        مدرسه
        <select
          name="schoolId"
          defaultValue={initialSchool ?? ""}
          className="min-h-10 w-52 rounded-xl border border-border bg-surface px-3 text-sm font-normal text-foreground outline-none focus:border-secondary focus:ring-4 focus:ring-secondary/10"
        >
          <option value="">همه‌ی مدرسه‌ها</option>
          {schools.map((school) => (
            <option key={school.id} value={school.id}>{school.name}</option>
          ))}
        </select>
      </label>
      <button type="submit" className="min-h-10 rounded-xl border border-border bg-surface px-4 text-xs font-bold text-primary transition-colors hover:border-secondary/40 hover:text-secondary">
        اعمال فیلتر
      </button>
    </form>
  );
}
