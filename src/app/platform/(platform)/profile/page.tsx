import type { Metadata } from "next";

import { AppPage } from "@/components/layout/app-shell";
import { PageHeader } from "@/components/layout/page-header";
import { Avatar } from "@/features/account/components/avatar";
import { AccountPasswordForm, AccountProfileForm } from "@/features/account/components/account-forms";
import { joinDisplayName, nameInitials } from "@/features/account/profile";
import { updatePlatformAdminProfileAction } from "@/features/account/actions";
import { getPlatformAccount } from "@/features/shell/platform-queries";
import { requirePlatformPageAccess } from "@/features/shell/route-access";

export const metadata: Metadata = { title: "تنظیمات حساب مدیر سکو | زنگ‌یار" };

/**
 * The platform administrator's own account page.
 *
 * The school `/settings` page is school-scoped: it resolves a membership, names the active
 * school, and writes a school-level audit event. An operator has none of those, so this is
 * the same document — the same identity band, the same two forms, the same password rules —
 * with the school facts removed and the profile write pointed at the platform path.
 *
 * It is a second route rather than one conditional page because the two authorize through
 * different functions (`requirePageAccess` versus `requirePlatformPageAccess`), and a page
 * that tried to be both would have to decide which rule it is enforcing at render time.
 */
export default async function PlatformProfilePage() {
  const access = await requirePlatformPageAccess();
  if (access.blocked) return access.blocked;

  const account = await getPlatformAccount(access.headers);
  const name = joinDisplayName(account.firstName, account.lastName);

  return (
    <AppPage>
      <PageHeader
        eyebrow="سطح سکو"
        title="تنظیمات حساب"
        description="اطلاعات شخصی و گذرواژه‌ی حساب مدیریت سکوی خود را مدیریت کنید."
        action={
          <a
            href="/platform"
            className="inline-flex min-h-9 items-center gap-2 rounded-xl border border-border bg-surface px-3 text-xs font-bold text-primary transition-colors hover:border-secondary/40 hover:text-secondary"
          >
            <span aria-hidden="true">→</span>
            بازگشت به مدرسه‌ها
          </a>
        }
      />

      <section className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-3 border-b border-border pb-6">
        <div className="flex items-center gap-4">
          <Avatar name={name || nameInitials(name)} size="lg" decorative={false} />
          <div>
            <h2 className="text-lg font-black text-primary">{name}</h2>
            <p className="mt-0.5 text-sm text-muted">مدیر سکو</p>
          </div>
        </div>
        <dl className="flex flex-wrap items-center gap-x-8 gap-y-2 text-xs">
          <div>
            <dt className="text-muted">حوزه‌ی دسترسی</dt>
            <dd className="mt-0.5 font-bold text-primary">سطح سکو</dd>
          </div>
          <div>
            <dt className="text-muted">شماره همراه</dt>
            <dd dir="ltr" className="mt-0.5 text-start font-bold tracking-[0.04em] text-primary">{account.mobile ?? "—"}</dd>
          </div>
        </dl>
      </section>

      <div className="mt-8 grid gap-x-10 gap-y-10 lg:grid-cols-[minmax(0,1fr)_15rem]">
        <div className="space-y-10">
          <section aria-labelledby="platform-settings-basic">
            <div className="border-b border-border pb-3">
              <h2 id="platform-settings-basic" className="text-base font-black text-primary">اطلاعات پایه</h2>
              <p className="mt-1 text-sm leading-6 text-muted">این نام در سرصفحه‌ی سامانه و در فهرست مدیران سکو نمایش داده می‌شود.</p>
            </div>
            <div className="mt-5">
              <AccountProfileForm
                firstName={account.firstName}
                lastName={account.lastName}
                mobile={account.mobile}
                mobileVerified={account.mobileVerified}
                action={updatePlatformAdminProfileAction}
                mobileHint="شماره همراه، نام کاربری ورود شماست و از این صفحه تغییر نمی‌کند. برای تغییر آن با مدیر سکوی دیگری تماس بگیرید."
              />
            </div>
          </section>

          <section aria-labelledby="platform-settings-password">
            <div className="border-b border-border pb-3">
              <h2 id="platform-settings-password" className="text-base font-black text-primary">تغییر گذرواژه</h2>
              <p className="mt-1 text-sm leading-6 text-muted">برای تعیین گذرواژه‌ی تازه، گذرواژه‌ی فعلی خود را وارد کنید.</p>
            </div>
            <div className="mt-5 max-w-xl">
              <AccountPasswordForm />
            </div>
          </section>
        </div>

        <aside className="text-xs leading-6 text-muted lg:border-s lg:border-border lg:ps-6">
          <p className="font-bold text-primary">چه چیزی از این‌جا تغییر نمی‌کند؟</p>
          <ul className="mt-3 space-y-2.5">
            <li>شماره همراه، نام کاربری ورود شماست؛ تغییر آن با مدیر سکوی دیگری است.</li>
            <li>دسترسی مدیریت سکو از این صفحه لغو نمی‌شود؛ مدیر سکو نمی‌تواند دسترسی خودش را بردارد.</li>
            <li>مدیر سکو عضو هیچ مدرسه‌ای نیست و از این‌جا به کارهای روزمره‌ی مدرسه دسترسی پیدا نمی‌کند.</li>
          </ul>
        </aside>
      </div>
    </AppPage>
  );
}
