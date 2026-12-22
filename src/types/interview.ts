import type { CandidateRole, NotificationSummary } from "./ats";

export const INTERVIEW_ROLES = [
  "product_manager",
  "software_developer",
] as const;
export const INTERVIEW_TIME_ZONE = "America/New_York";
export const MAX_INTERVIEW_BUFFER_MINUTES = 2_147_483_647;
export const INTERVIEW_WRITE_HEADERS = { "X-Interview-Request": "1" } as const;

export const BOOKING_STATUSES = [
  "SCHEDULED",
  "IN_PROGRESS",
  "COMPLETED",
  "CANCELLED",
] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];
export const BOOKING_TRANSITIONS: Readonly<
  Record<BookingStatus, readonly BookingStatus[]>
> = {
  SCHEDULED: ["SCHEDULED", "IN_PROGRESS", "CANCELLED"],
  IN_PROGRESS: ["COMPLETED"],
  COMPLETED: [],
  CANCELLED: [],
};

export interface InterviewApiError {
  error: string;
  code: string;
  fields?: Record<string, string[]>;
  bookingIds?: string[];
  missingAvailability?: { candidateApplications: number; interviewers: number };
}
export interface ApplicationRef {
  role: CandidateRole;
  applicationId: string;
}
export interface InterviewSlotView {
  id: string;
  date: string;
  startsAt: string;
  endsAt: string;
  role?: CandidateRole | null;
}
export interface InterviewGrid {
  periodId: string;
  gridVersion: number;
  slots: InterviewSlotView[];
}

export interface PeriodConfig {
  name: string;
  startDate: string;
  endDate: string;
  openDates: string[];
  startTime: string;
  endTime: string;
  slotDurationMinutes: number;
  bufferTimeMinutes?: number;
  softwareDeveloperSlotDurationMinutes?: number;
}
export interface InterviewPeriodView extends PeriodConfig {
  bufferTimeMinutes: number;
  softwareDeveloperSlotDurationMinutes: number;
  id: string;
  isOpen: boolean;
  candidateAccessEndsAt: string;
  gridVersion: number;
  inputRevision: number;
  geometryFrozen: boolean;
}
export type SavePeriodRequest =
  | ({ action: "create"; slotDurationMinutes?: number } & Omit<
      PeriodConfig,
      "slotDurationMinutes"
    >)
  | ({
      action: "update";
      periodId: string;
      expectedRevision: number;
    } & PeriodConfig)
  | {
      action: "close";
      periodId: string;
      expectedRevision: number;
      confirm: true;
    };
export interface PeriodResponse {
  period: InterviewPeriodView | null;
}

export type PortalIdentity =
  | { kind: "candidate"; role: CandidateRole; expiresAt: string }
  | {
      kind: "interviewer";
      name: string;
      permittedRoles: CandidateRole[];
      expiresAt: string;
    };
export type SignInRequest =
  | { kind: "candidate"; code: string }
  | { kind: "interviewer"; email: string; password: string };
export interface SessionResponse {
  identity: PortalIdentity;
}
export interface SuccessResponse {
  success: true;
}

export interface InterviewerView {
  id: string;
  name: string;
  email: string;
  permittedRoles: CandidateRole[];
  disabledAt: string | null;
  rostered: boolean;
  version: number;
}
export type SaveInterviewerRequest =
  | {
      action: "create";
      name: string;
      email: string;
      password: string;
      permittedRoles: CandidateRole[];
      periodId?: string;
    }
  | {
      action: "update";
      interviewerId: string;
      expectedVersion: number;
      name?: string;
      password?: string;
      permittedRoles?: CandidateRole[];
    }
  | {
      action: "set-roster";
      interviewerId: string;
      periodId: string;
      expectedVersion: number;
      rostered: boolean;
    }
  | {
      action: "disable";
      interviewerId: string;
      expectedVersion: number;
      confirm: true;
    };
export interface InterviewersResponse {
  interviewers: InterviewerView[];
  periodId: string | null;
}
export interface InterviewerResponse {
  interviewer: InterviewerView;
}

export type DeliveryStatus =
  | "PENDING"
  | "SENDING"
  | "SENT"
  | "FAILED"
  | "UNCERTAIN"
  | "SUPPRESSED"
  | "EXPIRED";
export type InvitationBatchRequest =
  | { kind: "interview"; action?: "send"; expectedPeriodId?: string }
  | {
      kind: "interview";
      action: "reissue";
      application: ApplicationRef;
      confirm: true;
      expectedPeriodId?: string;
    };
export interface InvitationBatchResponse extends NotificationSummary {
  periodId: string;
  queued: number;
  eligibleByRole: Record<CandidateRole, number>;
  distinctPeople: number;
}
export interface InvitationDeliveryView extends ApplicationRef {
  fullName: string;
  status: DeliveryStatus;
  updatedAt: string;
}
export interface InvitationDeliveryResponse {
  periodId: string | null;
  periodName: string | null;
  eligibleByRole: Record<CandidateRole, number>;
  distinctPeople: number;
  deliveries: InvitationDeliveryView[];
}

export interface AvailabilityResponse extends InterviewGrid {
  cells: InterviewSlotView[];
  selectedCellIds: string[];
  requiredCellIds: string[];
  slotIds: string[];
  availabilityVersion: number;
  submittedAt: string | null;
  editable: boolean;
  requiredSlotIds: string[];
}
interface AvailabilityRevision {
  periodId: string;
  gridVersion: number;
  availabilityVersion: number;
}
export type SaveAvailabilityRequest = AvailabilityRevision & (
  | { cellIds: string[] }
  | { slotIds: string[] }
);
export interface CandidateTrackingRow extends ApplicationRef {
  fullName: string;
  invitationStatus: DeliveryStatus | "NOT_INVITED";
  submittedAt: string | null;
}
export interface InterviewerTrackingRow {
  interviewerId: string;
  name: string;
  permittedRoles: CandidateRole[];
  submittedAt: string | null;
}
export interface TrackingResponse {
  periodId: string | null;
  candidates: CandidateTrackingRow[];
  interviewers: InterviewerTrackingRow[];
  missingCandidateApplications: number;
  missingCandidatePeople: number;
  missingInterviewers: number;
}

export interface SchedulingApplication {
  participationId: string;
  personId: string;
  role: CandidateRole;
  slotIds: readonly string[];
}
export interface SchedulingInterviewer {
  interviewerId: string;
  permittedRoles: readonly CandidateRole[];
  slotIds: readonly string[];
}
export interface SchedulingAssignment {
  participationId: string;
  interviewerId: string;
  slotId: string;
}
export interface SchedulingSnapshot {
  periodId: string;
  inputRevision: number;
  bufferTimeMinutes?: number;
  slots: readonly InterviewSlotView[];
  applications: readonly SchedulingApplication[];
  interviewers: readonly SchedulingInterviewer[];
  fixedBookings: readonly (SchedulingAssignment & { personId: string })[];
}
export type UnscheduledReason =
  | "MISSING_AVAILABILITY"
  | "NO_QUALIFIED_INTERVIEWER"
  | "NO_SHARED_TIME"
  | "PERSON_CONFLICT"
  | "OCCUPIED_SLOTS"
  | "COMPETITION"
  | "SEARCH_INCOMPLETE";
export interface UnscheduledApplication {
  participationId: string;
  reason: UnscheduledReason;
}
export interface SchedulingResult {
  complete: boolean;
  scheduledCount: number;
  unscheduledCount: number;
  assignments: SchedulingAssignment[];
  unscheduled: UnscheduledApplication[];
}

export interface CandidateInterviewStatus {
  kind: "candidate";
  role: CandidateRole;
  status: "NEEDS_AVAILABILITY" | "AWAITING_BOOKING" | BookingStatus;
  slot: InterviewSlotView | null;
}
export interface InterviewCalendarAssignment {
  id: string;
  candidateName: string;
  role: CandidateRole;
  slot: InterviewSlotView;
  status: BookingStatus | "PROPOSED";
}
export interface InterviewerAssignment extends InterviewCalendarAssignment {
  status: BookingStatus;
  version: number;
}
export interface InterviewerDashboard {
  kind: "interviewer";
  permittedRoles: CandidateRole[];
  remainingScheduled: number;
  inProgress: number;
  nextAssignment: InterviewerAssignment | null;
}
export type InterviewMeResponse =
  | CandidateInterviewStatus
  | InterviewerDashboard;
export interface WeekScheduleRequest {
  weekStart?: string;
}
export interface WeekScheduleResponse {
  weekStart: string;
  weekEnd: string;
  assignments: InterviewerAssignment[];
}
export interface AdminBookingView
  extends InterviewerAssignment, SchedulingAssignment, ApplicationRef {
  interviewerName: string;
}
export type SaveBookingRequest =
  | ({
      action: "assign";
      periodId: string;
      expectedRevision: number;
      confirm: true;
    } & SchedulingAssignment)
  | {
      action: "move";
      bookingId: string;
      expectedVersion: number;
      interviewerId: string;
      slotId: string;
      confirm: true;
    }
  | {
      action: "cancel";
      bookingId: string;
      expectedVersion: number;
      confirm: true;
    }
  | {
      action: "reopen";
      periodId: string;
      participationId: string;
      expectedRevision: number;
      confirm: true;
    };
export interface BookingResponse {
  booking: AdminBookingView | null;
}
export interface BookingCandidateOption extends ApplicationRef {
  participationId: string;
  candidateName: string;
  slotIds: string[];
  autoSchedulingBlocked: boolean;
}
export interface BookingInterviewerOption {
  interviewerId: string;
  interviewerName: string;
  permittedRoles: CandidateRole[];
  slotIds: string[];
}
export interface BookingPeriodsResponse {
  periods: { id: string; name: string; isOpen: boolean }[];
}
export interface BookingsResponse {
  periodId: string;
  inputRevision: number;
  slots: InterviewSlotView[];
  candidates: BookingCandidateOption[];
  interviewers: BookingInterviewerOption[];
  bookings: AdminBookingView[];
}
export type PreviewRequest =
  | { action: "create"; periodId: string; continueWithMissing: boolean }
  | { action: "discard"; previewId: string }
  | { action: "publish"; previewId: string; inputRevision: number };
export interface PreviewInterviewerSchedule {
  interviewerId: string;
  interviewerName: string;
  assignments: InterviewCalendarAssignment[];
  bookedMinutes: number;
  availableMinutes: number;
  filledMinutes: number;
  juniors: number;
  seniors: number;
}

export interface PreviewView extends SchedulingResult {
  id: string;
  periodId: string;
  inputRevision: number;
  expiresAt: string;
  status: "DRAFT" | "DISCARDED" | "PUBLISHED";
  assignments: (SchedulingAssignment &
    ApplicationRef & {
      candidateName: string;
      interviewerName: string;
      slot: InterviewSlotView;
    })[];
  unscheduled: (UnscheduledApplication &
    ApplicationRef & { candidateName: string })[];
  distinctPeople: number;
  calendar?: {
    dates: string[];
    startTime: string;
    endTime: string;
    interviewers: PreviewInterviewerSchedule[];
  };
}
export interface PublishResult {
  previewId: string;
  bookings: AdminBookingView[];
}
export type PreviewResponse =
  | { preview: PreviewView }
  | { result: PublishResult };

export type RubricField = { id: string; label: string; required: boolean } & (
  | { kind: "points"; min: number; max: number }
  | { kind: "boolean" }
  | {
      kind: "choice";
      options: { id: string; label: string; juniorOnly?: boolean }[];
    }
  | { kind: "text" }
);
export interface RubricDefinition {
  sections: { id: string; label: string; fields: RubricField[] }[];
}
export interface RubricVersion extends RubricDefinition {
  id: string;
  role: CandidateRole;
  version: number;
  maxPoints: number;
}
export interface SaveRubricRequest {
  role: CandidateRole;
  definition: RubricDefinition;
  expectedVersion: number | null;
}
export interface RubricsResponse {
  rubrics: RubricVersion[];
}
export interface RubricResponse {
  rubric: RubricVersion;
}
export interface EligibilityRequest extends ApplicationRef {
  periodId: string;
  juniorEligible: boolean;
  expectedRevision: number;
}
export interface EligibilityStatusResponse {
  periodId: string | null;
  inputRevision: number | null;
  juniorEligible: boolean;
  editable: boolean;
}
export interface EligibilityResponse {
  juniorEligible: boolean;
  inputRevision: number;
}
export interface StartBookingRequest {
  expectedVersion: number;
  confirm: true;
}
export interface EvaluationForm {
  booking: InterviewerAssignment;
  rubric: RubricVersion;
  juniorEligible: boolean;
}
export interface EvaluationSubmission {
  answers: Record<string, number | boolean | string>;
  interviewNotes: string;
}
export interface EvaluationResult {
  bookingId: string;
  points: number;
  maxPoints: number;
  submittedAt: string;
}
export type EvaluationResponse =
  | { status: "IN_PROGRESS"; form: EvaluationForm }
  | { status: "COMPLETED"; result: EvaluationResult };
export interface InterviewEvaluationHistory
  extends EvaluationSubmission, EvaluationResult {
  periodName: string;
  authorName: string;
  rubric: RubricVersion;
}
export interface EvaluationHistoryResponse {
  evaluations: InterviewEvaluationHistory[];
}
