const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');
const { Prisma } = require('@prisma/client');

// Exercise production TypeScript with Node's built-in runner, without a new
// test dependency or a connection to the configured application database.
function load(relative, stubs = {}, cache = new Map()) {
  const filename = path.resolve(__dirname, '..', relative);
  if (cache.has(filename)) return cache.get(filename).exports;
  const instance = new Module(filename, module);
  cache.set(filename, instance);
  instance.filename = filename;
  instance.paths = Module._nodeModulePaths(path.dirname(filename));
  const originalRequire = instance.require.bind(instance);
  instance.require = (name) => {
    if (Object.hasOwn(stubs, name)) return stubs[name];
    const target = path.resolve(path.dirname(filename), name);
    if (name.startsWith('.') && fs.existsSync(`${target}.ts`)) {
      return load(`${target}.ts`, stubs, cache);
    }
    return originalRequire(name);
  };
  instance._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    fileName: filename,
  }).outputText, filename);
  return instance.exports;
}

const original = {
  id: 'candidate-1', fullName: 'Jane Smith', email: 'jane@example.test',
  resumeLink: 'https://example.test/resume', graduatingYear: 2028, hoursPerWeek: 3,
  majors: 'Computer Science', minors: null, currentCourses: 'Algorithms',
  availability: 'Monday, Friday', previouslyApplied: false,
  skillPython: true, skillJava: false, confidenceGit: 0,
  whyBuild: 'Build useful tools', projectExperience: 'Community project',
  createdAt: new Date('2026-11-01T12:00:00Z'),
  updatedAt: new Date('2026-11-01T12:00:00Z'),
  stage: 'APPLIED', starred: false, internalNotes: '',
  reviewerScore: null, technicalScore: null,
};
const model = load('database/db/models/ats.ts', { '../prisma': { prisma: {} } });
const filters = load('src/components/admin/ats-filters.ts');
const candidate = model.toCandidate(original, 'software_developer');

test('candidate profile preserves all original answers including false, zero and null', () => {
  const excluded = new Set(['id', 'createdAt', 'updatedAt', 'stage', 'starred', 'internalNotes', 'reviewerScore', 'technicalScore']);
  assert.deepEqual(candidate.answers, Object.fromEntries(Object.entries(original).filter(([key]) => !excluded.has(key))));
  assert.equal(candidate.createdAt, '2026-11-01T12:00:00.000Z');
  assert.equal(candidate.role, 'software_developer');
});

test('candidate mutation accepts only editable fields with bounded scores', () => {
  const identity = { id: original.id, role: 'software_developer' };
  for (const patch of [
    { stage: 'INTERVIEW' }, { starred: false }, { internalNotes: '' },
    { reviewerScore: 0, technicalScore: 100 }, { technicalScore: null },
  ]) assert.equal(model.candidateUpdateSchema.safeParse({ ...identity, ...patch }).success, true);
  for (const patch of [
    {}, { stage: 'REJECTED' }, { starred: 'true' }, { email: 'changed@example.test' },
    { reviewerScore: -1 }, { technicalScore: 101 }, { technicalScore: NaN },
    { technicalScore: Infinity }, { reviewerScore: '80' }, { internalNotes: 'x'.repeat(20001) },
  ]) assert.equal(model.candidateUpdateSchema.safeParse({ ...identity, ...patch }).success, false);
});

test('answer, star and score filters compose without losing false or zero answers', () => {
  const match = (patch, entry = candidate) => filters.matchesCandidate(entry, { ...filters.EMPTY_FILTERS, ...patch });
  assert.equal(match({ answerField: 'skillJava', answerValue: 'no' }), true);
  assert.equal(match({ answerField: 'skillPython', answerValue: 'true' }), true);
  assert.equal(match({ answerField: 'graduatingYear', answerValue: '202' }), false);
  assert.equal(match({ answerField: 'graduatingYear', answerValue: '2028' }), true);
  assert.equal(match({ answerField: 'confidenceGit', answerValue: '0' }), true);
  assert.equal(match({ answerField: 'leadershipExperience', answerValue: 'yes' }), false);
  assert.equal(match({ search: 'ALGORITHMS' }), true);
  assert.equal(match({ starredOnly: true }), false);
  assert.equal(match({ minTechnicalScore: '0' }), false);
  assert.equal(match({ minTechnicalScore: '0' }, { ...candidate, technicalScore: 0 }), true);
  assert.equal(match({ starredOnly: true, minTechnicalScore: '80', search: 'community' }, { ...candidate, starred: true, technicalScore: 85 }), true);
  assert.notEqual(filters.candidateKey(candidate), filters.candidateKey({ ...candidate, role: 'product_manager' }));
});

test('grad year and the selected application hours range must both match', () => {
  const selected = { ...filters.EMPTY_FILTERS, graduatingYear: '2028', hoursPerWeek: '3' };
  assert.equal(filters.HOURS_PER_WEEK_LABELS[3], '5–6 hours');
  assert.equal(filters.matchesCandidate(candidate, selected), true);
  assert.equal(filters.matchesCandidate(candidate, { ...selected, graduatingYear: '2029' }), false);
  assert.equal(filters.matchesCandidate(candidate, { ...selected, hoursPerWeek: '5' }), false);
});

test('resume links allow only HTTP(S)', () => {
  for (const value of ['javascript:alert(1)', 'data:text/html,hello', '/relative', 'not a URL']) {
    assert.equal(filters.safeResumeUrl(value), null);
  }
  assert.equal(filters.safeResumeUrl('https://example.test/resume'), 'https://example.test/resume');
});

function response() {
  return {
    headers: {}, code: 200, body: undefined,
    setHeader(key, value) { this.headers[key] = value; },
    status(code) { this.code = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

test('candidate route enforces authentication, method, validation and missing-record handling', async () => {
  let session = null;
  let updates = 0;
  const handler = load('src/pages/api/admin/ats/candidates.ts', {
    'next-auth/next': { getServerSession: async () => session },
    '../pages/api/auth/[...nextauth]': { authOptions: {} },
    '../../../../../database/db/models/ats': {
      ...model, listCandidates: async () => [candidate],
      updateCandidate: async (id, role, patch) => {
        updates++;
        if (id === 'missing') throw new Prisma.PrismaClientKnownRequestError('missing', { code: 'P2025', clientVersion: '6' });
        assert.equal(role, 'software_developer');
        return { ...candidate, ...patch };
      },
    },
  }).default;
  const invoke = async (method, body, headers = {}) => {
    const res = response();
    await handler({ method, body, headers }, res);
    assert.equal(res.headers['Cache-Control'], 'no-store');
    return res;
  };
  assert.equal((await invoke('GET')).code, 401);
  assert.equal((await invoke('PATCH', {})).code, 401);
  session = { user: { id: 'interviewer' } };
  assert.equal((await invoke('GET')).code, 403);
  session = { user: { id: 'admin' } };
  assert.equal((await invoke('DELETE')).code, 405);
  assert.deepEqual((await invoke('GET')).body.candidates, [candidate]);
  assert.equal((await invoke('PATCH', { id: original.id, role: 'software_developer', stage: 'INVALID' })).code, 400);
  assert.equal(updates, 0);
  const saved = await invoke('PATCH', { id: original.id, role: 'software_developer', stage: 'INTERVIEW', starred: true });
  assert.equal(saved.code, 200);
  assert.equal(saved.body.candidate.stage, 'INTERVIEW');
  assert.equal(saved.body.candidate.starred, true);
  assert.equal((await invoke('PATCH', { id: 'missing', role: 'software_developer', starred: true })).code, 404);
  const previousFlag = process.env.INTERVIEW_FEATURE_ENABLED;
  const previousOrigin = process.env.INTERVIEW_PORTAL_ORIGIN;
  try {
    process.env.INTERVIEW_FEATURE_ENABLED = 'true';
    process.env.INTERVIEW_PORTAL_ORIGIN = 'https://build.example.test';
    const patch = { id: original.id, role: 'software_developer', starred: false };
    assert.equal((await invoke('PATCH', patch)).code, 403);
    assert.equal((await invoke('PATCH', patch, { origin: 'https://other.example.test', 'x-interview-request': '1' })).code, 403);
    assert.equal((await invoke('PATCH', patch, { origin: 'https://build.example.test' })).code, 403);
    assert.equal((await invoke('PATCH', patch, { origin: 'https://build.example.test', 'x-interview-request': '1' })).code, 200);
  } finally {
    if (previousFlag === undefined) delete process.env.INTERVIEW_FEATURE_ENABLED;
    else process.env.INTERVIEW_FEATURE_ENABLED = previousFlag;
    if (previousOrigin === undefined) delete process.env.INTERVIEW_PORTAL_ORIGIN;
    else process.env.INTERVIEW_PORTAL_ORIGIN = previousOrigin;
  }
});
