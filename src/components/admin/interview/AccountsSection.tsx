import { useEffect, useState, type FormEvent } from "react";
import { ROLE_LABELS, type CandidateRole } from "../../../types/ats";
import {
  INTERVIEW_ROLES, INTERVIEW_WRITE_HEADERS,
  type InterviewApiError, type InterviewersResponse, type InterviewerView, type SaveInterviewerRequest,
} from "../../../types/interview";

const endpoint = "/api/admin/interview/interviewers";
const input = "rounded-lg border border-gray-300 px-3 py-2 text-sm";
const button = "rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-semibold hover:bg-gray-50 disabled:opacity-50";

export default function AccountsSection() {
  const [data, setData] = useState<InterviewersResponse | null>(null);
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<InterviewerView | null>(null);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [roles, setRoles] = useState<CandidateRole[]>([]);
  const [rosterOnCreate, setRosterOnCreate] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(endpoint, { signal: controller.signal });
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.error || "Unable to load interviewers");
        setData(payload);
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Unable to load interviewers");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [revision]);

  function startEditing(account: InterviewerView | null) {
    setEditing(account);
    setName(account?.name ?? "");
    setEmail("");
    setPassword("");
    setRoles(account?.permittedRoles ?? []);
    setRosterOnCreate(true);
    setError("");
  }

  async function submit(body: SaveInterviewerRequest) {
    setSaving(true);
    setError("");
    try {
      const response = await fetch(endpoint, {
        method: "POST", headers: { "Content-Type": "application/json", ...INTERVIEW_WRITE_HEADERS },
        body: JSON.stringify(body),
      });
      if (!response.ok) {
        const problem: InterviewApiError = await response.json();
        const list = problem.bookingIds?.join(", ");
        throw new Error(list ? `${problem.error}. Booking IDs ${list}` : problem.error);
      }
      setLoading(true);
      setRevision((version) => version + 1);
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to save the interviewer");
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading || saving || !roles.length) return;
    const ok = await submit(editing
      ? { action: "update", interviewerId: editing.id, expectedVersion: editing.version, name, permittedRoles: roles, ...(password ? { password } : {}) }
      : { action: "create", name, email, password, permittedRoles: roles, ...(rosterOnCreate && data?.periodId ? { periodId: data.periodId } : {}) });
    if (ok) startEditing(null);
  }

  return (
    <section aria-labelledby="interview-accounts-title" className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h3 id="interview-accounts-title" className="text-lg font-bold text-gray-900">Accounts</h3>
        <button type="button" className={button} disabled={loading || saving} onClick={() => {
          setError(""); setLoading(true); setRevision((value) => value + 1);
        }}>Refresh accounts</button>
      </div>
      {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      {loading && <p role="status" className="text-sm text-gray-600">Loading interviewers…</p>}
      {(data?.interviewers.length ?? 0) > 0 && (
        <ul className="divide-y rounded-lg border border-gray-200">
          {data?.interviewers.map((account) => (
            <li key={account.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
              <div>
                <p className="font-semibold text-gray-900">{account.name}</p>
                <p className="text-sm text-gray-700">{account.email}</p>
                <p className="text-sm text-gray-700">{account.permittedRoles.map((role) => ROLE_LABELS[role]).join(" · ")}</p>
                {account.disabledAt && <p className="text-sm text-gray-600">Disabled</p>}
              </div>
              {!account.disabledAt && (
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={button} disabled={loading || saving} onClick={() => startEditing(account)} aria-label={`Edit ${account.name}`}>Edit</button>
                  {data.periodId && (
                    <button type="button" className={button} disabled={loading || saving} onClick={() => {
                      if (!data.periodId) return;
                      if (account.rostered && !window.confirm(`Remove ${account.name} from the open period roster?`)) return;
                      void submit({ action: "set-roster", interviewerId: account.id, expectedVersion: account.version, periodId: data.periodId, rostered: !account.rostered });
                    }}>{account.rostered ? "Remove from roster" : "Add to roster"}</button>
                  )}
                  <button type="button" className={button} disabled={loading || saving} onClick={() => {
                    if (window.confirm(`Disable ${account.name}’s interview access?`)) {
                      void submit({ action: "disable", interviewerId: account.id, expectedVersion: account.version, confirm: true });
                    }
                  }}>Disable</button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={save} className="space-y-3 rounded-lg border border-gray-200 p-4">
        <h4 className="font-semibold text-gray-900">{editing ? `Edit ${editing.name}` : "Add interviewer"}</h4>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1 text-sm">Name<input className={input} value={name} onChange={(event) => setName(event.target.value)} required maxLength={120} /></label>
          {!editing && (
            <label className="grid gap-1 text-sm">Email<input className={input} value={email} onChange={(event) => setEmail(event.target.value)} type="email" required maxLength={254} /></label>
          )}
          <label className="grid gap-1 text-sm">
            {editing ? "New password (optional)" : "Password"}
            <input className={input} value={password} onChange={(event) => setPassword(event.target.value)} type="password" autoComplete="new-password" required={!editing} minLength={15} maxLength={1024} />
            <span className="text-gray-600">Use at least 15 characters.</span>
          </label>
        </div>
        <fieldset className="space-y-1 text-sm">
          <legend className="font-semibold">Permitted interview roles</legend>
          {INTERVIEW_ROLES.map((role) => (
            <label key={role} className="flex items-center gap-2">
              <input
                type="checkbox" checked={roles.includes(role)} onChange={(event) => {
                  setRoles(event.target.checked ? [...roles, role] : roles.filter((entry) => entry !== role));
                }}
              />{ROLE_LABELS[role]}
            </label>
          ))}
        </fieldset>
        {!editing && data?.periodId && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={rosterOnCreate} onChange={(event) => setRosterOnCreate(event.target.checked)} />
            Add to the open period roster
          </label>
        )}
        <div className="flex gap-2">
          <button type="submit" className={button} disabled={loading || saving || !roles.length}>{saving ? "Saving…" : editing ? "Save account" : "Create account"}</button>
          {editing && <button type="button" className={button} disabled={saving} onClick={() => startEditing(null)}>Cancel edit</button>}
        </div>
      </form>
    </section>
  );
}
