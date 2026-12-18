const assert = require('assert');

const storage = {};
global.localStorage = {
  getItem: key => (key in storage ? storage[key] : null),
  setItem: (key, value) => { storage[key] = String(value); },
  removeItem: key => { delete storage[key]; },
  clear: () => { Object.keys(storage).forEach(key => delete storage[key]); }
};

let A = require('../scripts/nova_auto_apply.js');
const base = () => Object.assign({}, A.DEFAULT_PROFILE, { jobTitles: 'Software Engineer' });
const job = (overrides) => Object.assign({
  source: 'remotive',
  id: '1',
  url: 'https://jobs.example.invalid/1?utm=campaign',
  title: 'Senior Software Engineer',
  company: 'Acme',
  location: 'USA',
  remote: true,
  salary: '$120k - $150k',
  employmentTypes: ['full_time'],
  description: 'Python and React role'
}, overrides);

function reset() {
  global.localStorage.clear();
  A.setPaused(false);
  A.saveProfile(base());
  A.saveTracker([]);
}

// Filters reject mismatches and unverifiable values instead of widening results.
let profile = base();
assert(A.evaluateJob(job(), profile).match);
assert(!A.evaluateJob(job({ title: 'Product Designer' }), profile).match);
assert(!A.evaluateJob(job(), Object.assign(base(), { exclusions: 'react' })).match);
assert(!A.evaluateJob(job(), Object.assign(base(), { keywords: 'golang' })).match);
assert(A.evaluateJob(job(), Object.assign(base(), { keywords: 'python' })).match);
assert(!A.evaluateJob(job(), Object.assign(base(), { experienceLevels: ['entry'] })).match);
assert(A.evaluateJob(job(), Object.assign(base(), { experienceLevels: ['senior'] })).match);
assert(!A.evaluateJob(job({ title: 'Software Engineer', description: 'no info' }), Object.assign(base(), { experienceLevels: ['mid'] })).match);
assert(!A.evaluateJob(job(), Object.assign(base(), { workTypes: ['onsite'] })).match);
assert(A.evaluateJob(job(), Object.assign(base(), { workTypes: ['remote'] })).match);
assert(!A.evaluateJob(job({ remote: false, location: 'Austin, TX' }), Object.assign(base(), { location: 'Denver' })).match);
assert(A.evaluateJob(job({ remote: false, location: 'Austin, TX' }), Object.assign(base(), { location: 'Austin' })).match);
assert(!A.evaluateJob(job(), Object.assign(base(), { salaryMin: '160000' })).match);
assert(A.evaluateJob(job(), Object.assign(base(), { salaryMin: '100000' })).match);
assert(!A.evaluateJob(job({ salary: '' }), Object.assign(base(), { salaryMin: '100000' })).match);
assert(A.evaluateJob(job({ salary: '' }), Object.assign(base(), { salaryMin: '100000', allowUnlistedSalary: true })).match);
assert(!A.evaluateJob(job(), Object.assign(base(), { employmentTypes: ['contract'] })).match);
assert.deepStrictEqual(A.parseSalaryRange('$50/hr'), { min: 104000, max: 104000 });
assert(!A.isProfileComplete(Object.assign(base(), { salaryMin: '180000', salaryMax: '100000' })).complete);

// Search-only copies must never overwrite or transmit the older profile or history.
const legacyProfile = '  ' + JSON.stringify(Object.assign(base(), {
  fullName: 'Test Applicant',
  email: 'person@example.invalid',
  phone: '555-0100',
  resume: { name: 'resume.pdf', dataBase64: 'c2FtcGxl' },
  answers: { 'work authorization': 'yes' }
})) + '  ';
const legacyHistory = ' \n' + JSON.stringify([{
  status: 'applied', detail: 'Existing detail',
  job: job({ id: 'legacy', description: 'Existing description' }),
  questions: [{ label: 'Existing question', answer: 'Existing answer' }]
}]) + '\n ';
global.localStorage.setItem('nova_auto_apply_profile_v1', legacyProfile);
global.localStorage.setItem('nova_auto_apply_tracker_v1', legacyHistory);
profile = A.loadProfile();
assert.strictEqual(profile.jobTitles, '', 'legacy profile fields are not imported for search');
assert(!('fullName' in profile));
assert(!('resume' in profile));
assert.strictEqual(global.localStorage.getItem('nova_auto_apply_profile_v1'), legacyProfile);
assert.strictEqual(A.loadTracker()[0].status, A.STATUS.LEGACY_UNVERIFIED);
assert.match(A.loadTracker()[0].detail, /previous status: applied/);
assert.strictEqual(global.localStorage.getItem('nova_auto_apply_tracker_v1'), legacyHistory);
A.saveProfile(Object.assign(base(), {
  jobTitles: 'Data Engineer',
  fullName: 'Another Test',
  email: 'another@example.invalid',
  resume: { dataBase64: 'c2FtcGxl' }
}));
assert.strictEqual(A.loadProfile().jobTitles, 'Data Engineer');
assert.strictEqual(global.localStorage.getItem('nova_auto_apply_profile_v1'), legacyProfile);
assert(!/Another Test|another@example\.invalid|c2FtcGxl/.test(global.localStorage.getItem('nova_auto_apply_search_profile_v2')));
assert(A.recordEntry(job({ id: 'new', company: 'Different', url: 'https://jobs.example.invalid/new' }), A.STATUS.MATCHED));
assert.strictEqual(global.localStorage.getItem('nova_auto_apply_tracker_v1'), legacyHistory);
assert.strictEqual(A.loadTracker().length, 2);
delete require.cache[require.resolve('../scripts/nova_auto_apply.js')];
A = require('../scripts/nova_auto_apply.js');
assert.strictEqual(A.loadProfile().jobTitles, 'Data Engineer');
assert.strictEqual(A.loadTracker().length, 2);
assert.strictEqual(global.localStorage.getItem('nova_auto_apply_profile_v1'), legacyProfile);
assert.strictEqual(global.localStorage.getItem('nova_auto_apply_tracker_v1'), legacyHistory);
assert.strictEqual(A.clearLegacyData('invalid'), false);
assert.strictEqual(global.localStorage.getItem('nova_auto_apply_profile_v1'), legacyProfile);
const originalRemoveItem = global.localStorage.removeItem;
global.localStorage.removeItem = () => { throw new Error('Storage unavailable'); };
assert.strictEqual(A.clearLegacyData('profile'), false);
global.localStorage.removeItem = originalRemoveItem;
assert.strictEqual(global.localStorage.getItem('nova_auto_apply_profile_v1'), legacyProfile);
assert.strictEqual(A.clearLegacyData('profile'), true);
assert.strictEqual(global.localStorage.getItem('nova_auto_apply_profile_v1'), null);
assert.strictEqual(global.localStorage.getItem('nova_auto_apply_tracker_v1'), legacyHistory);
assert.strictEqual(A.loadProfile().jobTitles, 'Data Engineer');
assert.strictEqual(A.clearLegacyData('history'), true);
assert.strictEqual(global.localStorage.getItem('nova_auto_apply_tracker_v1'), null);
assert.strictEqual(A.loadTracker().length, 1);

(async () => {
  reset();
  let fetchCalls = 0;
  let submissionCalls = 0;
  global.fetch = async () => { fetchCalls++; throw new Error('Unexpected network request'); };
  global.localStorage.setItem('nova_auto_apply_profile_v1', legacyProfile);
  global.localStorage.setItem('nova_auto_apply_tracker_v1', legacyHistory);
  global.localStorage.removeItem('nova_auto_apply_search_profile_v2');
  let searchProfile;
  const withoutNewFilters = await A.runOnce({ fetchers: { remotive: async p => { searchProfile = p; return []; } } });
  assert.match(withoutNewFilters.error, /job title/i);
  assert.strictEqual(searchProfile, undefined);
  A.saveProfile(Object.assign(base(), { jobTitles: 'Data Engineer' }));
  await A.runOnce({ fetchers: { remotive: async p => { searchProfile = p; return []; } } });
  assert.strictEqual(searchProfile.jobTitles, 'Data Engineer');
  assert(!('fullName' in searchProfile));
  assert(!('resume' in searchProfile));
  assert(!('answers' in searchProfile));
  assert.strictEqual(global.localStorage.getItem('nova_auto_apply_profile_v1'), legacyProfile);
  assert.strictEqual(global.localStorage.getItem('nova_auto_apply_tracker_v1'), legacyHistory);
  reset();
  const listings = [
    job({ id: '1' }),
    job({ id: '2', title: 'Product Designer', url: 'https://jobs.example.invalid/2' }),
    job({ id: '3', url: 'https://jobs.example.invalid/3', company: 'Other' }),
    job({ id: '4', url: 'https://jobs.example.invalid/1?ref=duplicate' })
  ];
  const fetchers = { remotive: async () => listings };
  const injectedSubmit = async () => { submissionCalls++; return { status: 'applied' }; };

  A.saveProfile(Object.assign(base(), { salaryMin: '180000', salaryMax: '100000' }));
  let invalidSearchCalled = false;
  const invalidSummary = await A.runOnce({
    fetchers: { remotive: async () => { invalidSearchCalled = true; return listings; } }
  });
  assert.match(invalidSummary.error, /salary range/i);
  assert.strictEqual(invalidSearchCalled, false);
  A.saveProfile(base());

  let summary = await A.runOnce({ fetchers, submit: injectedSubmit });
  assert.deepStrictEqual(Object.keys(summary), ['found', 'matched', 'skipped', 'duplicates', 'limited', 'stopped', 'paused', 'error']);
  assert.deepStrictEqual(
    [summary.found, summary.matched, summary.skipped, summary.duplicates, summary.limited, summary.stopped, summary.paused, summary.error],
    [4, 2, 1, 1, 0, false, false, '']
  );
  assert.strictEqual(submissionCalls, 0, 'a caller-supplied submit function is never used');
  assert.strictEqual(fetchCalls, 0, 'job search tests do not contact external services');
  const tracked = A.loadTracker();
  assert.deepStrictEqual(tracked.map(entry => entry.status), [A.STATUS.MATCHED, A.STATUS.MATCHED]);
  assert(!JSON.stringify(tracked).includes('description'));
  assert(A.findDuplicate(job({ id: 'new', url: 'https://different.example.invalid/path' }), tracked), 'same employer/title/location is deduplicated');
  assert.strictEqual(A.setEntryStatus(tracked[0].keys[0], A.STATUS.USER_REPORTED_APPLIED), true);
  assert.strictEqual(A.loadTracker()[0].status, A.STATUS.USER_REPORTED_APPLIED);

  summary = await A.runOnce({ fetchers, submit: injectedSubmit });
  assert.strictEqual(summary.matched, 0);
  assert.strictEqual(summary.duplicates, 3);
  assert.strictEqual(submissionCalls, 0);

  const unauthorized = await A.submitApplication(job(), base(), {}, false);
  assert.strictEqual(unauthorized.status, A.STATUS.UNSUPPORTED);
  assert.match(unauthorized.reason, /authorization/i);
  const authorizedButUnavailable = await A.submitApplication(job(), base(), {}, true);
  assert.strictEqual(authorizedButUnavailable.status, A.STATUS.UNSUPPORTED);
  assert.match(authorizedButUnavailable.reason, /integration/i);
  assert.strictEqual(fetchCalls, 0, 'submission guard must not make network requests');
  const retry = await A.retryWithAnswers('id:remotive:1', { 'work authorization': 'yes' }, { submit: injectedSubmit });
  assert.strictEqual(retry.status, A.STATUS.UNSUPPORTED);
  assert.strictEqual(submissionCalls, 0);
  assert(!global.localStorage.getItem('nova_auto_apply_search_profile_v2').includes('work authorization'));

  // A paused search makes no fetcher call, and a stopped in-flight search receives cancellation.
  A.setPaused(true);
  let calledWhilePaused = false;
  summary = await A.runOnce({ fetchers: { remotive: async () => { calledWhilePaused = true; return []; } } });
  assert.strictEqual(summary.paused, true);
  assert.strictEqual(calledWhilePaused, false);
  A.setPaused(false);
  summary = await A.runOnce({
    fetchers: {
      remotive: async () => {
        A.setPaused(true);
        return [];
      }
    }
  });
  assert.strictEqual(summary.paused, true, 'pausing while listings load prevents further matching');
  A.setPaused(false);

  const pendingSearch = A.runOnce({
    fetchers: {
      remotive: async (p, signal) => new Promise(resolve => {
        signal.addEventListener('abort', () => resolve([]), { once: true });
      })
    }
  });
  assert.strictEqual(A.getRunState().running, true);
  assert.strictEqual(A.stopRun(), true);
  summary = await pendingSearch;
  assert.strictEqual(summary.stopped, true);
  assert.strictEqual(A.getRunState().running, false);

  // Previous "applied" records are not presented as verified submissions.
  const legacyRaw = JSON.stringify([{
    keys: ['id:remotive:old'],
    status: 'applied',
    detail: 'Application submitted',
    job: job({ id: 'old', description: 'old description' })
  }]);
  global.localStorage.setItem('nova_auto_apply_tracker_v1', legacyRaw);
  const migrated = A.loadTracker().find(entry => entry.legacy);
  assert.strictEqual(migrated.status, A.STATUS.LEGACY_UNVERIFIED);
  assert.match(migrated.detail, /cannot verify/i);
  assert(!JSON.stringify(migrated).includes('description'));
  assert.strictEqual(global.localStorage.getItem('nova_auto_apply_tracker_v1'), legacyRaw);
  const forged = A.recordEntry(job({ id: 'forged' }), 'applied', 'Application submitted');
  assert.strictEqual(forged.status, A.STATUS.LEGACY_UNVERIFIED);

  // A quota/storage failure must never be reported as a saved match.
  reset();
  const originalSetItem = global.localStorage.setItem;
  global.localStorage.setItem = (key, value) => {
    if (key === 'nova_auto_apply_search_tracker_v2') throw new Error('Storage unavailable');
    originalSetItem(key, value);
  };
  summary = await A.runOnce({ fetchers: { remotive: async () => [job()] } });
  global.localStorage.setItem = originalSetItem;
  assert.strictEqual(summary.matched, 0);
  assert.match(summary.error, /could not save/i);
  assert.strictEqual(A.loadTracker().length, 0);

  let saves = 0;
  global.localStorage.setItem = (key, value) => {
    if (key === 'nova_auto_apply_search_tracker_v2' && ++saves > 1) throw new Error('Storage unavailable');
    originalSetItem(key, value);
  };
  summary = await A.runOnce({ fetchers: { remotive: async () => [job(), job({ id: '2', company: 'Other', url: 'https://jobs.example.invalid/2' })] } });
  global.localStorage.setItem = originalSetItem;
  assert.strictEqual(summary.matched, 1);
  assert.match(summary.error, /earlier saved matches/i);
  assert.strictEqual(A.loadTracker().length, 1);

  console.log('ALL PASS');
})().catch(error => {
  console.error(error);
  process.exit(1);
});
