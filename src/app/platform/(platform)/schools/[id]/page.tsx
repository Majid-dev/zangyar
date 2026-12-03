import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { AppPage } from "@/components/layout/app-shell";
import { BackLink, PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { Panel, SectionHeading } from "@/components/ui/panel";
import { SCHOOL_STATUS_LABELS, SCHOOL_STATUS_TONES } from "@/features/schools/policy";
import { getPlatformSchool } from "@/features/schools/services";
import { requirePlatformPageAccess } from "@/features/shell/route-access";
import { toPersianDigits } from "@/lib/jalali";

import { AddMemberDialog, EditSchoolIdentityDialog, MemberStatusActions, SchoolStatusControl } from "../../../_components/school-forms";

export const metadata: Metadata = { title: "مدرسه | مدیریت سکو" };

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

export default async function PlatformSchoolPage({ params }: { params: Promise<{ id: string }> }) {
  const access = await requirePlatformPageAccess();
  if (access.blocked) return access.blocked;

  const { id } = await params;
  const data = await getPlatformSchool({ headers: access.headers, schoolId: id });
  if (!data) notFound();

  const { school, members } = data;
  const activeMembers = members.filter((member) => member.status === "ACTIVE").length;

  return (
    <AppPage>
      <PageHeader
        breadcrumbs={[{ label: "مدرسه‌های سکو", href: "/platform" }, { label: school.name }]}
        title={school.name}
        description="هویت مدرسه مستقل از اعضای آن است؛ تغییر مدیران و اعضا، شناسه و داده‌های مدرسه را تغییر نمی‌دهد."
        action={<BackLink href="/platform">بازگشت به فهرست مدرسه‌ها</BackLink>}
      />

      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="space-y-6">
          <Panel>
            <SectionHeading title="هویت مدرسه" description="این شناسه پایدار است و با تغییر مدیران عوض نمی‌شود." action={<EditSchoolIdentityDialog school={school} />} />
            <dl className="mt-5 grid gap-x-8 gap-y-4 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-xs text-muted">کد سکو</dt>
                <dd className="mt-1 font-bold text-primary" dir="ltr">{school.code ?? <span className="text-muted" dir="rtl">تعیین نشده</span>}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">وضعیت</dt>
                <dd className="mt-1"><Badge tone={SCHOOL_STATUS_TONES[school.status as keyof typeof SCHOOL_STATUS_TONES]}>{SCHOOL_STATUS_LABELS[school.status as keyof typeof SCHOOL_STATUS_LABELS]}</Badge></dd>
              </div>
              <div>
                <dt className="text-xs text-muted">منطقه زمانی</dt>
                <dd className="mt-1 font-bold text-primary" dir="ltr">{school.timezone}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">تلفن</dt>
                <dd className="mt-1 font-bold text-primary" dir="ltr">{school.phone ?? "—"}</dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="text-xs text-muted">نشانی</dt>
                <dd className="mt-1 leading-7 text-primary">{school.address ?? "—"}</dd>
              </div>
            </dl>
          </Panel>

          <Panel>
            <SectionHeading title="اعضا" description={`${toPersianDigits(activeMembers)} عضو فعال از ${toPersianDigits(members.length)} عضو.`} action={<AddMemberDialog schoolId={school.id} />} />
            {members.length === 0 ? (
              <p className="mt-5 text-sm leading-7 text-muted">این مدرسه هنوز عضوی ندارد. یک حساب موجود را از دکمه‌ی بالا متصل کنید.</p>
            ) : (
              <div className="mt-5 overflow-x-auto">
                <table className="w-full min-w-[40rem] border-collapse text-start text-sm">
                  <caption className="sr-only">اعضای مدرسه</caption>
                  <thead>
                    <tr className="bg-sage/50 text-xs font-bold text-muted">
                      <th scope="col" className="px-3 py-2.5 text-start font-bold">نام</th>
                      <th scope="col" className="px-3 py-2.5 text-start font-bold">شماره همراه</th>
                      <th scope="col" className="px-3 py-2.5 text-start font-bold">نقش</th>
                      <th scope="col" className="px-3 py-2.5 text-start font-bold">دسترسی</th>
                      <th scope="col" className="px-3 py-2.5 text-end font-bold"><span className="sr-only">اقدام</span></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {members.map((member) => (
                      <tr key={member.membershipId} className="transition-colors hover:bg-sage/30">
                        <th scope="row" className="max-w-[14rem] truncate px-3 py-3 text-start text-sm font-bold text-primary">{member.name}</th>
                        <td className="px-3 py-3 text-xs text-muted" dir="ltr">{member.mobile ?? "—"}</td>
                        <td className="px-3 py-3 text-xs"><span className="rounded-full bg-sage px-2 py-0.5 font-bold text-primary">{ROLE_LABELS[member.role] ?? member.role}</span></td>
                        <td className="px-3 py-3"><Badge tone={MEMBERSHIP_TONES[member.status] ?? "neutral"}>{MEMBERSHIP_LABELS[member.status] ?? member.status}</Badge></td>
                        <td className="px-3 py-2 text-end">
                          <MemberStatusActions schoolId={school.id} membershipId={member.membershipId} status={member.status} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </div>

        <aside className="space-y-4 self-start lg:sticky lg:top-6">
          <Panel>
            <SectionHeading title="چرخه‌ی عمر مدرسه" />
            <p className="mt-3 text-xs leading-6 text-muted">
              تعلیق مدرسه نوشتن‌های تازه را متوقف می‌کند و دادهٔ موجود را خواندنی نگه می‌دارد. بایگانی پایان راه است و چیزی را حذف نمی‌کند.
            </p>
            <div className="mt-4">
              <SchoolStatusControl schoolId={school.id} status={school.status as keyof typeof SCHOOL_STATUS_LABELS} />
            </div>
          </Panel>
          <Panel>
            <p className="text-xs leading-6 text-muted">
              برای دسترسی به کارهای روزمره‌ی این مدرسه، یک مدیر باید از حساب خودش وارد شود. این صفحه برای مدیریت سکو است و دسترسی مدرسه‌ای اعطا نمی‌کند.
            </p>
          </Panel>
        </aside>
      </div>
    </AppPage>
  );
}
