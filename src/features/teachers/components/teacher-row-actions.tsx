"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";

import { buttonClasses } from "@/components/ui/button";
import { DialogShell } from "@/components/ui/dialog";
import { RowMenu, type RowMenuItem } from "@/components/ui/row-menu";
import type { ActionResult, ActionState } from "@/lib/actions/result";

import { deleteRegistrationAction, setTeacherStatusAction } from "../actions";
import type { TeacherStatusAction } from "../status";
import { EditMobileDialog } from "./teacher-mobile-dialogs";
import { TeacherApprovalDialog } from "./teacher-approval-dialog";

/**
 * A one-line outcome that clears itself, so a row is not left shouting at the admin.
 *
 * Keyed by the caller on each new result, which remounts it and resets the timer —
 * so a second failure is announced again rather than inheriting the first one's
 * expiry.
 */
function RowFeedback({ state }: { state: ActionState<unknown> }) {
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    if (!state) return;
    const timer = window.setTimeout(() => setVisible(false), 6000);
    return () => window.clearTimeout(timer);
  }, [state]);

  if (!state || !visible) return null;

  if (state.ok) {
    return (
      <span role="status" className="flex items-center gap-1 text-[11px] font-bold text-success">
        <span aria-hidden="true">✓</span>
        <span>{state.message ?? "انجام شد."}</span>
      </span>
    );
  }

  return (
    <span role="alert" className="text-[11px] font-bold leading-5 text-danger">{state.message}</span>
  );
}

/**
 * The controls for one teacher row, all behind the row menu.
 *
 * Every action lives in the menu, including the access decision. That is the same
 * arrangement the classes table uses, and it is here for the same reason: a teacher row
 * carries up to five possible verbs, and drawing the access decision as a button beside a
 * trigger made one move look more important than the others while shrinking every column
 * to pay for it. The ordering inside the menu is by how far-reaching each move is — the
 * link into the person's own page, then the access decision, then the two that only touch
 * the number.
 *
 * Which status move is offered — and whether it asks for confirmation, or opens a dialog
 * for the mandatory hours — comes from the server as part of the row, so the table, the
 * detail page, and the service all read the same transition matrix. The browser only
 * presses the button; it never decides whether the move is legal, which is what stops a
 * hand-made request from approving a teacher who was already rejected.
 *
 * The confirmation is keyed on the status the action will write and resolved against both
 * actions by that key. Resolving it against the rejection action alone — which is what
 * this did before — meant a deactivation's confirmation never rendered a dialog at all:
 * the entry set `confirming` to `SUSPENDED`, nothing matched, and the move silently did
 * nothing.
 */
export function TeacherRowActions({
  registrationId,
  teacherName,
  phoneNumber,
  statusAction,
  rejectionAction,
  canEditMobile,
  canDeleteRegistration,
  hasActiveAcademicYear,
  activeAcademicYearName,
  showManagementLink = true,
}: {
  registrationId: string;
  teacherName: string;
  /** The current number, so the correction dialog opens on it rather than on a blank. */
  phoneNumber: string;
  statusAction: TeacherStatusAction | null;
  rejectionAction: TeacherStatusAction | null;
  canEditMobile: boolean;
  canDeleteRegistration: boolean;
  hasActiveAcademicYear: boolean;
  activeAcademicYearName: string | null;
  /**
   * Whether the menu offers the way into the teacher's own page. Off on that page itself,
   * where the entry would be a link to the screen already open.
   */
  showManagementLink?: boolean;
}) {
  const router = useRouter();
  const [state, setState] = useState<ActionState<unknown>>(null);
  // Bumped per submission so the feedback line remounts and its dismissal timer
  // restarts, even when a retry produces the same message as the attempt before it.
  const [attempt, setAttempt] = useState(0);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [approving, setApproving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [editingMobile, setEditingMobile] = useState(false);
  const [isPending, startTransition] = useTransition();

  function runStatus(action: TeacherStatusAction) {
    const data = new FormData();
    data.set("registrationId", registrationId);
    data.set("status", action.status);
    startTransition(async () => {
      const result: ActionResult<unknown> = await setTeacherStatusAction(null, data);
      setState(result);
      setAttempt((value) => value + 1);
      setConfirming(null);
      // Re-read the row so the badge shows the stored state rather than the state
      // the button was hoping for.
      if (result.ok) router.refresh();
    });
  }

  function runDelete() {
    const data = new FormData();
    data.set("registrationId", registrationId);
    startTransition(async () => {
      const result: ActionResult<unknown> = await deleteRegistrationAction(null, data);
      setDeleting(false);
      setState(result);
      setAttempt((value) => value + 1);
      // The row is gone, so there is nowhere to show a message on it; a failure is
      // the only outcome worth reporting here.
      if (result.ok) router.refresh();
    });
  }

  /**
   * The one status entry this row offers, as a menu item.
   *
   * An action that records mandatory weekly hours needs a figure as well as a
   * decision, so its entry opens the approval dialog; one that ends access asks for
   * confirmation first; one that only restores access submits directly, because there
   * is nothing to weigh.
   */
  const statusItem: RowMenuItem | null = statusAction
    ? {
      label: statusAction.label,
      tone: statusAction.decision === "DEACTIVATED" ? "danger" : "default",
      onSelect: () => {
        if (statusAction.requiresWeeklyHours) setApproving(true);
        else if (statusAction.confirmation) setConfirming(statusAction.status);
        else runStatus(statusAction);
      },
    }
    : null;

  const items: RowMenuItem[] = [
    ...(showManagementLink ? [{ label: "مدیریت دبیر", href: `/teachers/${registrationId}` }] : []),
    ...(statusItem ? [statusItem] : []),
    ...(rejectionAction ? [{ label: rejectionAction.label, onSelect: () => setConfirming(rejectionAction.status), tone: "danger" as const }] : []),
    ...(canEditMobile ? [{ label: "ویرایش شماره همراه", onSelect: () => setEditingMobile(true) }] : []),
    ...(canDeleteRegistration ? [{ label: "حذف این شماره", onSelect: () => setDeleting(true), tone: "danger" as const }] : []),
  ];

  // Resolved by the status the action will write, against every action the row carries,
  // so a deactivation asks the same way a rejection does.
  const confirmingAction = [statusAction, rejectionAction]
    .find((action) => action !== null && action.status === confirming && action.confirmation !== null) ?? null;

  return (
    <div className="flex flex-col items-end gap-1.5">
      <RowMenu items={items} labelledBy={`اقدام‌های ${teacherName}`} align="end">
        {({ open, toggle, triggerRef }) => (
          <button
            ref={triggerRef}
            type="button"
            disabled={isPending}
            aria-label={`اقدام‌های ${teacherName}`}
            aria-haspopup="menu"
            aria-expanded={open}
            onClick={toggle}
            className="flex size-9 items-center justify-center rounded-xl border border-border bg-surface text-lg leading-none text-muted transition-colors hover:border-secondary/40 hover:text-primary aria-expanded:border-secondary/40 aria-expanded:text-primary disabled:cursor-not-allowed disabled:opacity-50"
          >
            ⋮
          </button>
        )}
      </RowMenu>

      {/* Remounted per submission, so each new outcome gets its own display window. */}
      <RowFeedback key={attempt} state={state} />

      {editingMobile ? (
        <EditMobileDialog registrationId={registrationId} phoneNumber={phoneNumber} teacherName={teacherName} onClose={() => setEditingMobile(false)} />
      ) : null}

      {approving && statusAction ? (
        <TeacherApprovalDialog
          registrationId={registrationId}
          teacherName={teacherName}
          action={statusAction}
          hasActiveAcademicYear={hasActiveAcademicYear}
          activeAcademicYearName={activeAcademicYearName}
          open
          onClose={() => setApproving(false)}
        />
      ) : null}

      {confirmingAction ? (
        <ConfirmStatusDialog
          action={confirmingAction}
          teacherName={teacherName}
          pending={isPending}
          onConfirm={() => runStatus(confirmingAction)}
          onClose={() => setConfirming(null)}
        />
      ) : null}

      {deleting ? (
        <DialogShell title="حذف شماره همراه" onClose={() => setDeleting(false)}>
          <p className="mt-3 text-sm font-bold leading-6 text-primary">آیا از حذف شماره «{phoneNumber}» اطمینان دارید؟</p>
          <p className="mt-4 rounded-xl border border-danger/25 bg-danger/8 p-3 text-xs leading-6 text-primary" role="status">
            این شماره از فهرست دبیران پاک می‌شود. چون هنوز کسی با آن ثبت‌نام نکرده است، حساب یا پرونده‌ای از بین نمی‌رود و بعداً می‌توانید دوباره آن را ثبت کنید.
          </p>
          <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
            <button type="button" disabled={isPending} className={buttonClasses({ size: "sm", variant: "ghost" })} onClick={() => setDeleting(false)}>انصراف</button>
            <button type="button" disabled={isPending} onClick={runDelete} className={buttonClasses({ variant: "danger", size: "sm" })}>
              {isPending ? "در حال حذف…" : "حذف کن"}
            </button>
          </div>
        </DialogShell>
      ) : null}
    </div>
  );
}

/**
 * Confirming a status move that ends or refuses access.
 *
 * A dialog rather than a strip inside the row, because the decision is about a person's
 * access to the school and deserves the same weight as the other destructive actions in
 * the product — which all ask in a panel with the consequence spelled out. The question
 * comes from the server with the action, so the wording and the move cannot drift.
 */
function ConfirmStatusDialog({
  action,
  teacherName,
  pending,
  onConfirm,
  onClose,
}: {
  action: TeacherStatusAction;
  teacherName: string;
  pending: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <DialogShell title={action.label} subtitle={teacherName} onClose={onClose}>
      <p className="mt-3 text-sm font-bold leading-6 text-primary">{action.confirmation}</p>
      <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
        <button type="button" disabled={pending} className={buttonClasses({ size: "sm", variant: "ghost" })} onClick={onClose}>انصراف</button>
        <button type="button" disabled={pending} onClick={onConfirm} className={buttonClasses({ variant: action.tone, size: "sm" })}>
          {pending ? "در حال انجام…" : "تأیید"}
        </button>
      </div>
    </DialogShell>
  );
}
