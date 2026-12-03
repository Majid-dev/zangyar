import { AppShell } from "@/components/layout/app-shell";
import { requirePlatformPageAccess } from "@/features/shell/route-access";
import { getPlatformShellContext } from "@/features/shell/platform-queries";

/**
 * The platform surface's frame.
 *
 * The counterpart of `(app)/layout.tsx`: authenticated, and wrapped in the *same*
 * `AppShell` — one sidebar, one mobile drawer, one profile menu — because a platform
 * administrator is a signed-in person in this product, not a second application. What
 * differs is the resolved context: a platform menu, and no school or academic year,
 * since the request has no tenant.
 *
 * A school member who is not an operator is refused here rather than being shown an
 * empty shell: platform authority is separate from school authority (ADR-003), and a
 * School Admin must not reach the platform pages however many schools they administer.
 *
 * An account that is *both* an active operator and a school member cannot exist
 * (ADR-064), so there is no precedence question between the two frames.
 */
export default async function PlatformLayout({ children }: { children: React.ReactNode }) {
  const access = await requirePlatformPageAccess();
  if (access.blocked) return access.blocked;

  const context = await getPlatformShellContext(access.headers);

  return <AppShell context={context}>{children}</AppShell>;
}
