const PM = "product_manager";
const SD = "software_developer";
const now = new Date("2027-01-16T13:00:00.000Z");

const slots = [9, 10, 11].map((hour) => {
  const utc = hour + 5;
  return {
    id: String(hour),
    date: "2027-01-16",
    startsAt: `2027-01-16T${utc}:00:00.000Z`,
    endsAt: `2027-01-16T${utc}:30:00.000Z`,
  };
});

const application = (participationId, personId, role, ...slotIds) => ({
  participationId,
  personId,
  role,
  slotIds,
});
const interviewer = (interviewerId, permittedRoles, ...slotIds) => ({
  interviewerId,
  permittedRoles,
  slotIds,
});
const assignment = (participationId, interviewerId, slotId) => ({
  participationId,
  interviewerId,
  slotId,
});
const unscheduled = (participationId, reason) => ({ participationId, reason });

function snapshot(applications, interviewers, fixedBookings = []) {
  return {
    periodId: "winter",
    inputRevision: 7,
    slots,
    applications,
    interviewers,
    fixedBookings,
  };
}

const planCases = [
  {
    name: "assign the flexible applicant later to make room for the applicant with one slot",
    input: snapshot(
      [
        application("alex", "alex", PM, "9", "10"),
        application("sam", "sam", PM, "9"),
      ],
      [interviewer("pm", [PM], "9", "10")],
    ),
    assignments: [assignment("alex", "pm", "10"), assignment("sam", "pm", "9")],
  },
  {
    name: "book both interviews for a dual applicant at different times",
    input: snapshot(
      [
        application("alex-pm", "alex", PM, "9", "10"),
        application("alex-sd", "alex", SD, "9"),
      ],
      [interviewer("pm", [PM], "9", "10"), interviewer("sd", [SD], "9")],
    ),
    assignments: [
      assignment("alex-pm", "pm", "10"),
      assignment("alex-sd", "sd", "9"),
    ],
  },
  {
    name: "explain the cross-role conflict when the dual applicant has one time",
    input: snapshot(
      [
        application("alex-pm", "alex", PM, "9"),
        application("alex-sd", "alex", SD, "9"),
      ],
      [interviewer("pm", [PM], "9"), interviewer("sd", [SD], "9")],
    ),
    assignments: [assignment("alex-pm", "pm", "9")],
    unscheduled: [unscheduled("alex-sd", "PERSON_CONFLICT")],
  },
  {
    name: "reserve the both-role interviewer for SD when PM has another option",
    input: snapshot(
      [
        application("alex", "alex", PM, "9"),
        application("sam", "sam", SD, "9"),
      ],
      [interviewer("both", [PM, SD], "9"), interviewer("pm", [PM], "9")],
    ),
    assignments: [
      assignment("alex", "pm", "9"),
      assignment("sam", "both", "9"),
    ],
  },
  ...[PM, SD].map((role) => ({
    name: `exclude an available interviewer who cannot interview a ${role} applicant`,
    input: snapshot(
      [application("alex", "alex", role, "9")],
      [
        interviewer("qualified", [role], "10"),
        interviewer("wrong-role", [role === PM ? SD : PM], "9"),
      ],
    ),
    assignments: [],
    unscheduled: [unscheduled("alex", "NO_SHARED_TIME")],
  })),
];

module.exports = {
  PM,
  SD,
  now,
  slots,
  application,
  interviewer,
  assignment,
  unscheduled,
  snapshot,
  planCases,
};
