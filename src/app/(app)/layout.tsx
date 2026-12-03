import { redirect } from "next/navigation";

import { getSchoolContext, SchoolContextError } from "@/features/shell/route-access";
import { getAppShellContext } from "@/features/shell/queries";
import { accessStateFor } from "@/components/layout/access-state";
import { AppShell } from "@/components/layout/app-shell";
import { getAuth } from "@/lib/auth";
import { requirePlatformAdmin } from "@/lib/auth/authorization";
import { headers } from "next/headers";

/**
 * Public routes such as "/" and "/login" stay outside this group. Everything
 * under (app) is authenticated, so session, school membership, and sidebar
 * chrome are resolved once here instead of being repeated inside every page.
 *
 * A visitor without a session is redirected to the login surface instead of
 * being shown an in-context denial, because they have nothing to act on yet.
 *
 * A Platform Admin with no school membership is sent to `/platform` rather than to
 * the `NO_SCHOOL` state: they are a valid operator of the platform, just not a member
 * of any school, and the platform surface is where that account belongs.
 */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  let context;
  try {
    context = await getSchoolContext();
  } catch (error) {
    const reason = error instanceof SchoolContextError ? error.reason : "NO_SCHOOL";
    if (reason === "UNAUTHENTICATED") redirect("/login");

    if (reason === "NO_SCHOOL") {
      const requestHeaders = await headers();
      const session = await getAuth().api.getSession({ headers: requestHeaders });
      let isPlatformAdmin = false;
      if (session?.user) {
        try {
          await requirePlatformAdmin(requestHeaders);
          isPlatformAdmin = true;
        } catch {
          // Not a platform admin either; show the school-membership state.
        }
      }
      // Outside the try: `redirect` signals by throwing, and catching its own
      // signal here would turn the redirect into a fall-through.
      if (isPlatformAdmin) redirect("/platform");
    }

    return accessStateFor(reason);
  }

  const shell = await getAppShellContext(context);

  return <AppShell context={shell}>{children}</AppShell>;
}
