const assert = require("node:assert/strict");
const { test } = require("node:test");
const { PrismaClient } = require("@prisma/client");
const { isolatedInterviewUrl, load } = require("./helpers/interview-db.cjs");

const databaseUrl = isolatedInterviewUrl(
  process.env.INTERVIEW_FOUNDATION_TEST_URL,
);

test(
  "additive PostgreSQL constraints and ATS deletion isolate dual applications",
  { skip: !databaseUrl },
  async () => {
    const db = new PrismaClient({ datasourceUrl: databaseUrl });
    globalThis.prisma = db;
    try {
      const { updateApplicationStage, deleteApplications } = load(
        "database/db/models/interview/ats-lifecycle.ts",
      );
      const { savePeriod } = load("database/db/models/interview/period.ts");
      const pm = await db.productManager.findUniqueOrThrow({
        where: { id: "prior-pm" },
      });
      const sd = await db.softwareDeveloper.findUniqueOrThrow({
        where: { id: "prior-sd" },
      });
      assert.equal(pm.availability, "Monday");
      assert.equal(sd.availability, "Friday");
      assert.equal(pm.reviewerScore, 81);
      const geometry = {
        name: "Winter",
        startDate: "2099-01-16",
        endDate: "2099-01-16",
        startTime: "09:00",
        endTime: "11:00",
        candidateAccessEndsAt: new Date("2099-01-17T05:00Z"),
      };
      const period = await db.interviewPeriod.create({ data: geometry });
      const reject = async (promise) =>
        assert.rejects(
          promise,
          (error) =>
            ["P2002", "P2003", "P2004"].includes(error.code) ||
            (error.name === "PrismaClientUnknownRequestError" &&
              error.message.includes('code: "23514"')),
        );
      await reject(db.interviewPeriod.create({ data: geometry }));
      const historical = await db.interviewPeriod.create({
        data: { ...geometry, name: "Prior", isOpen: false },
      });
      const person = await db.interviewPerson.create({
        data: {
          periodId: period.id,
          normalizedEmail: pm.email.trim().toLowerCase(),
        },
      });
      assert.equal(person.normalizedEmail, sd.email.trim().toLowerCase());
      const otherPerson = await db.interviewPerson.create({
        data: {
          periodId: historical.id,
          normalizedEmail: person.normalizedEmail,
        },
      });
      const base = { periodId: period.id, personId: person.id };
      await reject(
        db.interviewParticipation.create({
          data: {
            ...base,
            role: "product_manager",
            softwareDeveloperId: sd.id,
          },
        }),
      );
      const pmEntry = await db.interviewParticipation.create({
        data: { ...base, role: "product_manager", productManagerId: pm.id },
      });
      const sdEntry = await db.interviewParticipation.create({
        data: {
          ...base,
          role: "software_developer",
          softwareDeveloperId: sd.id,
        },
      });
      const oldPm = await db.interviewParticipation.create({
        data: {
          periodId: historical.id,
          personId: otherPerson.id,
          role: "product_manager",
          productManagerId: pm.id,
        },
      });
      for (const entry of [pmEntry, sdEntry]) {
        await db.interviewInvitation.create({
          data: {
            participationId: entry.id,
            codeDigest: `fixture-digest-${entry.id}`,
            expiresAt: geometry.candidateAccessEndsAt,
          },
        });
        await db.interviewPortalSession.create({
          data: {
            participationId: entry.id,
            invitationVersion: 1,
            tokenDigest: `fixture-token-${entry.id}`,
            expiresAt: geometry.candidateAccessEndsAt,
          },
        });
        await db.interviewNotification.create({
          data: {
            eventKey: `invitation:${entry.id}`,
            revision: 1,
            recipientKey: `candidate:${entry.id}`,
            recipientEmail: person.normalizedEmail,
            participationId: entry.id,
            kind: "INVITATION",
            payload: {},
            secret: {
              create: {
                ciphertext: Buffer.from("synthetic ciphertext"),
                expiresAt: geometry.candidateAccessEndsAt,
              },
            },
          },
        });
      }
      await updateApplicationStage(pm.id, pmEntry.role, {
        stage: "FINAL_REVIEW",
      });
      assert.ok(
        (
          await db.interviewInvitation.findUniqueOrThrow({
            where: { participationId: pmEntry.id },
          })
        ).revokedAt,
      );
      assert.ok(
        (
          await db.interviewPortalSession.findFirstOrThrow({
            where: { participationId: pmEntry.id },
          })
        ).revokedAt,
      );
      assert.equal(
        await db.interviewNotification.count({
          where: {
            participationId: pmEntry.id,
            status: "SUPPRESSED",
            secret: null,
          },
        }),
        1,
      );
      assert.equal(
        (
          await db.interviewInvitation.findUniqueOrThrow({
            where: { participationId: sdEntry.id },
          })
        ).revokedAt,
        null,
      );
      assert.equal(
        await db.interviewNotification.count({
          where: {
            participationId: sdEntry.id,
            status: "PENDING",
            secret: { isNot: null },
          },
        }),
        1,
      );
      assert.equal(
        (
          await db.interviewPeriod.findUniqueOrThrow({
            where: { id: period.id },
          })
        ).inputRevision,
        2,
      );
      await updateApplicationStage(pm.id, pmEntry.role, { stage: "INTERVIEW" });
      const makeSlot = async (periodId, hour) => {
        const day = await db.interviewDay.upsert({
          where: { periodId_date: { periodId, date: geometry.startDate } },
          create: { periodId, date: geometry.startDate },
          update: {},
        });
        return db.interviewSlot.create({
          data: {
            periodId,
            dayId: day.id,
            startsAt: new Date(`2099-01-16T${hour}:00Z`),
            endsAt: new Date(`2099-01-16T${hour}:30Z`),
          },
        });
      };
      const nine = await makeSlot(period.id, 14);
      const ten = await makeSlot(period.id, 15);
      const eleven = await makeSlot(period.id, 16);
      const oldNine = await makeSlot(historical.id, 14);
      const makeInterviewer = (name, permittedRoles) =>
        db.interviewer.create({
          data: {
            name,
            normalizedEmail: `${name}@example.test`,
            passwordHash: "fixture",
            permittedRoles,
          },
        });
      await reject(makeInterviewer("empty", []));
      const pmInterviewer = await makeInterviewer("pm", ["product_manager"]);
      const sdInterviewer = await makeInterviewer("sd", ["software_developer"]);
      await db.interviewRoster.createMany({
        data: [
          { periodId: period.id, interviewerId: pmInterviewer.id },
          { periodId: period.id, interviewerId: sdInterviewer.id },
          { periodId: historical.id, interviewerId: pmInterviewer.id },
        ],
      });
      const book = (entry, interviewer, slot, extra = {}) =>
        db.interviewBooking.create({
          data: {
            periodId: entry.periodId,
            participationId: entry.id,
            personId: entry.personId,
            role: entry.role,
            slotId: slot.id,
            interviewerId: interviewer.id,
            ...extra,
          },
        });
      const scheduled = await book(pmEntry, pmInterviewer, nine);
      await reject(book(sdEntry, sdInterviewer, nine));
      await reject(book(pmEntry, pmInterviewer, ten));
      await reject(
        book(sdEntry, sdInterviewer, ten, { personId: otherPerson.id }),
      );
      await reject(book(sdEntry, sdInterviewer, oldNine));
      await reject(
        db.interviewCandidateSelection.create({
          data: {
            periodId: period.id,
            participationId: pmEntry.id,
            slotId: oldNine.id,
          },
        }),
      );
      await reject(
        db.interviewInterviewerSelection.create({
          data: {
            periodId: period.id,
            interviewerId: pmInterviewer.id,
            slotId: oldNine.id,
          },
        }),
      );
      const sdBooking = await book(sdEntry, sdInterviewer, ten);
      await assert.rejects(
        updateApplicationStage(pm.id, pmEntry.role, { stage: "FINAL_REVIEW" }),
        { code: "UNRESOLVED_INTERVIEWS" },
      );
      const oldRubric = await db.interviewRubricVersion.create({
        data: { role: pmEntry.role, version: 1, definition: {}, maxPoints: 32 },
      });
      const sdRubric = await db.interviewRubricVersion.create({
        data: { role: sdEntry.role, version: 1, definition: {}, maxPoints: 24 },
      });
      const oldCompleted = await book(oldPm, pmInterviewer, oldNine, {
        status: "COMPLETED",
        rubricVersionId: oldRubric.id,
        startedAt: oldNine.startsAt,
        juniorEligibleAtStart: false,
      });
      await db.interviewBooking.update({
        where: { id: sdBooking.id },
        data: {
          status: "COMPLETED",
          rubricVersionId: sdRubric.id,
          startedAt: eleven.startsAt,
          juniorEligibleAtStart: false,
        },
      });
      for (const booking of [oldCompleted, sdBooking]) {
        await db.interviewEvaluation.create({
          data: {
            bookingId: booking.id,
            interviewerId: booking.interviewerId,
            answers: { introduction: 0 },
            points: 0,
            maxPoints: 24,
            interviewNotes: `${booking.role} notes\nsecond line`,
          },
        });
      }
      // Force the final application delete to fail after cancellations were queued.
      await db.$executeRaw`
        CREATE FUNCTION reject_fixture_pm_delete() RETURNS trigger
        LANGUAGE plpgsql AS $fixture$
        BEGIN
          RAISE EXCEPTION 'synthetic application delete rollback';
        END
        $fixture$
      `;
      await db.$executeRaw`
        CREATE TRIGGER reject_fixture_pm_delete BEFORE DELETE ON product_managers
        FOR EACH ROW EXECUTE FUNCTION reject_fixture_pm_delete()
      `;
      const beforeDelete = await db.interviewPeriod.findUniqueOrThrow({
        where: { id: period.id },
      });
      try {
        await assert.rejects(
          deleteApplications(pmEntry.role, pm.id),
          /synthetic application delete rollback/,
        );
        assert.equal(
          await db.productManager.count({ where: { id: pm.id } }),
          1,
        );
        assert.equal(
          await db.interviewBooking.count({ where: { id: scheduled.id } }),
          1,
        );
        assert.equal(
          await db.interviewEvaluation.count({
            where: { bookingId: oldCompleted.id },
          }),
          1,
        );
        assert.equal(
          await db.interviewNotification.count({
            where: { bookingId: scheduled.id },
          }),
          0,
        );
        assert.equal(
          (
            await db.interviewPeriod.findUniqueOrThrow({
              where: { id: period.id },
            })
          ).inputRevision,
          beforeDelete.inputRevision,
        );
      } finally {
        await db.$executeRaw`DROP TRIGGER reject_fixture_pm_delete ON product_managers`;
        await db.$executeRaw`DROP FUNCTION reject_fixture_pm_delete()`;
      }
      await deleteApplications(pmEntry.role, pm.id);
      assert.equal(
        await db.interviewBooking.count({ where: { id: scheduled.id } }),
        0,
      );
      assert.equal(
        await db.interviewEvaluation.count({
          where: { bookingId: oldCompleted.id },
        }),
        0,
      );
      assert.equal(
        (
          await db.interviewEvaluation.findUniqueOrThrow({
            where: { bookingId: sdBooking.id },
          })
        ).interviewNotes,
        "software_developer notes\nsecond line",
      );
      assert.equal(
        await db.interviewNotification.count({
          where: { bookingId: scheduled.id, kind: "BOOKING_CANCELLED" },
        }),
        2,
      );
      assert.equal(await db.interviewPerson.count(), 2);
      assert.equal(await db.interviewer.count(), 2);
      assert.equal(await db.interviewRubricVersion.count(), 2);
      await updateApplicationStage(sd.id, sdEntry.role, {
        stage: "FINAL_REVIEW",
      });
      assert.equal(
        await db.interviewEvaluation.count({
          where: { bookingId: sdBooking.id },
        }),
        1,
      );

      const { id: _pmId, email: _pmEmail, ...pmFields } = pm;
      const removedIds = [];
      const applicationIds = [];
      for (const [status, slot] of [
        ["SCHEDULED", nine],
        ["IN_PROGRESS", eleven],
      ]) {
        const application = await db.productManager.create({
          data: {
            ...pmFields,
            email: `${status.toLowerCase()}@example.test`,
            stage: "INTERVIEW",
          },
        });
        const person = await db.interviewPerson.create({
          data: { periodId: period.id, normalizedEmail: application.email },
        });
        const entry = await db.interviewParticipation.create({
          data: {
            periodId: period.id,
            personId: person.id,
            role: pmEntry.role,
            productManagerId: application.id,
          },
        });
        const booking = await book(
          entry,
          pmInterviewer,
          slot,
          status === "SCHEDULED"
            ? {}
            : {
                status,
                rubricVersionId: oldRubric.id,
                startedAt: slot.startsAt,
                juniorEligibleAtStart: false,
              },
        );
        removedIds.push(booking.id);
        applicationIds.push(application.id);
        await db.interviewNotification.create({
          data: {
            eventKey: `booking:${booking.id}`,
            revision: 1,
            recipientKey: `candidate:${entry.id}`,
            recipientEmail: application.email,
            participationId: entry.id,
            bookingId: booking.id,
            kind: "BOOKING_CONFIRMED",
            payload: {},
          },
        });
        await assert.rejects(
          updateApplicationStage(application.id, pmEntry.role, { stage: "RESUME_REVIEW" }),
          { code: "UNRESOLVED_INTERVIEWS" },
        );
      }
      const closing = await db.interviewPeriod.findUniqueOrThrow({
        where: { id: period.id },
      });
      const closed = await savePeriod({
        action: "close",
        periodId: period.id,
        expectedRevision: closing.inputRevision,
        confirm: true,
      });
      assert.equal(closed.isOpen, false);
      assert.equal(closed.inputRevision, closing.inputRevision + 1);
      assert.deepEqual(
        await db.interviewBooking.findMany({
          where: { periodId: period.id },
          select: { id: true },
        }),
        [{ id: sdBooking.id }],
      );
      assert.equal(
        await db.interviewEvaluation.count({ where: { bookingId: sdBooking.id } }),
        1,
      );
      assert.equal(
        await db.interviewNotification.count({
          where: { bookingId: { in: removedIds }, status: "SUPPRESSED" },
        }),
        2,
      );
      for (const applicationId of applicationIds) {
        const moved = await updateApplicationStage(applicationId, pmEntry.role, { stage: "RESUME_REVIEW" });
        assert.equal(moved.stage, "RESUME_REVIEW");
      }

      await deleteApplications(sdEntry.role);
      assert.equal(
        await db.interviewEvaluation.count({
          where: { bookingId: sdBooking.id },
        }),
        0,
      );
      assert.equal(await db.interviewPerson.count(), 4);
      assert.equal(await db.interviewer.count(), 2);
      assert.equal(await db.interviewRubricVersion.count(), 2);
    } finally {
      delete globalThis.prisma;
      await db.$disconnect();
    }
  },
);
