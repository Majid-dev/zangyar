import { redirect } from "next/navigation";

import { getAuth } from "@/lib/auth";
import { requirePlatformAdmin } from "@/lib/auth/authorization";
import { headers } from "next/headers";

/**
 * Entry point. Authenticated visitors go to the dashboard; everyone else is
 * sent to the mobile-number login surface rather than a marketing page.
 *
 * A Platform Admin with no school membership has no school dashboard to land on —
 * `(app)` would show them the `NO_SCHOOL` state — so they are sent to the platform
 * surface instead. This is the one place the two worlds meet, and it only *routes*:
 * the platform page performs its own authorization.
 */
export default async function Home() {
  const requestHeaders = await headers();
  const session = await getAuth().api.getSession({ headers: requestHeaders });

  let isPlatformAdmin = false;
  if (session?.user) {
    try {
      await requirePlatformAdmin(requestHeaders);
      isPlatformAdmin = true;
    } catch {
      // Not a platform admin; the school flow below decides where they go.
    }
  }

  // Outside the try: `redirect` signals by throwing, and the catch above would
  // swallow that signal and leave the visitor on the school path.
  if (isPlatformAdmin) redirect("/platform");
  redirect("/dashboard");
}
