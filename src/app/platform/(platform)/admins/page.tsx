import type { Metadata } from "next";

import { AppPage } from "@/components/layout/app-shell";
import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { Panel } from "@/components/ui/panel";
import { listPlatformAdmins } from "@/features/platform-admins/services";
import { requirePlatformPageAccess } from "@/features/shell/route-access";
import { toPersianDigits } from "@/lib/jalali";

import { CreatePlatformAdminDialog, EditPlatformAdminDialog, RevokePlatformAdminControl } from "../../_components/platform-admin-forms";

export const metadata: Metadata = { title: "مدیران سکو | زنگ‌یار" };

/**
 * The people who operate the platform.
 *
 * A short list, laid out as a table for the same reason the schools page is: the questions
 * are comparative — who has access, since when, which of these is me. The current account
 * is marked rather than grouped separately, so the list stays in grant order and the one
 * row an operator most often needs to find is still findable.
 *
 * Nothing on this page grants a school role: platform authority is separate from school
 * membership, and an administrator cannot be a member of a school (ADR-003, ADR-064).
 */
export default async function PlatformAdminsPage() {
  const access = await requirePlatformPageAccess();
  if (access.blocked) return access.blocked;

  const admins = await listPlatformAdmins({ headers: access.headers });

  return (
    <AppPage>
      <PageHeader
        eyebrow="سطح سکو"
        title="مدیران سکو"
        description="کسانی که به سطح سکو دسترسی دارند. مدیریت سکو مستقل از مدیر مدرسه است؛ یک حساب نمی‌تواند هم‌زمان عضو مدرسه و مدیر سکو باشد."
        action={<CreatePlatformAdminDialog />}
      />

      <p className="mt-4 max-w-3xl text-xs leading-6 text-muted">
        {toPersianDigits(admins.length)} مدیر سکو فعال. حذف یک مدیر، دسترسی او را لغو می‌کند و حسابش را پاک نمی‌کند؛
        حساب خودتان از این‌جا لغو‌شدنی نیست.
      </p>

      <div className="mt-6">
        {admins.length === 0 ? (
          <Panel>
            <p className="text-sm leading-7 text-muted">هیچ مدیر سکوی فعالی ثبت نشده است.</p>
          </Panel>
        ) : (
          <Panel className="overflow-hidden p-0">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[44rem] border-collapse text-start text-sm">
                <caption className="sr-only">فهرست مدیران سکو</caption>
                <thead>
                  <tr className="bg-sage/50 text-xs font-bold text-muted">
                    <th scope="col" className="px-4 py-2.5 text-start font-bold">نام</th>
                    <th scope="col" className="px-3 py-2.5 text-start font-bold">شماره همراه</th>
                    <th scope="col" className="px-3 py-2.5 text-start font-bold">از تاریخ</th>
                    <th scope="col" className="px-3 py-2.5 text-end font-bold">اقدام‌ها</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {admins.map((admin) => (
                    <tr key={admin.userId} className="transition-colors hover:bg-sage/30">
                      <th scope="row" className="max-w-[18rem] px-4 py-3 text-start text-sm font-black text-primary">
                        <span className="flex flex-wrap items-center gap-2">
                          <span className="truncate">{admin.name}</span>
                          {admin.isSelf ? <Badge tone="info">شما</Badge> : null}
                        </span>
                      </th>
                      <td className="px-3 py-3 text-xs text-muted" dir="ltr">{admin.mobile ?? "—"}</td>
                      <td className="px-3 py-3 text-xs text-muted">{new Intl.DateTimeFormat("fa-IR", { dateStyle: "medium" }).format(admin.grantedAt)}</td>
                      <td className="px-3 py-2">
                        <div className="flex flex-wrap items-center justify-end gap-2">
                          <EditPlatformAdminDialog admin={admin} />
                          <RevokePlatformAdminControl admin={admin} />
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
    </AppPage>
  );
}
