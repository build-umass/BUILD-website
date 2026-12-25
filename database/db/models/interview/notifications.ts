import type { CandidateRole } from "../../../../src/types/ats";

export interface BookingNoticePayload {
  role: CandidateRole;
  candidateName: string;
  interviewerName: string;
  startsAt: string;
  endsAt: string;
  previousStartsAt?: string;
  previousEndsAt?: string;
  reason?: "APPLICATION_DELETED";
}
