const { randomBytes } = require("node:crypto");
const { PrismaClient } = require("@prisma/client");
const { loadEnvConfig } = require("@next/env");
const { load } = require("./helpers/interview-db.cjs");

const periodName = "[Test] Interview scheduling";
const roles = ["product_manager", "software_developer"];

function localDatabaseUrl() {
  if (process.env.NODE_ENV === "production") throw new Error("Run the seed in development.");
  loadEnvConfig(process.cwd(), true);
  const url = new URL(process.env.INTERVIEW_TEST_DATABASE_URL ?? process.env.DATABASE_URL);
  if (
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
    url.searchParams.has("host") || url.searchParams.has("hostaddr")
  ) {
    throw new Error("The interview seed requires a local PostgreSQL database.");
  }
  return url.href;
}

async function seed(db, now) {
  const { buildPeriodGeometry } = load("database/db/models/interview/period.ts");
  const { addCalendarDays, newYorkWeekStart } = load("src/lib/interview/time.ts");
  const { lockPeriodCatalog } = load("database/db/models/interview/transactions.ts");
  const credentials = load("database/db/models/interview/credentials.ts");
  const key = credentials.credentialKey();
  const passwordHash = await credentials.hashInterviewerPassword(randomBytes(32).toString("hex"));
  const startDate = addCalendarDays(newYorkWeekStart(now), 7);
  const endDate = addCalendarDays(startDate, 2);
  const config = {
    name: periodName, startDate, endDate, startTime: "09:00", endTime: "13:00",
    slotDurationMinutes: 30, softwareDeveloperSlotDurationMinutes: 45,
  };
  const geometry = buildPeriodGeometry({ ...config, openDates: [startDate, addCalendarDays(startDate, 1), endDate] });
  return db.$transaction(async (tx) => {
    await lockPeriodCatalog(tx);
    const open = await tx.interviewPeriod.findFirst({ where: { isOpen: true } });
    if (open?.name === periodName) return open;
    if (open) throw new Error("Close the current interview period before opening a test period.");

    const period = await tx.interviewPeriod.create({
      data: { ...config, candidateAccessEndsAt: geometry.candidateAccessEndsAt, geometryFrozenAt: now },
    });
    const periodId = period.id;
    for (const { date, slots } of geometry.days) {
      const day = await tx.interviewDay.create({ data: { periodId, date } });
      await tx.interviewSlot.createMany({ data: slots.map((slot) => ({ ...slot, periodId, dayId: day.id })) });
    }
    const slots = await tx.interviewSlot.findMany({ where: { periodId }, orderBy: { startsAt: "asc" } });
    for (let index = 0; index < 30; index++) {
      const role = roles[index % roles.length];
      const label = String(index + 1).padStart(2, "0");
      const email = `candidate-${label}.${periodId}@example.test`;
      const data = {
        fullName: `[Test] Candidate ${label}`, email, stage: "INTERVIEW",
        graduatingYear: now.getFullYear() + 2, majors: "Computer Science",
        resumeLink: "https://example.test/resume", hoursPerWeek: 4,
        availability: "Monday, Tuesday, Wednesday", previouslyApplied: false,
        whyBuild: "Synthetic scheduling fixture.",
      };
      const application = role === roles[0]
        ? { productManagerId: (await tx.productManager.create({
          data: { ...data, leadershipExperience: "Synthetic", excitingTechnology: "Synthetic" },
        })).id }
        : { softwareDeveloperId: (await tx.softwareDeveloper.create({
          data: { ...data, projectExperience: "Synthetic", technologyToLearn: "Synthetic", confidenceGit: 3, confidenceCloud: 3, confidenceDatabase: 3 },
        })).id };
      const person = await tx.interviewPerson.create({ data: { periodId, normalizedEmail: email } });
      const participation = await tx.interviewParticipation.create({
        data: { ...application, periodId, role, personId: person.id, submittedAt: now, availabilityVersion: 1 },
      });
      let codeDigest;
      do {
        codeDigest = credentials.scopedDigest(key, "invitation", credentials.createInvitationCode());
      } while (!(await tx.interviewIssuedCode.createMany({ data: [{ digest: codeDigest }], skipDuplicates: true })).count);
      await tx.interviewInvitation.create({
        data: { participationId: participation.id, codeDigest, expiresAt: period.candidateAccessEndsAt },
      });
      const selected = slots.filter((slot) => slot.role === role).filter((_, slotIndex) => (slotIndex + index) % 3 !== 0);
      await tx.interviewCandidateSelection.createMany({
        data: selected.map(({ id: slotId }) => ({ periodId, participationId: participation.id, slotId })),
      });
    }

    for (let index = 0; index < 8; index++) {
      const label = String(index + 1).padStart(2, "0");
      const permittedRoles = index < 4 ? [roles[index % roles.length]] : roles;
      const interviewer = await tx.interviewer.create({
        data: { name: `[Test] Interviewer ${label}`, normalizedEmail: `interviewer-${label}.${periodId}@example.test`, passwordHash, permittedRoles },
      });
      await tx.interviewRoster.create({
        data: { periodId, interviewerId: interviewer.id, submittedAt: now, availabilityVersion: 1 },
      });
      const selected = slots.filter((slot, slotIndex) => permittedRoles.includes(slot.role) && (slotIndex + index) % 5 !== 0);
      await tx.interviewInterviewerSelection.createMany({
        data: selected.map(({ id: slotId }) => ({ periodId, interviewerId: interviewer.id, slotId })),
      });
    }
    return period;
  }, { timeout: 30_000 });
}

async function main() {
  const db = new PrismaClient({ datasourceUrl: localDatabaseUrl() });
  globalThis.prisma = db;
  try {
    const now = new Date();
    const period = await seed(db, now);
    const { readSchedulingSnapshot } = load("database/db/models/interview/snapshot.ts");
    const { scheduleInterviews } = load("database/db/models/interview/scheduling.ts");
    const snapshot = await readSchedulingSnapshot(period.id, now);
    const result = scheduleInterviews(snapshot, { now });
    const workloads = new Map(snapshot.interviewers.map(({ interviewerId }) => [interviewerId, 0]));
    for (const { interviewerId } of result.assignments) {
      workloads.set(interviewerId, workloads.get(interviewerId) + 1);
    }
    console.log(JSON.stringify({
      period: period.name, startDate: period.startDate, endDate: period.endDate,
      candidates: snapshot.applications.length, interviewers: snapshot.interviewers.length,
      scheduled: result.scheduledCount, complete: result.complete,
      bookingsPerInterviewer: [...workloads.values()].sort((a, b) => a - b),
    }));
  } finally {
    await db.$disconnect();
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error.code ?? error.message);
    process.exitCode = 1;
  });
}
