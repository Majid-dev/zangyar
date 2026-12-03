import type { Metadata } from "next";

import { AppPage } from "@/components/layout/app-shell";
import { BrandLockup } from "@/components/layout/brand";
import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { Panel } from "@/components/ui/panel";
import { Icon } from "@/components/layout/icon";
import { listPlatformSchools } from "@/features/schools/services";
import { SCHOOL_STATUS_LABELS, SCHOOL_STATUS_TONES } from "@/features/schools/policy";
import { requirePlatformPageAccess } from "@/features/shell/route-access";
import { getAuth } from "@/lib/auth";
import { toPersianDigits } from "@/lib/jalali";

import { CreateSchoolDialog } from "../_components/school-forms";
import { PlatformNav } from "../_components/platform-nav";

export const metadata: Metadata = { title: "مدیریت سکو | زنگ‌یار" };

/**
 * The platform surface.
 *
 * Deliberately not inside `(app)`: that layout resolves a school membership, and a
 * Platform Admin is not a school role and may hold no membership at all. The chrome here
 * is minimal — a brand band and the page — because this is an operator's tool, not the
 * school product, and borrowing the school sidebar would imply a school context the
 * request does not have.
 */
export default async function PlatformSchoolsPage() {
  const access = await requirePlatformPageAccess();
  if (access.blocked) return access.blocked;

  const [schools, session] = await Promise.all([
    listPlatformSchools({ headers: access.headers }),
    getAuth().api.getSession({ headers: access.headers }),
  ]);

  const active = schools.filter((school) => school.status === "ACTIVE").length;
  const suspended = schools.filter((school) => school.status === "SUSPENDED").length;

  return (
    <div className="min-h-screen bg-background">
      <header className="border-b border-border bg-surface">
        <div className="mx-auto flex max-w-[1200px] flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6">
          <BrandLockup href="/platform" size={36} showTagline={false} />
          <div className="flex items-center gap-3 text-xs text-muted">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-secondary/10 px-3 py-1 font-bold text-secondary">
              <Icon name="building" className="size-4" />
              مدیریت سکو
            </span>
            <PlatformNav current="schools" />
            <span className="truncate">{session?.user.name ?? "مدیر سکو"}</span>
          </div>
        </div>
      </header>

      <AppPage>
        <PageHeader
          eyebrow="سطح سکو"
          title="مدرسه‌ها"
          description="مدرسه‌ها مستقل از کاربران و مدیرانشان وجود دارند. این‌جا مدرسه ثبت می‌شود، وضعیت آن تعیین می‌شود و اعضای آن به حساب‌های موجود متصل می‌شوند."
          action={<CreateSchoolDialog />}
        />

        <dl className="mt-6 flex flex-wrap gap-x-10 gap-y-3 border-b border-border pb-5 text-sm">
          <div>
            <dt className="text-xs text-muted">کل مدرسه‌ها</dt>
            <dd className="mt-1 text-2xl font-black tabular-nums text-primary">{toPersianDigits(schools.length)}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">فعال</dt>
            <dd className="mt-1 text-2xl font-black tabular-nums text-success">{toPersianDigits(active)}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">معلق</dt>
            <dd className="mt-1 text-2xl font-black tabular-nums text-[#8b5a08]">{toPersianDigits(suspended)}</dd>
          </div>
        </dl>

        <div className="mt-6">
          {schools.length === 0 ? (
            <Panel>
              <p className="text-sm leading-7 text-muted">هنوز هیچ مدرسه‌ای ثبت نشده است. نخستین مدرسه را از دکمه‌ی بالا اضافه کنید.</p>
            </Panel>
          ) : (
            <Panel className="overflow-hidden p-0">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[52rem] border-collapse text-start text-sm">
                  <caption className="sr-only">فهرست مدرسه‌های سکو</caption>
                  <thead>
                    <tr className="bg-sage/50 text-xs font-bold text-muted">
                      <th scope="col" className="px-4 py-2.5 text-start font-bold">نام مدرسه</th>
                      <th scope="col" className="px-3 py-2.5 text-start font-bold">کد سکو</th>
                      <th scope="col" className="px-3 py-2.5 text-start font-bold">وضعیت</th>
                      <th scope="col" className="px-3 py-2.5 text-start font-bold">اعضای فعال</th>
                      <th scope="col" className="px-3 py-2.5 text-start font-bold">منطقه زمانی</th>
                      <th scope="col" className="px-3 py-2.5 text-end font-bold"><span className="sr-only">جزئیات</span></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {schools.map((school) => (
                      <tr key={school.id} className="transition-colors hover:bg-sage/30">
                        <th scope="row" className="max-w-[20rem] truncate px-4 py-3 text-start text-sm font-black text-primary">
                          <a href={`/platform/schools/${school.id}`} className="hover:text-secondary">{school.name}</a>
                        </th>
                        <td className="px-3 py-3 text-xs">
                          {school.code
                            ? <span dir="ltr" className="font-bold text-primary">{school.code}</span>
                            : <span className="text-muted">—</span>}
                        </td>
                        <td className="px-3 py-3"><Badge tone={SCHOOL_STATUS_TONES[school.status]}>{SCHOOL_STATUS_LABELS[school.status]}</Badge></td>
                        <td className="px-3 py-3 text-xs tabular-nums text-muted">
                          <span className="font-bold text-primary">{toPersianDigits(school.memberCount)}</span> نفر
                        </td>
                        <td className="px-3 py-3 text-xs text-muted" dir="ltr">{school.timezone}</td>
                        <td className="px-3 py-3 text-end">
                          <a href={`/platform/schools/${school.id}`} className="text-xs font-bold text-secondary hover:text-primary">مدیریت ←</a>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
          )}
        </div>
      </AppPage>
    </div>
  );
}
