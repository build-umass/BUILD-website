import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { AdminSelect } from "@/components/admin/AdminSelect";
import { useEffect, useState, type FormEvent } from "react";
import { rubricMaximum } from "../../../lib/interview/rubric";
import { ROLE_LABELS, type CandidateRole } from "../../../types/ats";
import {
  INTERVIEW_ROLES,
  INTERVIEW_WRITE_HEADERS,
  type InterviewApiError,
  type RubricDefinition,
  type RubricField,
  type RubricResponse,
  type RubricVersion,
  type RubricsResponse,
} from "../../../types/interview";

const editorInput =
  "block w-full rounded-lg border border-gray-300 bg-card px-2.5 py-2 text-sm text-gray-950";
const action =
  "rounded-lg border border-gray-300 px-3 py-2 text-sm font-medium disabled:opacity-50";
type Section = RubricDefinition["sections"][number];

const fieldKinds = {
  points: "Points",
  boolean: "Yes or no",
  choice: "Single choice",
  text: "Text",
} satisfies Record<RubricField["kind"], string>;

function newId(prefix: string) {
  return `${prefix}-${crypto.randomUUID()}`;
}

function move<T>(items: T[], index: number, direction: -1 | 1) {
  const reordered = [...items];
  const other = index + direction;
  [reordered[index], reordered[other]] = [reordered[other], reordered[index]];
  return reordered;
}

function changeType(
  field: RubricField,
  kind: RubricField["kind"],
): RubricField {
  const { id, label, required } = field;
  switch (kind) {
    case "points":
      return { id, label, required, kind, min: 0, max: 3 };
    case "choice":
      return {
        id,
        label,
        required,
        kind,
        options: [{ id: newId("option"), label: "" }],
      };
    default:
      return { id, label, required, kind };
  }
}

function OrderControls({
  index,
  count,
  label,
  onMove,
}: {
  index: number;
  count: number;
  label: string;
  onMove: (direction: -1 | 1) => void;
}) {
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        type="button"
        className={action}
        aria-label={`Move ${label} up`}
        disabled={index === 0}
        onClick={() => onMove(-1)}
      >
        ↑
      </Button>
      <Button
        variant="outline"
        size="sm"
        type="button"
        className={action}
        aria-label={`Move ${label} down`}
        disabled={index === count - 1}
        onClick={() => onMove(1)}
      >
        ↓
      </Button>
    </>
  );
}

function FieldSettings({
  field,
  update,
}: {
  field: RubricField;
  update: (updated: RubricField) => void;
}) {
  if (field.kind === "points") {
    return (
      <div className="grid max-w-xs grid-cols-2 gap-3">
        <Label className="space-y-1 text-sm">
          <span>Minimum points</span>
          <Input
            type="number"
            min={0}
            max={1000}
            step={1}
            className={editorInput}
            value={field.min}
            required
            onChange={(event) =>
              update({ ...field, min: Number(event.target.value) })
            }
          />
        </Label>
        <Label className="space-y-1 text-sm">
          <span>Maximum points</span>
          <Input
            type="number"
            min={0}
            max={1000}
            step={1}
            className={editorInput}
            value={field.max}
            required
            onChange={(event) =>
              update({ ...field, max: Number(event.target.value) })
            }
          />
        </Label>
      </div>
    );
  }
  if (field.kind !== "choice") return null;
  return (
    <div className="space-y-2">
      <p className="text-sm font-medium">Choices</p>
      {field.options.map((option) => {
        const editOption = (updated: typeof option) =>
          update({
            ...field,
            options: field.options.map((entry) =>
              entry.id === option.id ? updated : entry,
            ),
          });
        return (
          <div key={option.id} className="flex flex-wrap items-end gap-2">
            <Label className="min-w-40 flex-1 space-y-1 text-sm">
              <span className="sr-only">Choice label</span>
              <Input
                value={option.label}
                required
                maxLength={300}
                placeholder="Choice label"
                className={editorInput}
                onChange={(event) =>
                  editOption({ ...option, label: event.target.value })
                }
              />
            </Label>
            <Label className="flex items-center gap-1.5 px-1 py-2 text-sm">
              <input
                type="checkbox"
                checked={Boolean(option.juniorOnly)}
                onChange={(event) =>
                  editOption({ ...option, juniorOnly: event.target.checked })
                }
              />
              Junior only
            </Label>
            <Button
              variant="outline"
              size="sm"
              type="button"
              className={action}
              disabled={field.options.length === 1}
              onClick={() =>
                update({
                  ...field,
                  options: field.options.filter(({ id }) => id !== option.id),
                })
              }
            >
              Remove choice
            </Button>
          </div>
        );
      })}
      <Button
        variant="outline"
        size="sm"
        type="button"
        className={action}
        disabled={field.options.length >= 30}
        onClick={() =>
          update({
            ...field,
            options: [...field.options, { id: newId("option"), label: "" }],
          })
        }
      >
        Add choice
      </Button>
    </div>
  );
}

function SectionEditor({
  section,
  update,
}: {
  section: Section;
  update: (updated: Section) => void;
}) {
  return (
    <div className="space-y-3">
      <Label className="block space-y-1 text-sm font-medium">
        <span>Section name</span>
        <Input
          value={section.label}
          required
          maxLength={300}
          className={editorInput}
          onChange={(event) =>
            update({ ...section, label: event.target.value })
          }
        />
      </Label>
      {section.fields.map((field, index) => {
        const setField = (updated: RubricField) =>
          update({
            ...section,
            fields: section.fields.map((entry) =>
              entry.id === field.id ? updated : entry,
            ),
          });
        return (
          <div
            key={field.id}
            className="space-y-3 rounded-lg border border-border bg-muted/40 p-3"
          >
            <div className="grid gap-3 sm:grid-cols-[2fr_1fr]">
              <Label className="space-y-1 text-sm">
                <span>Question</span>
                <Input
                  value={field.label}
                  required
                  maxLength={300}
                  className={editorInput}
                  onChange={(event) =>
                    setField({ ...field, label: event.target.value })
                  }
                />
              </Label>
              <Label className="space-y-1 text-sm">
                <span>Answer type</span>
                <AdminSelect
                  value={field.kind}
                  className={editorInput}
                  onChange={(event) =>
                    setField(
                      changeType(
                        field,
                        event.target.value as RubricField["kind"],
                      ),
                    )
                  }
                >
                  {Object.entries(fieldKinds).map(([key, value]) => (
                    <option key={key} value={key}>
                      {value}
                    </option>
                  ))}
                </AdminSelect>
              </Label>
            </div>
            <FieldSettings field={field} update={setField} />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={field.required}
                  onChange={(event) =>
                    setField({ ...field, required: event.target.checked })
                  }
                />
                Required
              </Label>
              <div className="flex flex-wrap gap-2">
                <OrderControls
                  index={index}
                  count={section.fields.length}
                  label={field.label || "question"}
                  onMove={(direction) =>
                    update({
                      ...section,
                      fields: move(section.fields, index, direction),
                    })
                  }
                />
                <Button
                  variant="outline"
                  size="sm"
                  type="button"
                  className={action}
                  disabled={section.fields.length === 1}
                  onClick={() =>
                    update({
                      ...section,
                      fields: section.fields.filter(
                        ({ id }) => id !== field.id,
                      ),
                    })
                  }
                >
                  Remove question
                </Button>
              </div>
            </div>
          </div>
        );
      })}
      <Button
        variant="outline"
        size="sm"
        type="button"
        className={action}
        disabled={section.fields.length >= 50}
        onClick={() =>
          update({
            ...section,
            fields: [
              ...section.fields,
              {
                id: newId("field"),
                label: "",
                required: true,
                kind: "points",
                min: 0,
                max: 3,
              },
            ],
          })
        }
      >
        Add question
      </Button>
    </div>
  );
}

export default function ScoringSection() {
  const [role, setRole] = useState<CandidateRole>("product_manager");
  const [rubrics, setRubrics] = useState<RubricVersion[] | null>(null);
  const [drafts, setDrafts] = useState<
    Partial<Record<CandidateRole, RubricDefinition>>
  >({});
  const [error, setError] = useState("");
  const [errors, setErrors] = useState<string[]>([]);
  const [feedback, setFeedback] = useState("");
  const [saving, setSaving] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [stale, setStale] = useState(false);
  const endpoint = "/api/admin/interview/rubrics";
  const current = rubrics?.find((entry) => entry.role === role);
  const draft = drafts[role] ?? current;

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const result = await fetch(endpoint, {
          signal: controller.signal,
          cache: "no-store",
        });
        if (!result.ok) throw new Error("Could not load rubric versions.");
        const data = (await result.json()) as RubricsResponse;
        if (controller.signal.aborted) return;
        setRubrics(data.rubrics);
        setStale(false);
      } catch {
        if (!controller.signal.aborted)
          setError("Could not load rubric versions.");
      }
    }
    void load();
    return () => controller.abort();
  }, [attempt]);

  function changeDraft(sections: Section[]) {
    setDrafts((previous) => ({ ...previous, [role]: { sections } }));
    setFeedback("");
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!draft || !current || saving || stale) return;
    setSaving(true);
    setError("");
    setErrors([]);
    setFeedback("");
    try {
      const result = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...INTERVIEW_WRITE_HEADERS,
        },
        body: JSON.stringify({
          role,
          expectedVersion: current.version,
          definition: { sections: draft.sections },
        }),
      });
      const data = (await result.json()) as RubricResponse | InterviewApiError;
      if ("error" in data) {
        setStale(result.status === 409);
        setErrors(data.fields?.definition ?? []);
        throw new Error(data.error);
      }
      if (!result.ok) throw new Error("Could not save the rubric.");
      setRubrics(
        (previous) =>
          previous?.map((entry) =>
            entry.role === role ? data.rubric : entry,
          ) ?? null,
      );
      setDrafts((previous) => ({ ...previous, [role]: undefined }));
      setFeedback(`Saved rubric version ${data.rubric.version}.`);
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "Could not save the rubric.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="space-y-4" aria-labelledby="scoring-settings-title">
      <h3 id="scoring-settings-title" className="text-lg font-semibold">
        Scoring rubrics
      </h3>
      <div className="flex flex-wrap gap-2">
        {INTERVIEW_ROLES.map((option) => (
          <Button
            variant="outline"
            size="sm"
            key={option}
            type="button"
            className={action}
            disabled={saving || stale}
            aria-pressed={option === role}
            onClick={() => {
              setRole(option);
              setFeedback("");
              setError("");
              setErrors([]);
            }}
          >
            {ROLE_LABELS[option]}
          </Button>
        ))}
      </div>
      {!rubrics && !error && <p role="status">Loading rubrics…</p>}
      {error && (
        <Alert variant="destructive">
          <AlertDescription>
            <p>{error}</p>
            {errors.length > 0 && (
              <ul className="list-disc pl-5">
                {errors.map((message, index) => (
                  <li key={index}>{message}</li>
                ))}
              </ul>
            )}
            {(stale || !rubrics) && (
              <Button
                variant="outline"
                size="sm"
                type="button"
                className={action}
                onClick={() => {
                  if (stale)
                    setDrafts((previous) => ({
                      ...previous,
                      [role]: undefined,
                    }));
                  setRubrics(null);
                  setError("");
                  setErrors([]);
                  setAttempt((previous) => previous + 1);
                }}
              >
                Reload rubrics
              </Button>
            )}
          </AlertDescription>
        </Alert>
      )}
      {feedback && (
        <p role="status" className="text-sm font-semibold text-green-800">
          {feedback}
        </p>
      )}
      {draft && current && (
        <form onSubmit={save} className="space-y-5">
          <p className="text-sm text-foreground">
            Version {current.version} · {rubricMaximum(draft)} maximum points
          </p>
          <fieldset disabled={saving || stale} className="space-y-4">
            <legend className="sr-only">Rubric editor</legend>
            {draft.sections.map((section, index) => (
              <div
                key={section.id}
                className="space-y-3 rounded-lg border border-input p-4"
              >
                <div className="flex flex-wrap justify-end gap-2">
                  <OrderControls
                    index={index}
                    count={draft.sections.length}
                    label={section.label || "section"}
                    onMove={(direction) =>
                      changeDraft(move(draft.sections, index, direction))
                    }
                  />
                  <Button
                    variant="outline"
                    size="sm"
                    type="button"
                    className={action}
                    disabled={draft.sections.length === 1}
                    onClick={() =>
                      changeDraft(
                        draft.sections.filter(({ id }) => id !== section.id),
                      )
                    }
                  >
                    Remove section
                  </Button>
                </div>
                <SectionEditor
                  section={section}
                  update={(updated) =>
                    changeDraft(
                      draft.sections.map((entry) =>
                        entry.id === section.id ? updated : entry,
                      ),
                    )
                  }
                />
              </div>
            ))}
            <div className="flex flex-wrap gap-3">
              <Button
                variant="outline"
                size="sm"
                type="button"
                className={action}
                disabled={draft.sections.length >= 30}
                onClick={() =>
                  changeDraft([
                    ...draft.sections,
                    {
                      id: newId("section"),
                      label: "",
                      fields: [
                        {
                          id: newId("field"),
                          label: "",
                          required: true,
                          kind: "points",
                          min: 0,
                          max: 3,
                        },
                      ],
                    },
                  ])
                }
              >
                Add section
              </Button>
              <Button
                variant="default"
                size="sm"
                type="submit"
                className=""
                disabled={!drafts[role]}
              >
                {saving ? "Saving…" : "Save new version"}
              </Button>
            </div>
          </fieldset>
        </form>
      )}
    </section>
  );
}
