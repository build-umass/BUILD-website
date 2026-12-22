import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import React, { useEffect, useState } from "react";
import { EmailTemplate, ROLE_LABELS } from "../../types/ats";

export default function AtsSettings({
  interviewEnabled = false,
}: {
  interviewEnabled?: boolean;
}) {
  const [templates, setTemplates] = useState<EmailTemplate[]>([]);
  const [configured, setConfigured] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      setLoading(true);
      setError("");
      try {
        const response = await fetch("/api/admin/ats/templates", {
          signal: controller.signal,
        });
        const payload = await response.json();
        if (!response.ok)
          throw new Error(payload.error || "Unable to load email templates.");
        setTemplates(payload.templates);
        setConfigured(payload.emailConfigured);
      } catch (cause) {
        if (!controller.signal.aborted)
          setError(
            cause instanceof Error
              ? cause.message
              : "Unable to load email templates.",
          );
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [attempt]);

  function edit(
    index: number,
    change: Partial<Pick<EmailTemplate, "subject" | "body">>,
  ) {
    setTemplates((current) =>
      current.map((template, i) =>
        i === index ? { ...template, ...change } : template,
      ),
    );
    setMessage("");
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/admin/ats/templates", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ templates }),
      });
      const payload = await response.json();
      if (!response.ok)
        throw new Error(payload.error || "Unable to save email templates.");
      setTemplates(payload.templates);
      setMessage(
        "All four templates saved. Future notifications will use these templates.",
      );
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Unable to save email templates.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6 p-4 sm:p-6">
      <div>
        <h2 className="text-2xl font-semibold text-foreground">ATS settings</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          Customize interview and offer emails for each position. Sending is
          controlled from the Pipeline tab.
          {interviewEnabled &&
            " Invitation emails include the application role, portal link, code and expiration automatically."}
        </p>
      </div>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>
            {error}
            {templates.length === 0 && (
              <Button
                variant="outline"
                size="sm"
                type="button"
                onClick={() => setAttempt((value) => value + 1)}
                className="ml-3 underline"
              >
                Retry
              </Button>
            )}
          </AlertDescription>
        </Alert>
      )}
      {loading ? (
        <p role="status" className="py-10 text-center text-muted-foreground">
          Loading email templates…
        </p>
      ) : (
        templates.length > 0 && (
          <>
            {!configured && (
              <p className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
                Email delivery is not configured. Templates can be saved now;
                ask the site administrator to configure the Resend API key and
                verified sender before sending.
              </p>
            )}
            <div className="rounded-lg border border-border bg-muted/40 p-4 text-sm text-foreground">
              <p>
                Templates are plain text. Use these placeholders to personalize
                each message:
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                {[
                  "{{fullName}}",
                  "{{firstName}}",
                  "{{position}}",
                  "{{email}}",
                ].map((placeholder) => (
                  <code
                    key={placeholder}
                    className="rounded border bg-card px-2 py-1 text-xs"
                  >
                    {placeholder}
                  </code>
                ))}
              </div>
              <p className="mt-2">
                Include your interview instructions, scheduling link, or offer
                next steps in the appropriate template.
              </p>
            </div>
            <form onSubmit={save} className="space-y-6">
              <fieldset disabled={saving} className="grid gap-6 lg:grid-cols-2">
                <legend className="sr-only">Email templates</legend>
                {templates.map((template, index) => (
                  <Card key={`${template.role}:${template.kind}`}>
                    <CardHeader>
                      <CardTitle>
                        {ROLE_LABELS[template.role]} —{" "}
                        {template.kind === "interview" ? "Interview" : "Offer"}
                      </CardTitle>
                    </CardHeader>
                    <CardContent className="flex flex-col gap-4 px-5 pb-5">
                      <Label className="block text-sm font-semibold text-foreground">
                        Subject
                        <Input
                          required
                          maxLength={200}
                          value={template.subject}
                          onChange={(event) =>
                            edit(index, { subject: event.target.value })
                          }
                          className="mt-1 block w-full font-normal"
                        />
                      </Label>
                      <Label className="block text-sm font-semibold text-foreground">
                        Message
                        {template.kind === "interview" && (
                          <span className="mt-1 block text-xs font-normal text-muted-foreground">
                            Place <code>{"{{code}}"}</code> where the
                            applicant’s seven-digit portal code should appear.
                          </span>
                        )}
                        <Textarea
                          required
                          rows={10}
                          maxLength={20000}
                          value={template.body}
                          onChange={(event) =>
                            edit(index, { body: event.target.value })
                          }
                          className="mt-1 block w-full font-normal"
                        />
                      </Label>
                    </CardContent>
                  </Card>
                ))}
              </fieldset>
              <p role="status" className="text-sm text-green-700">
                {message}
              </p>
              <Button
                variant="default"
                size="sm"
                type="submit"
                disabled={saving}
              >
                {saving ? "Saving…" : "Save all templates"}
              </Button>
            </form>
          </>
        )
      )}
    </div>
  );
}
