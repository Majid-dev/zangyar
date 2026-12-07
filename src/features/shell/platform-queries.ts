import "server-only";

import { and, eq, isNull } from "drizzle-orm";

import type { AppShellContext } from "@/components/layout/app-shell";
import { platformNavigation } from "@/components/layout/nav-items";
import { getDb } from "@/lib/db";
import { platformAdmins, users } from "@/lib/db/schema";
import { requirePlatformAdmin } from "@/lib/auth/authorization";
import type { ShellProfile } from "@/features/account/profile";
import { joinDisplayName, nameInitials } from "@/features/account/profile";

/**
 * The signed-in platform administrator's identity.
 *
 * Resolved from the session, then *confirmed* against an active `platform_admins` row, so
 * an account whose platform authority was revoked after its session was minted cannot
 * read or render platform details. `firstName`/`lastName` fall back to the whole stored
 * name exactly as the settings page does, so an account that never saved a pair is shown
 * losslessly rather than split.
 */
export type PlatformAccount = {
  userId: string;
  name: string;
  firstName: string;
  lastName: string;
  mobile: string | null;
  mobileVerified: boolean;
};

export async function getPlatformAccount(headers: Headers): Promise<PlatformAccount> {
  const actor = await requirePlatformAdmin(headers);

  const [account] = await getDb()
    .select({
      name: users.name,
      firstName: users.firstName,
      lastName: users.lastName,
      mobile: users.phoneNumber,
      mobileVerified: users.phoneNumberVerified,
    })
    .from(users)
    .where(eq(users.id, actor.id))
    .limit(1);

  if (!account) throw new Error("Account not found.");

  return {
    userId: actor.id,
    name: account.name,
    firstName: account.firstName ?? account.name,
    lastName: account.lastName ?? "",
    mobile: account.mobile,
    mobileVerified: account.mobileVerified,
  };
}

/**
 * The profile-menu shape for a platform administrator, built from the account alone.
 *
 * `schools` is empty and `activeSchoolId` blank on purpose: the menu's school row is
 * driven by that list, so an operator is shown the account and the sign-out path and no
 * switcher — there is no school to switch between, and inventing one would say something
 * untrue about a request that is not scoped to a school.
 */
export function platformProfileOf(account: PlatformAccount): ShellProfile {
  const name = joinDisplayName(account.firstName, account.lastName);

  return {
    name,
    roleLabel: "مدیر سکو",
    initials: nameInitials(name),
    activeSchoolId: "",
    activeSchoolName: "مدیریت سکو",
    schools: [],
    // The school `/settings` page resolves a membership, so it is the wrong destination
    // for an account that has none. The platform has its own account page.
    settingsHref: "/platform/profile",
  };
}

/**
 * The sidebar chrome a Platform Admin sees.
 *
 * Deliberately the same `AppShellContext` the school shell renders, because the two
 * surfaces share one frame: the same sidebar, the same profile menu, the same active-item
 * rule. What differs is the content — a platform menu instead of a school menu, and the
 * context block names the surface instead of a school, because a platform request has no
 * school to name.
 */
export async function getPlatformShellContext(headers: Headers): Promise<AppShellContext> {
  const account = await getPlatformAccount(headers);

  return {
    schoolName: "مدیریت سکو",
    academicYearLabel: null,
    contextNote: "مدیریت مدرسه‌ها در سطح سکو",
    sections: platformNavigation(),
    profile: platformProfileOf(account),
    brandHref: "/platform",
  };
}

/** Whether the account still holds an active platform grant, for account-level pages. */
export async function hasActivePlatformGrant(userId: string) {
  const [grant] = await getDb()
    .select({ userId: platformAdmins.userId })
    .from(platformAdmins)
    .where(and(eq(platformAdmins.userId, userId), isNull(platformAdmins.revokedAt)))
    .limit(1);

  return Boolean(grant);
}
