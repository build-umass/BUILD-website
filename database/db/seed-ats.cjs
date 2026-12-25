const { PrismaClient, PipelineStage } = require("@prisma/client");

function localDatabaseUrl() {
  if (process.env.NODE_ENV === "production") {
    throw new Error("ATS seeding is disabled in production.");
  }

  let url;
  try {
    url = new URL(process.env.ATS_TEST_DATABASE_URL);
  } catch {
    throw new Error(
      "Set ATS_TEST_DATABASE_URL to your local test database URL.",
    );
  }

  const protocols = ["postgres:", "postgresql:", "prisma+postgres:"];
  const hosts = ["localhost", "127.0.0.1", "[::1]"];
  if (
    !protocols.includes(url.protocol) ||
    !hosts.includes(url.hostname) ||
    url.searchParams.has("host") ||
    url.searchParams.has("hostaddr")
  ) {
    throw new Error(
      "ATS_TEST_DATABASE_URL must point to a local PostgreSQL database.",
    );
  }

  return url.href;
}

function candidate(stage, index, role, name) {
  return {
    fullName: `[Test] ${name}`,
    email: `ats-seed-${role}-${stage.toLowerCase()}@example.test`,
    graduatingYear: 2027 + (index % 3),
    majors: role === "dev" ? "Computer Science" : "Informatics",
    resumeLink: "https://example.test/ats-sample-resume",
    hoursPerWeek: 3 + (index % 4),
    availability: index % 2 === 0 ? "Monday, Wednesday" : "Tuesday, Thursday",
    previouslyApplied: index % 2 === 1,
    whyBuild: "I want to build software for local nonprofits.",
    stage,
    starred: (index + (role === "pm" ? 1 : 0)) % 2 === 0,
    reviewerScore: index > 0 ? 65 + index * 6 : null,
    internalNotes:
      index > 0 ? "Synthetic applicant for local ATS testing." : "",
  };
}

async function seed() {
  const prisma = new PrismaClient({ datasourceUrl: localDatabaseUrl() });
  try {
    const stages = Object.values(PipelineStage);
    const developerNames = [
      "Maya Chen",
      "Alex Rivera",
      "Jordan Patel",
      "Riley Brooks",
      "Sam Okafor",
      "Taylor Nguyen",
    ];
    const managerNames = [
      "Jane Smith",
      "Morgan Kim",
      "Casey Reed",
      "Avery Jones",
      "Jamie Singh",
      "Drew Park",
    ];
    const developers = stages.map((stage, index) => ({
      ...candidate(stage, index, "dev", developerNames[index]),
      projectExperience:
        "Built a volunteer scheduling app for a class project.",
      technologyToLearn: "PostgreSQL and database design.",
      skillTypeScript: index % 2 === 0,
      skillPython: index % 2 === 1,
      confidenceGit: 1 + (index % 5),
      confidenceCloud: 3,
      confidenceDatabase: 4,
      technicalScore: index >= 2 ? 58 + index * 7 : null,
    }));
    const managers = stages.map((stage, index) => ({
      ...candidate(stage, index, "pm", managerNames[index]),
      leadershipExperience:
        "Coordinated a student team to plan a campus event.",
      excitingTechnology: "Accessible design tools and user research.",
    }));

    const [dev, pm] = await prisma.$transaction([
      prisma.softwareDeveloper.createMany({
        data: developers,
        skipDuplicates: true,
      }),
      prisma.productManager.createMany({
        data: managers,
        skipDuplicates: true,
      }),
    ]);
    const inserted = dev.count + pm.count;
    console.log(
      `ATS seed complete. Added ${inserted} candidates. ${developers.length + managers.length - inserted} already existed.`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

seed().catch((error) => {
  // Connection errors can contain credentials. Print only the Prisma error code.
  const message =
    error instanceof Error && error.constructor === Error
      ? error.message
      : `Check that your local database is running and initialized (code: ${error.code ?? error.errorCode ?? "unknown"}).`;
  console.error(`ATS seed failed. ${message}`);
  process.exitCode = 1;
});
