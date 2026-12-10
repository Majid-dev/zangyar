import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

vi.mock("server-only", () => ({}));

import { executeAction } from "./execute";
import { actionFailure, actionSuccess, fieldErrorFor, isActionFailure, isActionSuccess } from "./result";
import { safeLogMessage } from "./messages";

describe("action result helpers", () => {
  it("narrows success and failure", () => {
    const success = actionSuccess({ id: "1" }, "ذخیره شد");
    const failure = actionFailure("validation", "خطا", { name: ["الزامی است"] });

    expect(isActionSuccess(success)).toBe(true);
    expect(isActionFailure(success)).toBe(false);
    expect(isActionFailure(failure)).toBe(true);
    expect(isActionSuccess(failure)).toBe(false);
  });

  it("treats null state as neither", () => {
    expect(isActionSuccess(null)).toBe(false);
    expect(isActionFailure(null)).toBe(false);
  });

  it("reads the first field error", () => {
    const failure = actionFailure("validation", "خطا", { admissionNumber: ["الزامی است", "تکراری است"] });
    expect(fieldErrorFor(failure, "admissionNumber")).toBe("الزامی است");
    expect(fieldErrorFor(failure, "unknown")).toBeUndefined();
    expect(fieldErrorFor(null, "admissionNumber")).toBeUndefined();
  });
});

describe("executeAction", () => {
  it("returns success data with the message", async () => {
    const result = await executeAction(async () => ({ id: "abc" }), "ثبت شد");
    expect(result).toEqual({ ok: true, data: { id: "abc" }, message: "ثبت شد" });
  });

  it("maps a ZodError to per-field validation errors", async () => {
    const schema = z.object({ name: z.string().min(1, "نام الزامی است"), code: z.string().min(1, "کد الزامی است") });
    const result = await executeAction(async () => schema.parse({ name: "", code: "" }));

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.kind).toBe("validation");
    expect(result.fieldErrors?.name).toEqual(["نام الزامی است"]);
    expect(result.fieldErrors?.code).toEqual(["کد الزامی است"]);
  });

  it("translates known domain errors to Persian", async () => {
    const result = await executeAction(async () => {
      throw new Error("Student not found.");
    });
    expect(result).toEqual({ ok: false, kind: "server", message: "دانش‌آموز پیدا نشد." });
  });

  it("classifies unique-violation messages as conflicts", async () => {
    const result = await executeAction(async () => {
      throw new Error("A record with these unique values already exists.");
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.kind).toBe("conflict");
    expect(result.message).toBe("رکوردی با این مقادیر تکراری از قبل وجود دارد.");
  });

  it("translates enrollment overlap as a conflict", async () => {
    const result = await executeAction(async () => {
      throw new Error("Enrollment dates overlap an existing enrollment.");
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.kind).toBe("conflict");
    expect(result.message).toBe("این بازه با یک ثبت‌نام قبلی هم‌پوشانی دارد.");
  });

  it("names the year already active, rather than reporting a generic failure", async () => {
    // Activating a second year is refused by the one-active-per-school index, and the
    // service states the rule ahead of it so the year in the way can be named. The
    // placeholder sentence is matched by prefix, so both the named and unnamed forms have
    // to reach the operator as a *translated* sentence — a failure that reached the
    // generic handler instead is what this guards against, and it is also what happened
    // before the message existed.
    const named = await executeAction(async () => {
      throw new Error("Another academic year is already active: سال تحصیلی ۱۴۰۵–۱۴۰۶");
    });
    expect(named.ok).toBe(false);
    if (named.ok) return;
    expect(named.message).toContain("سال تحصیلی ۱۴۰۵–۱۴۰۶");
    expect(named.message).toContain("فعال");
    // Not the generic sentence, which is the failure mode this test exists for.
    expect(named.message).not.toBe("انجام این عملیات ممکن نشد. لطفاً دوباره تلاش کنید.");

    const unnamed = await executeAction(async () => {
      throw new Error("Another academic year is already active.");
    });
    expect(unnamed.ok).toBe(false);
    if (unnamed.ok) return;
    expect(unnamed.message).toBe("سال تحصیلی دیگری از قبل فعال است. ابتدا آن را ببندید، سپس این سال را فعال کنید.");
  });

  it("translates the academic-year range and code refusals", async () => {
    for (const [raw, expected] of [
      ["Academic year range overlaps another year.", "بازه زمانی انتخاب‌شده با سال تحصیلی دیگری هم‌پوشانی دارد."],
      ["This academic year code is already used in this school.", "این کد سال تحصیلی قبلاً ثبت شده است."],
      ["Academic year is not available for classrooms.", "سال تحصیلی انتخاب‌شده برای ساخت کلاس در دسترس نیست."],
    ] as const) {
      const result = await executeAction(async () => { throw new Error(raw); });
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.message).toBe(expected);
    }
  });

  it("never leaks an unmapped internal message", async () => {
    const result = await executeAction(async () => {
      throw new Error("relation \"students\" does not exist at character 42");
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.message).toBe("انجام این عملیات ممکن نشد. لطفاً دوباره تلاش کنید.");
    expect(result.message).not.toContain("students");
  });

  it("handles a thrown non-Error value", async () => {
    const result = await executeAction(async () => {
      throw "boom";
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.message).toBe("خطای غیرمنتظره در انجام عملیات رخ داد.");
  });
});

describe("safeLogMessage", () => {
  it("reports a postgres failure by its code and constraint, never its params", () => {
    // The shape Drizzle produces: the message embeds the bound values, which for a failed
    // outbox insert are the SMS body and the guardian's number.
    const error = Object.assign(new Error(
      "Failed query: insert into \"notification_outbox\" (\"message\", \"recipient_mobile\") values ($1, $2)\nparams: 09121234567,زنگ‌یار: آرین احمدی غایب بود",
    ), { name: "DrizzleQueryError", cause: Object.assign(new Error("duplicate"), { code: "23505", constraint: "notification_outbox_school_idempotency_unique" }) });

    const line = safeLogMessage(error);

    expect(line).toContain("23505");
    expect(line).toContain("notification_outbox_school_idempotency_unique");
    expect(line).not.toContain("09121234567");
    expect(line).not.toContain("آرین احمدی");
  });

  it("strips a params tail even when the error carries no code", () => {
    const error = new Error("Failed query: select 1\nparams: something-private");

    const line = safeLogMessage(error);

    expect(line).toContain("[params omitted]");
    expect(line).not.toContain("something-private");
  });

  it("keeps an ordinary domain refusal readable", () => {
    expect(safeLogMessage(new Error("School is not operational."))).toBe("Error: School is not operational.");
  });

  it("handles a thrown non-Error value", () => {
    expect(safeLogMessage("boom")).toBe("boom");
  });
});
