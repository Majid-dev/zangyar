import type { ReactNode } from "react";

import type { ShellProfile } from "@/features/account/profile";

import type { NavSection } from "./nav-items";
import { AppSidebar } from "./app-sidebar";
import { MobileNav } from "./mobile-header";

export type AppShellContext = {
  schoolName: string;
  academicYearLabel: string | null;
  sections: readonly NavSection[];
  /** Everything the profile menu renders, resolved server-side. */
  profile: ShellProfile;
  /**
   * Where the brand mark in the sidebar leads.
   *
   * The school shell sends it to `/dashboard`; the platform shell sends it to
   * `/platform`, because those are the home of the surface the chrome belongs to and a
   * single fixed value would send one of the two audiences to a page it cannot open.
   */
  brandHref?: string;
  /**
   * The second line of the context block, when the first line is not a school.
   *
   * The school shell shows the active academic year here. The platform shell has no
   * year and no school, so it passes the surface's own description instead of the
   * "no active year recorded" sentence, which would be a true statement about a
   * question nobody asked.
   */
  contextNote?: string | null;
};

/**
 * The shell's frame: a persistent sidebar from `lg` up, and a header with a
 * navigation drawer below it. Both are given the same resolved context, so the
 * account control and the school name cannot disagree between breakpoints.
 */
export function AppShell({ children, active, context }: { children: ReactNode; active?: string; context: AppShellContext }) {
  return (
    <div className="min-h-screen bg-background lg:flex">
      <AppSidebar
        sections={context.sections}
        schoolName={context.schoolName}
        academicYearLabel={context.academicYearLabel}
        profile={context.profile}
        active={active}
        brandHref={context.brandHref}
        contextNote={context.contextNote}
      />
      <div className="min-w-0 flex-1">
        <MobileNav
          sections={context.sections}
          schoolName={context.schoolName}
          academicYearLabel={context.academicYearLabel}
          profile={context.profile}
          active={active}
          brandHref={context.brandHref}
          contextNote={context.contextNote}
        />
        {children}
      </div>
    </div>
  );
}

export function AppPage({ children }: { children: ReactNode }) {
  return <main className="mx-auto max-w-[1440px] p-4 sm:p-6 xl:p-8">{children}</main>;
}
