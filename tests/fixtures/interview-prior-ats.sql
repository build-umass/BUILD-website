INSERT INTO "product_managers" (
  id, "updatedAt", "fullName", email, "graduatingYear", majors, "resumeLink", "hoursPerWeek",
  availability, "previouslyApplied", "whyBuild", "leadershipExperience", "excitingTechnology", stage, "reviewerScore"
) VALUES (
  'prior-pm', now(), 'Alex Example', ' Alex@example.test ', 2029, 'CS', 'https://example.test/resume', 3,
  'Monday', false, 'Synthetic PM answer', 'Synthetic example', 'Synthetic example', 'INTERVIEW', 81
);
INSERT INTO "software_developers" (
  id, "updatedAt", "fullName", email, "graduatingYear", majors, "resumeLink", "hoursPerWeek",
  availability, "previouslyApplied", "whyBuild", "projectExperience", "technologyToLearn", "confidenceGit",
  "confidenceCloud", "confidenceDatabase", stage
) VALUES (
  'prior-sd', now(), 'Alex Example', 'alex@example.test', 2029, 'CS', 'https://example.test/resume', 3,
  'Friday', false, 'Synthetic SD answer', 'Synthetic example', 'Synthetic example', 3, 3, 3, 'INTERVIEW'
);
