import "server-only";

import { and, eq, inArray, isNull, ne } from "drizzle-orm";

import { writeAuditEvent } from "@/lib/audit";
import { getAuthForTransaction, mobileAccountEmail } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { UNIQUE_VIOLATION, postgresErrorCode, postgresErrorDetail } from "@/lib/db/errors";
import { accounts, platformAdmins, schoolAcademicYears, schoolMemberships, schools, teacherProfiles, teacherRegistrations, teacherWeeklyHourRequirements, users } from "@/lib/db/schema";
import { normalizeIranianMobile } from "@/lib/mobile";
import { MEMBERSHIP_PLATFORM_CONFLICT_MESSAGE } from "@/features/platform-admins/policy";
import { requestOtp, verifyOtp } from "@/features/otp/service";

import { classifyMobileInput, type BulkRegistrationOutcome } from "./bulk";
import { MISSING_HOURS_ON_APPROVAL_MESSAGE, NO_ACTIVE_YEAR_MESSAGE, isSchedulable } from "./hours";
import { requireTeacherManagementAccess } from "./policy";
import {
  bulkRegisterTeacherMobilesSchema,
  completeTeacherRegistrationSchema,
  deleteRegistrationSchema,
  registerTeacherMobileSchema,
  setTeacherStatusSchema,
  setTeacherWeeklyHoursSchema,
  updateRegistrationMobileSchema,
  updateTeacherSchema,
  type BulkRegisterTeacherMobilesInput,
  type CompleteTeacherRegistrationInput,
  type RegisterTeacherMobileInput,
  type SetTeacherStatusInput,
  type SetTeacherWeeklyHoursInput,
  type UpdateRegistrationMobileInput,
  type UpdateTeacherInput,
} from "./schema";
import { canTransitionTeacherStatus, teacherDecisionFor, type MembershipStatus } from "./status";

type Transaction = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];
type AuthContext = Awaited<ReturnType<typeof getAuthForTransaction>["$context"]>;

/** Maps a database write failure onto a domain sentence. */
function databaseConflict(error: unknown, fallback: string): never {
  if (postgresErrorCode(error) === UNIQUE_VIOLATION) {
    const detail = postgresErrorDetail(error);
    if (detail.includes("teacher_registrations_school_phone_unique")) {
      throw new Error("This mobile number is already registered at this school.");
    }
    if (detail.includes("teacher_profiles_school_personnel_code_unique")) {
      throw new Error("Personnel code is already in use at this school.");
    }
    if (detail.includes("school_memberships_school_user_unique")) {
      throw new Error("This person already belongs to this school.");
    }
    if (detail.includes("user_phone_number_unique")) {
      throw new Error("This mobile number already belongs to another account.");
    }
    if (detail.includes("users_phone_number_unique")) {
      throw new Error("This mobile number already belongs to another account.");
    }
    throw new Error("A record with these unique values already exists.");
  }
  throw error instanceof Error ? error : new Error(fallback);
}

/** Runs a flow inside one transaction with a Better Auth instance bound to it. */
async function withProvisioningTransaction<T>(operation: (tx: Transaction, authContext: AuthContext) => Promise<T>): Promise<T> {
  return getDb().transaction(async (tx) => {
    const auth = getAuthForTransaction(tx);
    return operation(tx, await auth.$context);
  });
}

/**
 * Verifies a registration code.
 *
 * Runs *before* the transaction below, on purpose. Verifying inside it would mean a
 * wrong code's incremented attempt counter is rolled back with the abort, handing
 * out unlimited guesses; committing the counter from a second connection while the
 * transaction holds the row lock would deadlock. Verifying first makes the ceiling
 * real and keeps the transaction short.
 */
async function assertRegistrationCode(mobile: string, code: string) {
  try {
    await verifyOtp({ purpose: "TEACHER_REGISTRATION", mobile, code });
  } catch {
    throw new Error("The verification code is invalid or has expired.");
  }
}

/** Resolves a registration by id, anchored on the verified school. */
async function resolveRegistration(tx: Transaction, schoolId: string, registrationId: string) {
  const [row] = await tx
    .select()
    .from(teacherRegistrations)
    .where(and(eq(teacherRegistrations.id, registrationId), eq(teacherRegistrations.schoolId, schoolId)))
    .limit(1);
  return row ?? null;
}

/**
 * Resolves the membership created for a registration.
 *
 * The membership is reached through the registration row rather than trusted from
 * input, so an admin can only ever act on their own school's teacher.
 */
async function resolveRegistrationMembership(tx: Transaction, schoolId: string, registrationId: string) {
  const [row] = await tx
    .select({
      registration: teacherRegistrations,
      membershipId: schoolMemberships.id,
      userId: schoolMemberships.userId,
      role: schoolMemberships.role,
      status: schoolMemberships.status,
    })
    .from(teacherRegistrations)
    .innerJoin(schoolMemberships, eq(schoolMemberships.id, teacherRegistrations.membershipId))
    .where(and(
      eq(teacherRegistrations.id, registrationId),
      eq(teacherRegistrations.schoolId, schoolId),
      // Belt and braces: the composite FK already guarantees this, and repeating it
      // means a bug in the FK could not silently widen access.
      eq(schoolMemberships.schoolId, schoolId),
    ))
    .limit(1);
  return row ?? null;
}

/**
 * Writes one teacher's weekly obligation for one year, replacing any figure
 * already recorded.
 *
 * The upsert target is the table's own uniqueness — school, teacher, year — so two
 * concurrent corrections converge on one row instead of racing to insert a second.
 * Returns the stored figure rather than the input so callers report what the
 * database holds.
 */
async function upsertWeeklyHours(
  tx: Transaction,
  input: { schoolId: string; academicYearId: string; teacherMembershipId: string; requiredWeeklyHours: number },
) {
  const [row] = await tx
    .insert(teacherWeeklyHourRequirements)
    .values(input)
    .onConflictDoUpdate({
      target: [
        teacherWeeklyHourRequirements.schoolId,
        teacherWeeklyHourRequirements.teacherMembershipId,
        teacherWeeklyHourRequirements.academicYearId,
      ],
      set: { requiredWeeklyHours: input.requiredWeeklyHours, updatedAt: new Date() },
    })
    .returning({ requiredWeeklyHours: teacherWeeklyHourRequirements.requiredWeeklyHours });
  if (!row) throw new Error("The weekly hours could not be recorded.");
  return row.requiredWeeklyHours;
}

// ---------------------------------------------------------------------------
// School Admin: authorizing numbers
// ---------------------------------------------------------------------------

/**
 * Finds the account a number belongs to, and whether that person has already registered
 * as a teacher somewhere.
 *
 * The profile is read from whichever school they registered at, because a teacher's name
 * is school-local (ADR-022) and there is no global copy beyond Better Auth's single
 * `name`. Both facts must hold to admit them directly: a number that is verified and whose
 * registration was completed is a person the platform has already proved and provisioned;
 * anything less goes through registration as before.
 */
async function resolveRegisteredTeacher(tx: Transaction, phoneNumber: string) {
  const [account] = await tx
    .select({ id: users.id, name: users.name, phoneNumberVerified: users.phoneNumberVerified })
    .from(users)
    .where(eq(users.phoneNumber, phoneNumber))
    .limit(1);

  if (!account) return { account: null, profile: null };

  if (!account.phoneNumberVerified) return { account, profile: null };

  const [profile] = await tx
    .select({
      firstName: teacherProfiles.firstName,
      lastName: teacherProfiles.lastName,
      personnelCode: teacherProfiles.personnelCode,
    })
    .from(teacherProfiles)
    .innerJoin(schoolMemberships, eq(schoolMemberships.id, teacherProfiles.membershipId))
    .where(and(
      eq(schoolMemberships.userId, account.id),
      eq(schoolMemberships.role, "TEACHER"),
      eq(teacherProfiles.schoolId, schoolMemberships.schoolId),
    ))
    .limit(1);

  return { account, profile: profile ?? null };
}

/**
 * Admits a teacher the platform already knows, without asking them to register again.
 *
 * Writes the same three rows a completed registration does — profile, membership, claimed
 * registration — so every read and every approval step downstream is unchanged. The one
 * deliberate difference is the status: `PENDING_ADMIN_APPROVAL`, so this school's manager
 * still decides, and access at the school where they registered is not touched.
 */
async function admitRegisteredTeacher(
  tx: Transaction,
  input: {
    schoolId: string;
    actorUserId: string;
    actorMembershipId: string;
    phoneNumber: string;
    userId: string;
    profile: { firstName: string; lastName: string; personnelCode: string | null };
  },
) {
  // Platform authority and school membership are exclusive (ADR-064); the trigger enforces
  // it, this names it.
  const [grant] = await tx
    .select({ userId: platformAdmins.userId })
    .from(platformAdmins)
    .where(and(eq(platformAdmins.userId, input.userId), isNull(platformAdmins.revokedAt)))
    .limit(1);
  if (grant) throw new Error(MEMBERSHIP_PLATFORM_CONFLICT_MESSAGE);

  const [membership] = await tx
    .insert(schoolMemberships)
    .values({
      schoolId: input.schoolId,
      userId: input.userId,
      role: "TEACHER",
      // Pending, exactly as if they had registered here: the manager's approval is still
      // the only path to access.
      status: "PENDING_ADMIN_APPROVAL",
    })
    .returning({ id: schoolMemberships.id });

  // This school's copy of the details they supplied at the other school — the row every
  // teacher read is anchored on, which is what makes the list show a name.
  await tx.insert(teacherProfiles).values({
    schoolId: input.schoolId,
    membershipId: membership.id,
    firstName: input.profile.firstName,
    lastName: input.profile.lastName,
    personnelCode: input.profile.personnelCode,
  });

  const [registration] = await tx
    .insert(teacherRegistrations)
    .values({
      schoolId: input.schoolId,
      phoneNumber: input.phoneNumber,
      // The number was verified when they registered; there is nothing left to claim.
      status: "CLAIMED",
      membershipId: membership.id,
      claimedAt: new Date(),
      createdByUserId: input.actorUserId,
    })
    .returning({ id: teacherRegistrations.id });

  await writeAuditEvent(tx, {
    schoolId: input.schoolId,
    actorUserId: input.actorUserId,
    actorMembershipId: input.actorMembershipId,
    action: "TEACHER_REGISTRATION_CREATED",
    entityType: "SCHOOL_MEMBERSHIP",
    entityId: membership.id,
    metadata: { existingAccount: true, registeredElsewhere: true },
  });

  return { registrationId: registration.id, knownTeacher: true as const };
}

/**
 * Authorizes a mobile number to join the acting admin's school.
 *
 * No account is created: the admin is only asserting "this number may join us".
 *
 * Two outcomes, decided by what the platform already knows about the number:
 *
 *   - **Unknown number** — a registration row only. The person registers themselves, and
 *     their membership arrives through registration and the admin's approval as before.
 *   - **Known, already-registered teacher** — an account whose number is verified and whose
 *     registration completed at another school. That person has already proved the number
 *     and supplied their own details, so asking again would be busywork that the platform
 *     cannot honestly require. The membership is created directly in
 *     `PENDING_ADMIN_APPROVAL`, using the identity and the name they gave at the school they
 *     registered at, and the registration row is recorded as claimed against it. Access is
 *     still not granted: it starts pending, and the admin's approval is still the only thing
 *     that activates it.
 *
 * Neither path creates a second identity for the number, and neither touches the person's
 * memberships at any other school.
 */
export async function registerTeacherMobile(options: { headers: Headers; input: RegisterTeacherMobileInput }) {
  const context = await requireTeacherManagementAccess(options.headers);
  const input = registerTeacherMobileSchema.parse(options.input);
  const mobile = normalizeIranianMobile(input.mobile) ?? input.mobile;

  return getDb().transaction(async (tx) => {
    try {
      // Read only, so nothing about the person's other schools or memberships is touched
      // by this school authorizing their number.
      const { account, profile } = await resolveRegisteredTeacher(tx, mobile);

      if (account && profile) {
        return await admitRegisteredTeacher(tx, {
          schoolId: context.schoolId,
          actorUserId: context.userId,
          actorMembershipId: context.membershipId,
          phoneNumber: mobile,
          userId: account.id,
          profile,
        });
      }

      const [registration] = await tx
        .insert(teacherRegistrations)
        .values({
          schoolId: context.schoolId,
          phoneNumber: mobile,
          status: "PENDING",
          createdByUserId: context.userId,
        })
        .returning({ id: teacherRegistrations.id, phoneNumber: teacherRegistrations.phoneNumber });

      await writeAuditEvent(tx, {
        schoolId: context.schoolId,
        actorUserId: context.userId,
        actorMembershipId: context.membershipId,
        action: "TEACHER_REGISTRATION_CREATED",
        entityType: "TEACHER_REGISTRATION",
        entityId: registration.id,
        // The number is the record's own key; repeating it in metadata would put
        // contact details in the audit trail for no benefit. Whether an account already
        // existed is the one fact worth keeping, because it is what the list will show.
        metadata: { existingAccount: Boolean(account) },
      });

      return { registrationId: registration.id, knownTeacher: false };
    } catch (error) {
      if (error instanceof Error && error.message === MEMBERSHIP_PLATFORM_CONFLICT_MESSAGE) throw error;
      if (postgresErrorCode(error) === UNIQUE_VIOLATION && postgresErrorDetail(error).includes("school_memberships_school_user_unique")) {
        throw new Error("This person already belongs to this school.");
      }
      databaseConflict(error, "The mobile number could not be registered.");
    }
  });
}

/**
 * Authorizes several mobile numbers in one operation.
 *
 * Written as one transaction rather than a loop of `registerTeacherMobile` calls, for
 * two reasons. The duplicates have to be judged against the school's rows *and* against
 * each other, and a batch of individual transactions would let the second half of the
 * list see a state the first half had already committed to — which is fine — but would
 * also mean a failure partway through leaves some numbers registered and some not, with
 * no record the caller can act on. And the check for "already registered here" is one
 * read of the whole batch instead of one read per number.
 *
 * One bad number does not fail the batch. Each entry is classified first — invalid,
 * duplicated within the pasted list, already authorized — and only the ones that survive
 * all three are written; everything else comes back in `rejected` with its reason, so
 * the administrator can see exactly what happened to each. A single typo in a list of
 * twenty must not cost them the other nineteen.
 *
 * The `teacher_registrations_school_phone_unique` index is the final authority and is
 * still there: the read above is what produces the per-number reason, but two concurrent
 * batches racing on the same number are decided by the index, and one of them meets the
 * generic duplicate refusal rather than a clean per-entry rejection. That is the correct
 * trade — resolving it would mean serializing every batch — and the outcome is still no
 * duplicate row.
 */
export async function registerTeacherMobiles(options: { headers: Headers; input: BulkRegisterTeacherMobilesInput }) {
  const context = await requireTeacherManagementAccess(options.headers);
  const input = bulkRegisterTeacherMobilesSchema.parse(options.input);
  const candidates = classifyMobileInput(input.mobiles);
  const valid = candidates.filter((candidate) => candidate.reason === null && candidate.mobile !== null);

  // The one read that turns "not yet known to be a duplicate" into a verdict. Scoped to
  // the school, so a number authorized at another school does not block this one: a
  // teacher may legitimately be on two schools' lists.
  //
  // The `REVOKED` exclusion mirrors the index this check is standing in for.
  // `teacher_registrations_school_phone_unique` is partial — `where status <> 'REVOKED'` —
  // because withdrawing an authorization frees the number to be authorized again. A check
  // that counted a legacy revoked row would report a number as taken that the index would
  // happily accept, refusing a registration the school is entitled to make.
  const existingRows = valid.length === 0
    ? []
    : await getDb()
      .select({ phoneNumber: teacherRegistrations.phoneNumber })
      .from(teacherRegistrations)
      .where(and(
        eq(teacherRegistrations.schoolId, context.schoolId),
        inArray(teacherRegistrations.phoneNumber, valid.map((candidate) => candidate.mobile as string)),
        ne(teacherRegistrations.status, "REVOKED"),
      ));
  const alreadyRegistered = new Set(existingRows.map((row) => row.phoneNumber));

  const toWrite: string[] = [];
  const rejected: BulkRegistrationOutcome["rejected"] = [];
  for (const candidate of candidates) {
    if (candidate.reason !== null) {
      rejected.push({ raw: candidate.raw, mobile: candidate.mobile, reason: candidate.reason });
      continue;
    }
    if (alreadyRegistered.has(candidate.mobile as string)) {
      rejected.push({ raw: candidate.raw, mobile: candidate.mobile, reason: "ALREADY_REGISTERED" });
      continue;
    }
    toWrite.push(candidate.mobile as string);
  }

  if (toWrite.length === 0) return { added: [], rejected } satisfies BulkRegistrationOutcome;

  return getDb().transaction(async (tx) => {
    // Each number is resolved on its own because each may be in a different state: one may
    // be a teacher the platform already knows, another a plain invitation. Both are the
    // same operation to the administrator, so one bad number must not lose the rest — but
    // a direct admission writes a membership, which the insert below does not, so the two
    // are separated rather than forced through one statement.
    const added: BulkRegistrationOutcome["added"] = [];
    const pendingNumbers: string[] = [];
    const admittedNumbers: string[] = [];

    for (const phoneNumber of toWrite) {
      const { account, profile } = await resolveRegisteredTeacher(tx, phoneNumber);
      if (account && profile) {
        try {
          await admitRegisteredTeacher(tx, {
            schoolId: context.schoolId,
            actorUserId: context.userId,
            actorMembershipId: context.membershipId,
            phoneNumber,
            userId: account.id,
            profile,
          });
          admittedNumbers.push(phoneNumber);
          added.push({ mobile: phoneNumber, admittedTeacher: true });
        } catch (error) {
          // A number that cannot be admitted must not cost the rest of the batch. Its own
          // reason is reported, which is what the interface renders per entry.
          if (error instanceof Error && error.message === MEMBERSHIP_PLATFORM_CONFLICT_MESSAGE) {
            rejected.push({ raw: phoneNumber, mobile: phoneNumber, reason: "UNSUPPORTED_ACCOUNT" });
            continue;
          }
          throw error;
        }
      } else {
        pendingNumbers.push(phoneNumber);
        added.push({ mobile: phoneNumber, admittedTeacher: false });
      }
    }

    if (pendingNumbers.length > 0) {
      await tx
        .insert(teacherRegistrations)
        .values(pendingNumbers.map((phoneNumber) => ({
          schoolId: context.schoolId,
          phoneNumber,
          status: "PENDING" as const,
          createdByUserId: context.userId,
        })));
    }

    // One audit event for the batch rather than one per number: the administrator
    // performed one operation, and the numbers are the record's own key, so repeating
    // them in metadata would put contact details in the trail for no benefit. The counts
    // are what the trail needs to say, and the admissions are counted separately because
    // they wrote a membership rather than an invitation.
    await writeAuditEvent(tx, {
      schoolId: context.schoolId,
      actorUserId: context.userId,
      actorMembershipId: context.membershipId,
      action: "TEACHER_REGISTRATIONS_BULK_CREATED",
      entityType: "TEACHER_REGISTRATION",
      entityId: context.schoolId,
      metadata: { added: pendingNumbers.length, admitted: admittedNumbers.length, rejected: rejected.length },
    });

    return { added, rejected } satisfies BulkRegistrationOutcome;
  });
}

/**
 * Corrects the number while it is still unclaimed.
 *
 * Verified before the write rather than relying on the conditional update alone,
 * so the admin gets a sentence explaining *why* rather than a silent no-op. The
 * number is the teacher's login identity the moment they register, so changing it
 * afterwards would be an identity operation, not an authorization one.
 */
export async function updateRegistrationMobile(options: { headers: Headers; input: UpdateRegistrationMobileInput }) {
  const context = await requireTeacherManagementAccess(options.headers);
  const input = updateRegistrationMobileSchema.parse(options.input);
  const mobile = normalizeIranianMobile(input.mobile) ?? input.mobile;

  return getDb().transaction(async (tx) => {
    try {
      const registration = await resolveRegistration(tx, context.schoolId, input.registrationId);
      if (!registration) throw new Error("Teacher registration not found.");
      if (registration.status === "CLAIMED") {
        throw new Error("A registered teacher's mobile number cannot be changed here.");
      }
      // A legacy `REVOKED` row is no longer an invitation, so it can be deleted but
      // not corrected; correcting it would silently re-authorize the number.
      if (registration.status !== "PENDING") throw new Error("This registration can no longer be changed.");
      if (registration.phoneNumber === mobile) throw new Error("This is already the registered mobile number.");

      await tx
        .update(teacherRegistrations)
        .set({ phoneNumber: mobile, updatedAt: new Date() })
        .where(and(eq(teacherRegistrations.id, registration.id), eq(teacherRegistrations.schoolId, context.schoolId)));

      await writeAuditEvent(tx, {
        schoolId: context.schoolId,
        actorUserId: context.userId,
        actorMembershipId: context.membershipId,
        action: "TEACHER_REGISTRATION_MOBILE_UPDATED",
        entityType: "TEACHER_REGISTRATION",
        entityId: registration.id,
        metadata: {},
      });

      return { registrationId: registration.id };
    } catch (error) {
      databaseConflict(error, "The mobile number could not be updated.");
    }
  });
}

/**
 * Deletes an authorized-but-unclaimed number.
 *
 * A hard delete, not a status change: the record is the admin's own assertion
 * about a number nobody has claimed, so withdrawing it should leave nothing
 * behind — and nothing can be orphaned, because an unclaimed row has no
 * membership, no profile, and no account. The partial unique index excludes
 * `REVOKED`, so deleting also frees the number to be authorized again.
 *
 * Refused once claimed: at that point the person has an account, a membership,
 * and a profile, and ending their access is deactivation rather than deletion
 * (ADR-012). The audit event is written first, inside the same transaction, so the
 * record of the withdrawal survives the row it describes.
 */
export async function deleteRegistration(options: { headers: Headers; input: { registrationId: string } }) {
  const context = await requireTeacherManagementAccess(options.headers);
  const input = deleteRegistrationSchema.parse(options.input);

  return getDb().transaction(async (tx) => {
    const registration = await resolveRegistration(tx, context.schoolId, input.registrationId);
    if (!registration) throw new Error("Teacher registration not found.");
    if (registration.status === "CLAIMED") {
      throw new Error("A registered teacher cannot be deleted here. Deactivate them instead.");
    }

    await writeAuditEvent(tx, {
      schoolId: context.schoolId,
      actorUserId: context.userId,
      actorMembershipId: context.membershipId,
      action: "TEACHER_REGISTRATION_DELETED",
      entityType: "TEACHER_REGISTRATION",
      entityId: registration.id,
      // The number is gone from the row it described, so the audit trail is the
      // only place it still exists. Recorded as a hash-free last-four form so the
      // trail can be matched to a complaint without storing a full number.
      metadata: { mobileLastFour: registration.phoneNumber.slice(-4) },
    });

    const deleted = await tx
      .delete(teacherRegistrations)
      .where(and(
        eq(teacherRegistrations.id, registration.id),
        eq(teacherRegistrations.schoolId, context.schoolId),
        // Compare-and-set on the status just read, so a concurrent registration
        // completing between the check and the delete cannot be destroyed.
        eq(teacherRegistrations.status, registration.status),
      ))
      .returning({ id: teacherRegistrations.id });

    if (deleted.length === 0) throw new Error("This registration changed while it was being deleted.");

    return { registrationId: registration.id };
  });
}

// ---------------------------------------------------------------------------
// School Admin: the single status transition
// ---------------------------------------------------------------------------

/**
 * Moves a teacher's access to a new membership status.
 *
 * Approval, rejection, deactivation, and reactivation are one operation: only
 * `ACTIVE` grants school access, so approving a pending registration *is*
 * activating the teacher, and undoing a rejection is the same transition. Keeping
 * them separate services meant three copies of the same guard, three audit action
 * names, and three places for the rules to drift apart; the rules now live in the
 * transition matrix in `./status` and are applied here once.
 *
 * Approval additionally records the teacher's mandatory weekly hours, in the same
 * transaction, because the two facts are one decision: an active teacher with no
 * obligation cannot be put on a timetable, so approving without a figure would
 * hand the admin a request they would immediately have to make again. A figure is
 * therefore required when the target is `ACTIVE` and the teacher does not already
 * have one — a reactivation keeps the obligation already on file rather than
 * asking for it a second time.
 *
 * The update is a compare-and-set on the status just read, so a concurrent
 * decision cannot be overwritten by a stale one — the loser gets a clear sentence
 * instead of silently winning.
 */
export async function setTeacherStatus(options: { headers: Headers; input: SetTeacherStatusInput }) {
  const context = await requireTeacherManagementAccess(options.headers);
  const input = setTeacherStatusSchema.parse(options.input);

  return getDb().transaction(async (tx) => {
    const resolved = await resolveRegistrationMembership(tx, context.schoolId, input.registrationId);
    if (!resolved) throw new Error("This teacher has not registered yet.");
    if (resolved.role !== "TEACHER") throw new Error("Teacher registration not found.");
    // A School Admin administers teachers, not their own access.
    if (resolved.userId === context.userId) throw new Error("A School Admin cannot change their own membership status.");

    const from = resolved.status as MembershipStatus;
    if (!canTransitionTeacherStatus(from, input.status)) {
      throw new Error(`Invalid teacher status transition: ${from} to ${input.status}.`);
    }

    // Into ACTIVE is the moment the obligation is established, so the year and any
    // existing figure are resolved only for that direction.
    let yearId: string | null = null;
    let existingHours: number | null = null;
    if (input.status === "ACTIVE") {
      const [year] = await tx
        .select({ id: schoolAcademicYears.id })
        .from(schoolAcademicYears)
        .where(and(eq(schoolAcademicYears.schoolId, context.schoolId), eq(schoolAcademicYears.status, "ACTIVE")))
        .limit(1);
      if (!year) throw new Error(NO_ACTIVE_YEAR_MESSAGE);
      yearId = year.id;
      const [existing] = await tx
        .select({ requiredWeeklyHours: teacherWeeklyHourRequirements.requiredWeeklyHours })
        .from(teacherWeeklyHourRequirements)
        .where(and(
          eq(teacherWeeklyHourRequirements.schoolId, context.schoolId),
          eq(teacherWeeklyHourRequirements.academicYearId, year.id),
          eq(teacherWeeklyHourRequirements.teacherMembershipId, resolved.membershipId),
        ))
        .limit(1);
      existingHours = existing?.requiredWeeklyHours ?? null;
      // Required only when nothing is on file. A reactivated teacher keeps the
      // figure they were given at approval.
      if (!isSchedulable(existingHours) && input.requiredWeeklyHours === undefined) {
        throw new Error(MISSING_HOURS_ON_APPROVAL_MESSAGE);
      }
    }

    const now = new Date();
    const updated = await tx
      .update(schoolMemberships)
      .set({
        status: input.status,
        suspendedAt: input.status === "SUSPENDED" ? now : null,
        // Never revoked: ending a teacher's access is suspension, and a rejected
        // registration is a decision the admin can still reverse from this screen.
        revokedAt: null,
        updatedAt: now,
      })
      .where(and(
        eq(schoolMemberships.id, resolved.membershipId),
        eq(schoolMemberships.schoolId, context.schoolId),
        eq(schoolMemberships.status, from),
      ))
      .returning({ id: schoolMemberships.id });

    if (updated.length === 0) throw new Error("Teacher status changed concurrently. Reload the page and try again.");

    // The hours are written after the status, inside the same transaction, so a
    // failure to record them cannot leave an approved teacher without an
    // obligation.
    let requiredWeeklyHours = existingHours;
    if (input.status === "ACTIVE" && yearId && input.requiredWeeklyHours !== undefined) {
      requiredWeeklyHours = await upsertWeeklyHours(tx, {
        schoolId: context.schoolId,
        academicYearId: yearId,
        teacherMembershipId: resolved.membershipId,
        requiredWeeklyHours: input.requiredWeeklyHours,
      });
    }

    const decision = teacherDecisionFor(from, input.status);
    await writeAuditEvent(tx, {
      schoolId: context.schoolId,
      actorUserId: context.userId,
      actorMembershipId: context.membershipId,
      action: "TEACHER_STATUS_CHANGED",
      entityType: "SCHOOL_MEMBERSHIP",
      entityId: resolved.membershipId,
      metadata: {
        decision,
        from,
        to: input.status,
        targetUserId: resolved.userId,
        ...(requiredWeeklyHours === null ? {} : { requiredWeeklyHours }),
      },
    });

    return { registrationId: input.registrationId, status: input.status, decision, requiredWeeklyHours };
  });
}

/**
 * Records a teacher's mandatory weekly hours, or corrects an existing figure.
 *
 * Upserted rather than inserted, because the obligation is one number per teacher
 * per academic year: a second call is a correction of the same fact, and letting
 * two rows exist would make "what does this teacher owe" ambiguous.
 */
export async function setTeacherWeeklyHours(options: { headers: Headers; input: SetTeacherWeeklyHoursInput }) {
  const context = await requireTeacherManagementAccess(options.headers);
  const input = setTeacherWeeklyHoursSchema.parse(options.input);

  return getDb().transaction(async (tx) => {
    const resolved = await resolveRegistrationMembership(tx, context.schoolId, input.registrationId);
    if (!resolved) throw new Error("This teacher has not registered yet.");
    if (resolved.role !== "TEACHER") throw new Error("Teacher registration not found.");

    const [year] = await tx
      .select({ id: schoolAcademicYears.id, name: schoolAcademicYears.name })
      .from(schoolAcademicYears)
      .where(and(eq(schoolAcademicYears.schoolId, context.schoolId), eq(schoolAcademicYears.status, "ACTIVE")))
      .limit(1);
    if (!year) throw new Error(NO_ACTIVE_YEAR_MESSAGE);

    const requiredWeeklyHours = await upsertWeeklyHours(tx, {
      schoolId: context.schoolId,
      academicYearId: year.id,
      teacherMembershipId: resolved.membershipId,
      requiredWeeklyHours: input.requiredWeeklyHours,
    });

    await writeAuditEvent(tx, {
      schoolId: context.schoolId,
      actorUserId: context.userId,
      actorMembershipId: context.membershipId,
      action: "TEACHER_WEEKLY_HOURS_SET",
      entityType: "SCHOOL_MEMBERSHIP",
      entityId: resolved.membershipId,
      metadata: { academicYearId: year.id, requiredWeeklyHours, targetUserId: resolved.userId },
    });

    return { registrationId: input.registrationId, requiredWeeklyHours };
  });
}

/** Edits the details the teacher supplied, keeping the account name in step. */
export async function updateTeacher(options: { headers: Headers; input: UpdateTeacherInput }) {
  const context = await requireTeacherManagementAccess(options.headers);
  const input = updateTeacherSchema.parse(options.input);

  return withProvisioningTransaction(async (tx, authContext) => {
    try {
      const resolved = await resolveRegistrationMembership(tx, context.schoolId, input.registrationId);
      if (!resolved) throw new Error("This teacher has not registered yet.");

      const [profile] = await tx
        .update(teacherProfiles)
        .set({
          firstName: input.firstName,
          lastName: input.lastName,
          personnelCode: input.personnelCode,
          updatedAt: new Date(),
        })
        .where(and(eq(teacherProfiles.membershipId, resolved.membershipId), eq(teacherProfiles.schoolId, context.schoolId)))
        .returning({ id: teacherProfiles.id });

      if (!profile) throw new Error("Teacher profile not found.");

      // The profile and the account name are one fact; keep Better Auth's copy in
      // step so a session lookup never disagrees with the teacher list.
      await authContext.internalAdapter.updateUser(resolved.userId, {
        name: `${input.firstName} ${input.lastName}`,
      });

      await writeAuditEvent(tx, {
        schoolId: context.schoolId,
        actorUserId: context.userId,
        actorMembershipId: context.membershipId,
        action: "TEACHER_UPDATED",
        entityType: "SCHOOL_MEMBERSHIP",
        entityId: resolved.membershipId,
        metadata: { targetUserId: resolved.userId },
      });

      return { registrationId: input.registrationId };
    } catch (error) {
      databaseConflict(error, "Teacher could not be updated.");
    }
  });
}

// ---------------------------------------------------------------------------
// Public registration (anonymous)
// ---------------------------------------------------------------------------

/**
 * Sends a registration code to a number a school has authorized.
 *
 * Returns whether a code was sent, but never which school authorized the number:
 * that is only revealed once the number is proven at completion. An unauthorized
 * number is reported as such rather than silently accepted, because the spec asks
 * the flow to prevent registration — see the tradeoff note in the plan.
 */
export async function requestTeacherRegistrationCode(options: { input: { mobile: string } }) {
  const parsed = registerTeacherMobileSchema.pick({ mobile: true }).parse({ mobile: options.input.mobile });
  const mobile = parsed.mobile as string;

  const authorizations = await getDb()
    .select({ id: teacherRegistrations.id })
    .from(teacherRegistrations)
    .where(and(
      eq(teacherRegistrations.phoneNumber, mobile),
      eq(teacherRegistrations.status, "PENDING"),
    ));

  if (authorizations.length === 0) return { sent: false as const };

  // Person-level challenge: the OTP proves the mobile, and school resolution
  // happens at completion, so no tenant is attached here.
  await requestOtp({ purpose: "TEACHER_REGISTRATION", mobile });

  return { sent: true as const };
}

export type CompletedRegistration = {
  userId: string;
  schoolNames: string[];
  alreadyRegistered: boolean;
};

/**
 * Completes registration: proves the number, creates the identity, and claims every
 * school that authorized it.
 *
 * Everything is one transaction, so a failure cannot leave a half-registered
 * identity. The client supplies no school: the authorizations are resolved from
 * the verified number, and a membership is created only for a school that actually
 * authorized it.
 */
export async function completeTeacherRegistration(options: { input: CompleteTeacherRegistrationInput }): Promise<CompletedRegistration> {
  const input = completeTeacherRegistrationSchema.parse(options.input);
  const mobile = normalizeIranianMobile(input.mobile) ?? input.mobile;

  // Proves the number and consumes the code before the transaction opens, so the
  // attempt ceiling holds and the transaction stays short.
  await assertRegistrationCode(mobile, input.code);

  // Ownership of the number is now established, so the rest can proceed. If it turns
  // out that no school authorized the number, the consumed code simply cannot be
  // reused, which is the correct outcome for someone probing an unauthorized number.
  return withProvisioningTransaction(async (tx, authContext) => {
    try {
      // Lock the authorizations so a concurrent completion cannot claim the same one twice.
      const authorizations = await tx
        .select({ id: teacherRegistrations.id, schoolId: teacherRegistrations.schoolId })
        .from(teacherRegistrations)
        .where(and(eq(teacherRegistrations.phoneNumber, mobile), eq(teacherRegistrations.status, "PENDING")))
        .for("update");

      if (authorizations.length === 0) throw new Error("No school has authorized this mobile number.");

      // One global identity per number: reuse an existing account rather than
      // duplicating the person.
      const [existing] = await tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.phoneNumber, mobile))
        .limit(1)
        .for("update");

      let userId: string;
      let alreadyRegistered = false;

      if (existing) {
        userId = existing.id;
        alreadyRegistered = true;
      } else {
        const created = await authContext.internalAdapter.createUser(
          {
            name: `${input.firstName} ${input.lastName}`,
            email: mobileAccountEmail(mobile),
            emailVerified: false,
            image: null,
            phoneNumber: mobile,
            // The number was proven by the code above, so it is verified. No
            // credential is linked here yet.
            phoneNumberVerified: true,
          },
          { method: "phone-number" },
        );
        userId = created.id;
      }

      // Link a credential only if the person does not already have one, so a second
      // registration at another school cannot silently reset a password.
      const [credential] = await tx
        .select({ id: accounts.id })
        .from(accounts)
        .where(and(eq(accounts.userId, userId), eq(accounts.providerId, "credential")))
        .limit(1);

      if (!credential) {
        await authContext.internalAdapter.linkAccount({
          userId,
          providerId: "credential",
          accountId: userId,
          password: await authContext.password.hash(input.password),
        });
      }

      const schoolNames: string[] = [];

      for (const authorization of authorizations) {
        const [existingMembership] = await tx
          .select({ id: schoolMemberships.id })
          .from(schoolMemberships)
          .where(and(eq(schoolMemberships.schoolId, authorization.schoolId), eq(schoolMemberships.userId, userId)))
          .limit(1);

        if (existingMembership) {
          // Already a member of that school (e.g. re-registering): leave the existing
          // membership's state alone and just mark this authorization claimed.
          await tx
            .update(teacherRegistrations)
            .set({ status: "CLAIMED", membershipId: existingMembership.id, claimedAt: new Date(), updatedAt: new Date() })
            .where(eq(teacherRegistrations.id, authorization.id));
          continue;
        }

        const [membership] = await tx
          .insert(schoolMemberships)
          .values({
            schoolId: authorization.schoolId,
            userId,
            // Hard-coded: the role is not an input, and every self-registration is a
            // teacher.
            role: "TEACHER",
            // Stated explicitly rather than relying on the column default: access
            // requires ACTIVE, and a registration must never start there.
            status: "PENDING_ADMIN_APPROVAL",
          })
          .returning({ id: schoolMemberships.id });

        await tx.insert(teacherProfiles).values({
          schoolId: authorization.schoolId,
          membershipId: membership.id,
          firstName: input.firstName,
          lastName: input.lastName,
          // Supplied by the teacher themselves. Applied at each authorizing school,
          // whose partial unique index still governs whether it is free there; a
          // clash surfaces as a conflict the person can act on by changing the code.
          personnelCode: input.personnelCode,
        });

        await tx
          .update(teacherRegistrations)
          .set({ status: "CLAIMED", membershipId: membership.id, claimedAt: new Date(), updatedAt: new Date() })
          .where(eq(teacherRegistrations.id, authorization.id));

        // Loaded for the completion message only; the school name is what the person
        // is told they are awaiting approval from.
        const [school] = await tx
          .select({ name: schools.name })
          .from(schools)
          .where(eq(schools.id, authorization.schoolId))
          .limit(1);
        if (school) schoolNames.push(school.name);
      }

      await writeAuditEvent(tx, {
        // Platform-level: this action may span several schools, so it is recorded
        // once against the person rather than duplicated per school.
        schoolId: null,
        actorUserId: userId,
        action: "TEACHER_REGISTRATION_COMPLETED",
        entityType: "USER",
        entityId: userId,
        metadata: { schoolCount: authorizations.length },
      });

      return { userId, schoolNames, alreadyRegistered };
    } catch (error) {
      databaseConflict(error, "Registration could not be completed.");
    }
  });
}
