import { Alert, AlertDescription } from "@/components/ui/alert";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { AdminSelect } from "@/components/admin/AdminSelect";
import {
  INTERVIEW_WRITE_HEADERS,
  type InvitationDeliveryResponse,
} from "../../types/interview";
import { Check, EyeOff } from "lucide-react";
import React, {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Candidate,
  CandidateRole,
  CandidateUpdate,
  EmailKind,
  PIPELINE_STAGES,
  PipelineStage,
  ROLE_LABELS,
  STAGE_LABELS,
} from "../../types/ats";
import CandidateProfile from "./CandidateProfile";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { usePipelineStages } from "./use-pipeline-stages";
import {
  answerLabel,
  candidateKey,
  CandidateFilters,
  EMPTY_FILTERS,
  HOURS_PER_WEEK_LABELS,
  matchesCandidate,
} from "./ats-filters";

type NotificationResult = {
  sent: number;
  skipped: number;
  failed: number;
  uncertain: number;
  remaining: number;
  queued?: number;
};
const PIPELINE_ROLES = ["product_manager", "software_developer"] as const;
type StageFilters = Partial<Record<PipelineStage, CandidateFilters>>;

const inputClass =
  "w-full rounded-lg border border-gray-300 bg-card px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-build-red-600";

export default function AtsPipeline({
  interviewEnabled = false,
}: {
  interviewEnabled?: boolean;
}) {
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [activeRole, setActiveRole] =
    useState<CandidateRole>("product_manager");
  const { visibleStages, toggleStage, showAllStages } = usePipelineStages();
  const [columnFilters, setColumnFilters] = useState<
    Record<CandidateRole, StageFilters>
  >({ product_manager: {}, software_developer: {} });
  const roleTabsId = useId();
  const roleTabs = useRef<Partial<Record<CandidateRole, HTMLButtonElement>>>(
    {},
  );
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [pending, setPending] = useState<string[]>([]);
  const [sending, setSending] = useState<EmailKind | null>(null);
  const [results, setResults] = useState<
    Partial<Record<EmailKind, NotificationResult>>
  >({});
  const pendingRef = useRef(new Set<string>());
  const revision = useRef(0);
  const latestLoad = useRef(0);
  const mounted = useRef(true);
  const sendingRef = useRef(false);
  const [draggingOver, setDraggingOver] = useState<PipelineStage | null>(null);

  const load = useCallback(async () => {
    if (pendingRef.current.size) return;
    const version = revision.current;
    const request = ++latestLoad.current;
    try {
      const response = await fetch("/api/admin/ats/candidates");
      const payload = await response.json();
      if (!response.ok)
        throw new Error(payload.error || "Unable to load candidates.");
      if (
        mounted.current &&
        request === latestLoad.current &&
        version === revision.current
      ) {
        setCandidates(payload.candidates);
      }
    } catch (cause) {
      if (mounted.current)
        setError(
          cause instanceof Error ? cause.message : "Unable to load candidates.",
        );
    } finally {
      if (mounted.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    void load();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, 20000);
    return () => {
      mounted.current = false;
      window.clearInterval(timer);
    };
  }, [load]);

  const update = async (
    candidate: Candidate,
    changes: CandidateUpdate,
  ): Promise<boolean> => {
    const key = candidateKey(candidate);
    if (pendingRef.current.has(key)) return false;
    pendingRef.current.add(key);
    revision.current += 1;
    setPending(Array.from(pendingRef.current));
    setError("");
    setCandidates((current) =>
      current.map((item) =>
        candidateKey(item) === key ? { ...item, ...changes } : item,
      ),
    );
    try {
      const response = await fetch("/api/admin/ats/candidates", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          ...INTERVIEW_WRITE_HEADERS,
        },
        body: JSON.stringify({
          id: candidate.id,
          role: candidate.role,
          ...changes,
        }),
      });
      const payload = await response.json();
      if (!response.ok)
        throw new Error(payload.error || "Unable to save candidate.");
      if (mounted.current)
        setCandidates((current) =>
          current.map((item) =>
            candidateKey(item) === key ? payload.candidate : item,
          ),
        );
      return true;
    } catch (cause) {
      if (mounted.current) {
        setCandidates((current) =>
          current.map((item) =>
            candidateKey(item) === key ? candidate : item,
          ),
        );
        setError(
          cause instanceof Error
            ? cause.message
            : "Unable to save candidate. Please try again.",
        );
      }
      return false;
    } finally {
      revision.current += 1;
      pendingRef.current.delete(key);
      if (mounted.current) setPending(Array.from(pendingRef.current));
    }
  };

  const sendNotifications = async (kind: EmailKind) => {
    if (sendingRef.current || pendingRef.current.size) return;
    const invites = kind === "interview" && interviewEnabled;
    const stage = kind === "interview" ? "Interview" : "Offer";
    sendingRef.current = true;
    setSending(kind);
    setError("");
    try {
      let expectedPeriodId: string | undefined;
      let prompt = `Send ${kind} emails to all unsent candidates in ${stage} across both positions? The selected tab and filters do not limit recipients. Saved templates for each position will be used.`;
      if (invites) {
        const overview = await fetch("/api/admin/ats/notifications");
        const scope: InvitationDeliveryResponse & { error?: string } =
          await overview.json();
        if (!overview.ok)
          throw new Error(scope.error || "Unable to load invitation scope");
        if (!scope.periodId)
          throw new Error(
            "Open an interview period before inviting applicants",
          );
        expectedPeriodId = scope.periodId;
        prompt = `Queue invitations for ${scope.periodName}? Interview includes ${scope.eligibleByRole.product_manager} Product Manager applications and ${scope.eligibleByRole.software_developer} Software Developer applications across ${scope.distinctPeople} people. Each eligible application can receive its own code. Prior sends are skipped.`;
      }
      if (!mounted.current || !window.confirm(prompt)) return;
      const response = await fetch("/api/admin/ats/notifications", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...INTERVIEW_WRITE_HEADERS,
        },
        body: JSON.stringify({
          kind,
          ...(expectedPeriodId ? { expectedPeriodId } : {}),
        }),
      });
      const payload = await response.json();
      if (!response.ok)
        throw new Error(
          payload.error || `Unable to send ${kind} notifications.`,
        );
      if (mounted.current)
        setResults((current) => ({ ...current, [kind]: payload }));
    } catch (cause) {
      if (mounted.current)
        setError(
          cause instanceof Error
            ? cause.message
            : "Unable to send notifications.",
        );
    } finally {
      sendingRef.current = false;
      if (mounted.current) setSending(null);
    }
  };

  const roleCandidates = useMemo(
    () => candidates.filter((candidate) => candidate.role === activeRole),
    [candidates, activeRole],
  );
  const activeFilters = columnFilters[activeRole];
  const answerFields = useMemo(
    () =>
      Array.from(
        new Set(
          roleCandidates.flatMap((candidate) => Object.keys(candidate.answers)),
        ),
      ).sort((a, b) => answerLabel(a).localeCompare(answerLabel(b))),
    [roleCandidates],
  );
  const gradYears = useMemo(
    () =>
      Array.from(
        new Set(
          roleCandidates
            .map(({ answers }) => answers.graduatingYear)
            .filter((year): year is number => typeof year === "number"),
        ),
      ).sort((a, b) => a - b),
    [roleCandidates],
  );
  const visible = useMemo(
    () =>
      roleCandidates.filter((candidate) =>
        matchesCandidate(
          candidate,
          activeFilters[candidate.stage] ?? EMPTY_FILTERS,
        ),
      ),
    [roleCandidates, activeFilters],
  );
  const selected = roleCandidates.find(
    (candidate) => candidateKey(candidate) === selectedKey,
  );
  const visibleCandidateCount = visible.filter(({ stage }) =>
    visibleStages.includes(stage),
  ).length;
  const setColumnFilter = (
    stage: PipelineStage,
    values: Partial<CandidateFilters>,
  ) =>
    setColumnFilters((current) => ({
      ...current,
      [activeRole]: {
        ...current[activeRole],
        [stage]: { ...EMPTY_FILTERS, ...current[activeRole][stage], ...values },
      },
    }));

  function selectRole(role: CandidateRole) {
    setActiveRole(role);
    setSelectedKey(null);
    setDraggingOver(null);
  }

  function handleRoleTabKeyDown(
    event: React.KeyboardEvent<HTMLButtonElement>,
    role: CandidateRole,
  ) {
    let nextRole: CandidateRole;
    switch (event.key) {
      case "ArrowLeft":
      case "ArrowRight":
        nextRole =
          role === PIPELINE_ROLES[0] ? PIPELINE_ROLES[1] : PIPELINE_ROLES[0];
        break;
      case "Home":
        nextRole = PIPELINE_ROLES[0];
        break;
      case "End":
        nextRole = PIPELINE_ROLES[1];
        break;
      default:
        return;
    }
    event.preventDefault();
    selectRole(nextRole);
    roleTabs.current[nextRole]?.focus();
  }

  function dropCandidate(event: React.DragEvent, stage: PipelineStage) {
    event.preventDefault();
    setDraggingOver(null);
    if (sendingRef.current) return;
    const key = event.dataTransfer.getData("text/plain");
    const candidate = roleCandidates.find((item) => candidateKey(item) === key);
    if (candidate && candidate.stage !== stage)
      void update(candidate, { stage });
  }

  return (
    <div className="space-y-6 p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-2xl font-semibold text-foreground">
            Recruiting pipeline
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Move applicants between stages. Open a profile to review every
            answer.
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          type="button"
          disabled={loading || pending.length > 0 || sending !== null}
          onClick={() => {
            setError("");
            void load();
          }}
        >
          Refresh
        </Button>
      </div>
      <Card aria-label="Pipeline controls">
        <CardHeader className="flex flex-col gap-2">
          <CardTitle>Email controls</CardTitle>
          <CardDescription>
            Send to all unsent candidates in the matching stage, across both
            positions, regardless of the selected tab or filters. Configure
            templates in ATS settings first.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3 px-5 pb-4">
          <div className="flex flex-wrap gap-3">
            {(["interview", "offer"] as const).map((kind) => (
              <Button
                variant="default"
                size="sm"
                key={kind}
                type="button"
                disabled={sending !== null || pending.length > 0 || loading}
                onClick={() => void sendNotifications(kind)}
              >
                {sending === kind
                  ? "Sending…"
                  : results[kind]?.remaining
                    ? `Continue ${kind} notifications (${results[kind]?.remaining})`
                    : `Send ${kind} notifications`}
              </Button>
            ))}
          </div>
          <div
            aria-live="polite"
            className="flex flex-col gap-2 text-sm text-foreground empty:hidden"
          >
            {(["interview", "offer"] as const).map((kind) => {
              const result = results[kind];
              if (kind === "interview" && interviewEnabled && result) {
                return (
                  <p key={kind}>
                    {result.queued ?? 0} invitations queued, {result.remaining}{" "}
                    remaining. Check Invitation delivery for provider status.
                  </p>
                );
              }
              return result ? (
                <p key={kind}>
                  <strong className="capitalize">{kind}:</strong> {result.sent}{" "}
                  sent, {result.skipped} skipped, {result.failed} failed,{" "}
                  {result.uncertain} requiring delivery review,{" "}
                  {result.remaining} remaining.
                  {result.failed > 0 &&
                    " Failed deliveries can be retried with the send button."}
                  {result.uncertain > 0 &&
                    " Check the delivery ledger and Resend before retrying uncertain deliveries; they are not automatically resent."}
                </p>
              ) : null;
            })}
          </div>
        </CardContent>
      </Card>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <div
        role="tablist"
        aria-label="Recruiting pipelines"
        className="flex flex-wrap gap-x-6 border-b border-border"
      >
        {PIPELINE_ROLES.map((role) => (
          <Button
            variant="ghost"
            size="sm"
            key={role}
            ref={(element) => {
              if (element) roleTabs.current[role] = element;
              else delete roleTabs.current[role];
            }}
            id={`${roleTabsId}-${role}`}
            type="button"
            role="tab"
            aria-selected={activeRole === role}
            aria-controls={`${roleTabsId}-panel`}
            tabIndex={activeRole === role ? 0 : -1}
            onClick={() => selectRole(role)}
            onKeyDown={(event) => handleRoleTabKeyDown(event, role)}
            className={`rounded-b-none border-b-2 px-2 py-3 text-sm font-semibold focus-visible:outline-build-red-600 ${activeRole === role ? "border-build-red-600 text-primary" : "border-transparent text-muted-foreground hover:text-foreground"}`}
          >
            {ROLE_LABELS[role]}s
          </Button>
        ))}
      </div>
      {loading ? (
        <div
          id={`${roleTabsId}-panel`}
          role="tabpanel"
          aria-labelledby={`${roleTabsId}-${activeRole}`}
          tabIndex={0}
        >
          <p role="status" className="py-10 text-center text-muted-foreground">
            Loading candidates…
          </p>
        </div>
      ) : (
        <div
          id={`${roleTabsId}-panel`}
          role="tabpanel"
          aria-labelledby={`${roleTabsId}-${activeRole}`}
          tabIndex={0}
          className="space-y-3"
        >
          <div
            role="group"
            aria-label="Visible pipeline stages"
            className="flex flex-wrap items-center gap-2"
          >
            <span className="mr-1 text-sm font-medium text-muted-foreground">
              Show stages
            </span>
            {PIPELINE_STAGES.map((stage) => {
              const shown = visibleStages.includes(stage);
              const Icon = shown ? Check : EyeOff;
              return (
                <Button
                  key={stage}
                  size="sm"
                  type="button"
                  variant={shown ? "secondary" : "outline"}
                  aria-pressed={shown}
                  onClick={() => toggleStage(stage)}
                >
                  <Icon data-icon="inline-start" aria-hidden="true" />
                  {STAGE_LABELS[stage]}
                </Button>
              );
            })}
            {visibleStages.length < PIPELINE_STAGES.length && (
              <Button
                size="sm"
                type="button"
                variant="ghost"
                onClick={showAllStages}
              >
                Show all
              </Button>
            )}
          </div>
          <p className="text-sm text-muted-foreground">
            {visibleCandidateCount} of {roleCandidates.length} candidates shown.
            Drag cards or use their stage menu. Updates from other admins
            refresh every 20 seconds.
          </p>
          {visibleStages.length === 0 && (
            <p className="rounded-lg border border-dashed p-6 text-sm text-muted-foreground">
              No stages are visible. Choose a stage above to restore it.
            </p>
          )}
          <div
            hidden={visibleStages.length === 0}
            role="region"
            aria-label="Candidate pipeline"
            tabIndex={0}
            className="relative w-full min-w-0 max-w-full overflow-x-auto overscroll-x-none pb-4 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-build-red-600"
          >
            <div
              key={activeRole}
              className="grid auto-cols-[minmax(15rem,1fr)] grid-flow-col items-start gap-4"
            >
              {visibleStages.map((stage) => {
                const showTechnicalScore =
                  stage === "FINAL_REVIEW" ||
                  stage === "OFFER" ||
                  stage === "HIRED";
                const stageCandidates = visible.filter(
                  (candidate) => candidate.stage === stage,
                );
                const total = roleCandidates.filter(
                  (candidate) => candidate.stage === stage,
                ).length;
                const stageFilters = activeFilters[stage] ?? EMPTY_FILTERS;
                const hasFilters = Boolean(
                  stageFilters.search.trim() ||
                  stageFilters.graduatingYear ||
                  stageFilters.hoursPerWeek ||
                  stageFilters.starredOnly ||
                  stageFilters.minTechnicalScore ||
                  (stageFilters.answerField && stageFilters.answerValue.trim()),
                );
                return (
                  <section
                    key={stage}
                    aria-label={`${STAGE_LABELS[stage]} stage`}
                    onDragOver={(event) => {
                      if (!sendingRef.current) {
                        event.preventDefault();
                        setDraggingOver(stage);
                      }
                    }}
                    onDragLeave={(event) => {
                      if (
                        !event.currentTarget.contains(
                          event.relatedTarget as Node | null,
                        )
                      )
                        setDraggingOver(null);
                    }}
                    onDrop={(event) => dropCandidate(event, stage)}
                    className={`min-h-[360px] min-w-0 rounded-xl border p-3 ${draggingOver === stage ? "border-build-red-500 bg-primary/5" : "border-border bg-muted/40"}`}
                  >
                    <div className="mb-3 flex items-center justify-between gap-2">
                      <h3 className="font-semibold text-foreground">
                        {STAGE_LABELS[stage]}
                      </h3>
                      <span className="shrink-0 whitespace-nowrap rounded-full bg-card px-2 py-1 text-xs text-muted-foreground">
                        {stageCandidates.length} / {total}
                      </span>
                    </div>
                    <details className="mb-4 rounded-lg border bg-card p-2">
                      <summary className="cursor-pointer text-sm font-semibold text-muted-foreground">
                        Filters
                        <span className="sr-only">
                          {" "}
                          for {STAGE_LABELS[stage]}
                        </span>
                        {hasFilters && " (active)"}
                      </summary>
                      <div className="mt-3 space-y-3">
                        <Label className="block text-xs font-semibold">
                          Search all answers
                          <Input
                            type="search"
                            value={stageFilters.search}
                            onChange={(event) =>
                              setColumnFilter(stage, {
                                search: event.target.value,
                              })
                            }
                            placeholder="Name, email, major, essay…"
                            className={`mt-1 ${inputClass}`}
                          />
                        </Label>
                        <Label className="block text-xs font-semibold">
                          Grad Year
                          <AdminSelect
                            value={stageFilters.graduatingYear}
                            onChange={(event) =>
                              setColumnFilter(stage, {
                                graduatingYear: event.target.value,
                              })
                            }
                            className={`mt-1 ${inputClass}`}
                          >
                            <option value="">Any year</option>
                            {stageFilters.graduatingYear &&
                              !gradYears.includes(
                                Number(stageFilters.graduatingYear),
                              ) && (
                                <option value={stageFilters.graduatingYear}>
                                  {stageFilters.graduatingYear}
                                </option>
                              )}
                            {gradYears.map((year) => (
                              <option key={year} value={year}>
                                {year}
                              </option>
                            ))}
                          </AdminSelect>
                        </Label>
                        <Label className="block text-xs font-semibold">
                          Hours Per Week
                          <AdminSelect
                            value={stageFilters.hoursPerWeek}
                            onChange={(event) =>
                              setColumnFilter(stage, {
                                hoursPerWeek: event.target.value,
                              })
                            }
                            className={`mt-1 ${inputClass}`}
                          >
                            <option value="">Any range</option>
                            {Object.entries(HOURS_PER_WEEK_LABELS).map(
                              ([value, label]) => (
                                <option key={value} value={value}>
                                  {label}
                                </option>
                              ),
                            )}
                          </AdminSelect>
                        </Label>
                        <Label className="block text-xs font-semibold">
                          Application answer
                          <AdminSelect
                            value={stageFilters.answerField}
                            onChange={(event) =>
                              setColumnFilter(stage, {
                                answerField: event.target.value,
                                answerValue: "",
                              })
                            }
                            className={`mt-1 ${inputClass}`}
                          >
                            <option value="">Choose a field</option>
                            {answerFields.map((field) => (
                              <option key={field} value={field}>
                                {answerLabel(field)}
                              </option>
                            ))}
                          </AdminSelect>
                        </Label>
                        <Label className="block text-xs font-semibold">
                          Answer contains / equals
                          <Input
                            type="text"
                            disabled={!stageFilters.answerField}
                            value={stageFilters.answerValue}
                            placeholder="Text, number, or yes / no"
                            onChange={(event) =>
                              setColumnFilter(stage, {
                                answerValue: event.target.value,
                              })
                            }
                            className={`mt-1 ${inputClass}`}
                          />
                        </Label>
                        {showTechnicalScore && (
                          <Label className="block text-xs font-semibold">
                            Minimum technical score
                            <Input
                              type="number"
                              min="0"
                              max="100"
                              step="any"
                              value={stageFilters.minTechnicalScore}
                              onChange={(event) =>
                                setColumnFilter(stage, {
                                  minTechnicalScore: event.target.value,
                                })
                              }
                              className={`mt-1 ${inputClass}`}
                            />
                          </Label>
                        )}
                        <Label className="flex items-center gap-2 text-xs">
                          <input
                            type="checkbox"
                            checked={stageFilters.starredOnly}
                            onChange={(event) =>
                              setColumnFilter(stage, {
                                starredOnly: event.target.checked,
                              })
                            }
                          />
                          Starred only
                        </Label>
                        <Button
                          variant="outline"
                          size="sm"
                          type="button"
                          onClick={() =>
                            setColumnFilter(stage, { ...EMPTY_FILTERS })
                          }
                          className="text-primary underline"
                        >
                          Clear column filters
                        </Button>
                      </div>
                    </details>
                    <div className="space-y-3">
                      {stageCandidates.map((candidate) => {
                        const key = candidateKey(candidate);
                        const busy = pending.includes(key) || sending !== null;
                        return (
                          <article
                            key={key}
                            draggable={!busy}
                            onDragStart={(event) => {
                              event.dataTransfer.setData("text/plain", key);
                              event.dataTransfer.effectAllowed = "move";
                            }}
                            onDragEnd={() => setDraggingOver(null)}
                            className={`break-words rounded-lg border border-border bg-card p-3 shadow-sm ${busy ? "opacity-60" : "cursor-grab"}`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <Button
                                variant="link"
                                size="sm"
                                type="button"
                                onClick={() => setSelectedKey(key)}
                                className="min-w-0 text-left hover:underline h-auto p-0 justify-start whitespace-normal"
                              >
                                {candidate.fullName}
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                type="button"
                                disabled={busy}
                                aria-label={`${candidate.starred ? "Unstar" : "Star"} ${candidate.fullName}`}
                                aria-pressed={candidate.starred}
                                onClick={() =>
                                  void update(candidate, {
                                    starred: !candidate.starred,
                                  })
                                }
                                className={`shrink-0 text-xl leading-none ${candidate.starred ? "text-amber-500" : "text-gray-400"}`}
                              >
                                {candidate.starred ? "★" : "☆"}
                              </Button>
                            </div>
                            <p className="mt-2 text-xs font-medium text-primary">
                              {ROLE_LABELS[candidate.role]}
                            </p>
                            <p className="mt-1 break-words text-xs text-muted-foreground">
                              {candidate.email}
                            </p>
                            <p className="mt-2 text-xs text-muted-foreground">
                              {String(candidate.answers.majors || "")} ·{" "}
                              {String(candidate.answers.graduatingYear || "")}
                            </p>
                            {showTechnicalScore &&
                              candidate.technicalScore !== null && (
                                <p className="mt-2 text-xs text-muted-foreground">
                                  Technical: {candidate.technicalScore}/100
                                </p>
                              )}
                            {candidate.reviewerScore !== null && (
                              <p className="mt-1 text-xs text-muted-foreground">
                                Review: {candidate.reviewerScore}/100
                              </p>
                            )}
                            <Label className="mt-3 block text-xs text-muted-foreground">
                              Move to
                              <AdminSelect
                                disabled={busy}
                                aria-label={`Stage for ${candidate.fullName}`}
                                value={candidate.stage}
                                onChange={(event) =>
                                  void update(candidate, {
                                    stage: event.target.value as PipelineStage,
                                  })
                                }
                                className={`mt-1 ${inputClass}`}
                              >
                                {PIPELINE_STAGES.map((value) => (
                                  <option key={value} value={value}>
                                    {STAGE_LABELS[value]}
                                  </option>
                                ))}
                              </AdminSelect>
                            </Label>
                          </article>
                        );
                      })}
                      {stageCandidates.length === 0 && (
                        <p className="rounded-lg border border-dashed border-input px-3 py-8 text-center text-xs text-muted-foreground">
                          {total
                            ? "No candidates match these filters."
                            : "No candidates in this stage."}
                        </p>
                      )}
                    </div>
                  </section>
                );
              })}
            </div>
          </div>
        </div>
      )}
      {selected && (
        <CandidateProfile
          key={candidateKey(selected)}
          candidate={selected}
          interviewEnabled={interviewEnabled}
          pending={pending.includes(candidateKey(selected)) || sending !== null}
          onClose={() => setSelectedKey(null)}
          onUpdate={update}
        />
      )}
    </div>
  );
}
