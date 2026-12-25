import { useState, type FormEvent } from "react";
import type {
  PortalIdentity,
  SessionResponse,
  SignInRequest,
} from "../../types/interview";
import { portalRequest, PortalRequestError } from "./portal-client";

export const portalAction =
  "inline-flex min-h-11 items-center justify-center rounded-md bg-build-red-700 px-4 py-2 text-sm font-semibold text-white hover:bg-build-red-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-build-red-700 disabled:opacity-50";

export const portalSecondary =
  "inline-flex min-h-11 items-center justify-center rounded-md border border-gray-300 bg-white px-3 py-2 text-sm font-semibold text-gray-800 hover:bg-gray-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-build-red-700 disabled:opacity-50";

const inputClass =
  "min-h-11 w-full rounded-md border border-gray-400 px-3 py-2 text-base text-gray-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-build-red-700";

export default function PortalSignIn({
  onSignIn,
  notice,
}: {
  onSignIn: (identity: PortalIdentity) => void;
  notice: string;
}) {
  const [kind, setKind] = useState<SignInRequest["kind"]>("candidate");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const credentials: SignInRequest =
      kind === "candidate"
        ? { kind, code: String(form.get("code") ?? "").trim() }
        : {
            kind,
            email: String(form.get("email") ?? "").trim(),
            password: String(form.get("password") ?? ""),
          };

    setError("");
    setSaving(true);
    try {
      const { identity } = await portalRequest<SessionResponse>(
        "/api/interview/session",
        { method: "POST", body: credentials },
      );
      onSignIn(identity);
    } catch (error) {
      setError(
        error instanceof PortalRequestError && error.status === 401
          ? "The sign-in details were invalid or have expired."
          : error instanceof Error
            ? error.message
            : "Could not sign in. Try again.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <section
      className="mx-auto max-w-md rounded-xl border border-gray-200 bg-white p-5 sm:p-8"
      aria-labelledby="sign-in-title"
    >
      <h2 id="sign-in-title" className="font-montserrat text-xl font-bold">
        Sign in
      </h2>
      {notice && (
        <p
          role="status"
          className="mt-3 rounded-md bg-gray-50 p-3 text-sm text-gray-800"
        >
          {notice}
        </p>
      )}
      <form className="mt-5 space-y-5" onSubmit={signIn}>
        <fieldset disabled={saving} className="space-y-2">
          <legend className="text-sm font-semibold text-gray-800">
            Sign in as
          </legend>
          <div className="grid grid-cols-2 gap-2">
            {(
              [
                ["candidate", "Interviewee"],
                ["interviewer", "Interviewer"],
              ] as const
            ).map(([option, label]) => (
              <label
                key={option}
                className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md border border-gray-300 px-3 text-sm font-medium has-[:checked]:border-build-red-700 has-[:checked]:bg-build-red-50"
              >
                <input
                  type="radio"
                  name="sign-in-as"
                  checked={kind === option}
                  onChange={() => {
                    setKind(option);
                    setError("");
                  }}
                  className="accent-build-red-700"
                />
                {label}
              </label>
            ))}
          </div>
        </fieldset>
        {kind === "candidate" ? (
          <label className="block space-y-2 text-sm font-semibold">
            Invitation code
            <input
              className={inputClass}
              name="code"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{7}"
              maxLength={7}
              title="Enter the seven-digit code from your invitation"
              aria-describedby="invitation-code-help"
              required
              disabled={saving}
            />
            <span
              id="invitation-code-help"
              className="block font-normal text-gray-600"
            >
              Enter the seven-digit code from your invitation.
            </span>
          </label>
        ) : (
          <div className="space-y-4">
            <label className="block space-y-2 text-sm font-semibold">
              Email
              <input
                className={inputClass}
                name="email"
                type="email"
                autoComplete="username"
                required
                disabled={saving}
              />
            </label>
            <label className="block space-y-2 text-sm font-semibold">
              Password
              <input
                className={inputClass}
                name="password"
                type="password"
                autoComplete="current-password"
                required
                disabled={saving}
              />
            </label>
          </div>
        )}
        {error && (
          <p
            role="alert"
            className="rounded-md bg-build-red-50 p-3 text-sm text-build-red-800"
          >
            {error}
          </p>
        )}
        <button
          type="submit"
          disabled={saving}
          className={`${portalAction} w-full`}
        >
          {saving ? "Signing in…" : "Sign in"}
        </button>
      </form>
    </section>
  );
}
