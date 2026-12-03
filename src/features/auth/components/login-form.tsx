"use client";

import { useRouter } from "next/navigation";
import { useId, useState } from "react";

import { buttonClasses } from "@/components/ui/button";
import { DigitsInput } from "@/components/ui/digit-input";
import { PasswordInput } from "@/components/ui/password-field";
import { normalizeIranianMobile } from "@/lib/mobile";
import { signIn } from "@/lib/auth/client";
import { loginWithOtp, requestOtpCode } from "@/lib/auth/otp-client";

type Failure = { message: string; field?: "mobile" | "password" | "code" | "form" };
type Mode = "password" | "otp";

/**
 * Sign-in surface.
 *
 * Two paths: mobile + password (the original), and mobile + one-time code. The
 * login identity is the mobile number either way. Failures stay deliberately
 * generic — the form never reveals whether a mobile number has an account.
 *
 * Every handler clears its pending flag in a `finally` rather than on the success
 * path. A fetch that rejects — a dropped mobile connection, or the request aborted
 * because the browser backgrounded the tab — would otherwise leave `pending` true
 * forever, and since it disables both submit buttons the form would be left
 * permanently inert with no error shown. `finally` also covers a throw from the
 * auth client itself, which rejects rather than returning an `error`.
 *
 * The two numeric fields are `DigitsInput`s, so a number typed on a Persian keyboard
 * arrives in the same canonical spelling the account was stored under, and neither a
 * letter nor a space can be entered at all. The password keeps its reveal toggle: a
 * failed sign-in that is actually a mistyped character is the most common way this
 * form is used a second time.
 */
export function LoginForm() {
  const router = useRouter();
  const mobileId = useId();
  const passwordId = useId();
  const codeId = useId();

  const [mode, setMode] = useState<Mode>("password");
  const [mobile, setMobile] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [pending, setPending] = useState(false);
  const [codeSent, setCodeSent] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);

  function normalizedMobileOrFail() {
    const normalized = normalizeIranianMobile(mobile);
    if (!normalized || !/^09\d{9}$/.test(normalized)) {
      setFailure({ message: "شماره همراه باید با ۰۹ شروع شود و ۱۱ رقم باشد.", field: "mobile" });
      return null;
    }
    return normalized;
  }

  function switchMode(next: Mode) {
    setMode(next);
    setFailure(null);
    setCodeSent(false);
    setCode("");
  }

  async function onSubmitPassword(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;

    const normalized = normalizedMobileOrFail();
    if (!normalized) return;
    if (password.length === 0) {
      setFailure({ message: "گذرواژه را وارد کنید.", field: "password" });
      return;
    }

    setPending(true);
    setFailure(null);

    try {
      const { error } = await signIn.phoneNumber({ phoneNumber: normalized, password });

      if (error) {
        setFailure({
          message: error.status === 400 ? "شماره همراه واردشده معتبر نیست." : "شماره همراه یا گذرواژه درست نیست.",
          field: error.status === 400 ? "mobile" : "form",
        });
        return;
      }

      // Root routes by authority: a Platform Admin goes to /platform, everyone
      // else to /dashboard. Pushing /dashboard here would drop a platform-only
      // account on the school NO_SCHOOL state.
      router.push("/");
      router.refresh();
    } catch {
      // The request never completed. Reported as a form-level failure so the user
      // knows to retry, rather than silently returning to an enabled but unchanged
      // form that looks like it ignored the tap.
      setFailure({ message: "ارتباط با سامانه برقرار نشد. اتصال اینترنت را بررسی کنید و دوباره تلاش کنید.", field: "form" });
    } finally {
      setPending(false);
    }
  }

  async function onRequestCode() {
    if (pending) return;
    const normalized = normalizedMobileOrFail();
    if (!normalized) return;

    setPending(true);
    setFailure(null);

    try {
      // The endpoint answers the same way whether or not the number has an account,
      // so this message never confirms that an account exists.
      const result = await requestOtpCode({ purpose: "LOGIN", mobile: normalized });

      if (result.status === 429) {
        setFailure({ message: "تعداد درخواست کد زیاد بوده است. کمی بعد دوباره تلاش کنید.", field: "form" });
        return;
      }

      setCodeSent(true);
    } catch {
      setFailure({ message: "ارسال کد تأیید ممکن نشد. اتصال اینترنت را بررسی کنید و دوباره تلاش کنید.", field: "form" });
    } finally {
      setPending(false);
    }
  }

  async function onSubmitOtp(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;

    const normalized = normalizedMobileOrFail();
    if (!normalized) return;
    if (code.trim().length === 0) {
      setFailure({ message: "کد تأیید را وارد کنید.", field: "code" });
      return;
    }

    setPending(true);
    setFailure(null);

    try {
      const result = await loginWithOtp({ mobile: normalized, code: code.trim() });

      if (!result.ok) {
        setFailure({ message: "کد تأیید نامعتبر است یا منقضی شده است.", field: "code" });
        return;
      }

      // Same authority-based routing as the password path.
      router.push("/");
      router.refresh();
    } catch {
      setFailure({ message: "ارتباط با سامانه برقرار نشد. اتصال اینترنت را بررسی کنید و دوباره تلاش کنید.", field: "form" });
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="mt-8">
      {/* Two sign-in paths; the mobile number identifies the account either way. */}
      <div role="tablist" aria-label="روش ورود" className="flex gap-1 rounded-xl bg-sage/60 p-1">
        {([["password", "گذرواژه"], ["otp", "کد یک‌بارمصرف"]] as const).map(([value, label]) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={mode === value}
            onClick={() => switchMode(value)}
            disabled={pending}
            className={`min-h-9 flex-1 rounded-lg text-xs font-bold transition ${mode === value ? "bg-surface text-primary shadow-[0_2px_8px_rgba(23,59,87,0.08)]" : "text-muted hover:text-primary"}`}
          >
            {label}
          </button>
        ))}
      </div>

      {mode === "password" ? (
        <form onSubmit={onSubmitPassword} noValidate className="mt-6 grid gap-5">
          <MobileField id={mobileId} value={mobile} onChange={setMobile} disabled={pending} failure={failure} />
          <div className="grid gap-2">
            <label htmlFor={passwordId} className="text-sm font-bold text-primary">گذرواژه</label>
            <PasswordInput
              id={passwordId}
              name="password"
              label="گذرواژه"
              autoComplete="current-password"
              disabled={pending}
              value={password}
              invalid={failure?.field === "password"}
              onChange={setPassword}
            />
            {failure?.field === "password" ? <p role="alert" className="text-xs font-bold text-danger">{failure.message}</p> : null}
          </div>

          {failure?.field === "form" ? <FormError message={failure.message} /> : null}

          <button type="submit" disabled={pending} aria-busy={pending || undefined} className={buttonClasses({ size: "lg", className: "w-full" })}>
            {pending ? "در حال ورود…" : "ورود به زنگ‌یار"}
          </button>
        </form>
      ) : (
        <form onSubmit={onSubmitOtp} noValidate className="mt-6 grid gap-5">
          <MobileField id={mobileId} value={mobile} onChange={setMobile} disabled={pending} failure={failure} />

          <div className="grid gap-3">
            <button
              type="button"
              onClick={onRequestCode}
              disabled={pending}
              className={buttonClasses({ variant: "secondary", size: "md", className: "w-full" })}
            >
              {pending ? "در حال ارسال…" : codeSent ? "ارسال دوباره‌ی کد" : "ارسال کد تأیید"}
            </button>
            {codeSent ? (
              <p role="status" className="text-xs leading-6 text-muted">
                اگر این شماره در زنگ‌یار حساب داشته باشد، کد تأیید ارسال شده است.
              </p>
            ) : null}
          </div>

          <div className="grid gap-2">
            <label htmlFor={codeId} className="text-sm font-bold text-primary">کد تأیید</label>
            <DigitsInput
              id={codeId}
              name="code"
              autoComplete="one-time-code"
              required
              disabled={pending}
              value={code}
              onChange={setCode}
              maxLength={10}
              aria-invalid={failure?.field === "code" || undefined}
              className="min-h-12 border border-border bg-surface px-3.5 text-base tracking-[0.3em]"
            />
            {failure?.field === "code" ? <p role="alert" className="text-xs font-bold text-danger">{failure.message}</p> : null}
          </div>

          {failure?.field === "form" ? <FormError message={failure.message} /> : null}

          <button type="submit" disabled={pending} aria-busy={pending || undefined} className={buttonClasses({ size: "lg", className: "w-full" })}>
            {pending ? "در حال ورود…" : "ورود با کد تأیید"}
          </button>
        </form>
      )}

      <p className="mt-6 text-xs leading-6 text-muted">
        {mode === "password"
          ? "ورود فقط با شماره همراه مدیر یا دبیر مدرسه انجام می‌شود. اگر حساب ندارید، از مدیر مدرسه بخواهید شما را به مدرسه اضافه کند."
          : "کد یک‌بارمصرف به شماره همراه شما ارسال می‌شود. اگر کد را دریافت نکردید، از روش گذرواژه استفاده کنید."}
      </p>
    </div>
  );
}

function MobileField({ id, value, onChange, disabled, failure }: { id: string; value: string; onChange: (value: string) => void; disabled: boolean; failure: Failure | null }) {
  return (
    <div className="grid gap-2">
      <label htmlFor={id} className="text-sm font-bold text-primary">شماره همراه</label>
      <DigitsInput
        id={id}
        name="mobile"
        autoComplete="tel"
        required
        disabled={disabled}
        value={value}
        onChange={onChange}
        aria-invalid={failure?.field === "mobile" || undefined}
        aria-describedby={failure?.field === "mobile" ? `${id}-error` : undefined}
        placeholder="09120000000"
        maxLength={11}
        className="min-h-12 border border-border bg-surface px-3.5 text-base tracking-[0.06em]"
      />
      {failure?.field === "mobile" ? <p id={`${id}-error`} role="alert" className="text-xs font-bold text-danger">{failure.message}</p> : null}
    </div>
  );
}

function FormError({ message }: { message: string }) {
  return <p role="alert" className="rounded-xl border border-danger/25 bg-danger/8 px-3.5 py-3 text-sm font-bold leading-6 text-danger">{message}</p>;
}
