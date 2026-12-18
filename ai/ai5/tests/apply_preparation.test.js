const assert = require('assert');

const storage = Object.create(null);
let writes = 0;
global.localStorage = {
  getItem: key => Object.prototype.hasOwnProperty.call(storage, key) ? storage[key] : null,
  setItem: (key, value) => { writes++; storage[key] = String(value); },
  removeItem: key => { delete storage[key]; }
};
let networkCalls = 0;
global.fetch = async () => { networkCalls++; throw new Error('Unexpected network'); };
const A = require('../scripts/nova_auto_apply.js');

const drafts = A.createPreparationStore();
const before = writes;
assert(drafts.update('job-a', 'name', 'Synthetic Applicant'));
assert(drafts.update('job-a', 'notes', 'Only facts supplied by the applicant'));
assert(drafts.update('job-a', 'resumeName', 'synthetic-resume.pdf'));
assert(drafts.update('job-b', 'email', 'test@example.invalid'));
assert.deepStrictEqual(drafts.get('job-b'), { email: 'test@example.invalid' });
assert.deepStrictEqual(drafts.get('job-a'), {
  name: 'Synthetic Applicant', notes: 'Only facts supplied by the applicant', resumeName: 'synthetic-resume.pdf'
});
assert.strictEqual(drafts.update('job-a', 'token', 'secret'), false);
const copy = drafts.get('job-a');
copy.name = 'changed';
assert.strictEqual(drafts.get('job-a').name, 'Synthetic Applicant');
assert.strictEqual(writes, before, 'drafts never touch browser storage');
drafts.clear();
assert.deepStrictEqual(drafts.get('job-a'), {});
assert.strictEqual(networkCalls, 0);

const profileKey = 'nova_auto_apply_search_profile_v2';
const trackerKey = 'nova_auto_apply_search_tracker_v2';
const existingProfile = { jobTitles: 'Old', opaqueData: { retained: 'synthetic' } };
const existingEntry = {
  status: 'matched', extra: { retained: 'synthetic' },
  job: { source: 'fixture', id: 'old', title: 'Engineer', company: 'Old', url: 'https://example.invalid/old' }
};
storage[profileKey] = JSON.stringify(existingProfile);
storage[trackerKey] = JSON.stringify([existingEntry]);
assert(A.saveProfile(Object.assign({}, A.DEFAULT_PROFILE, { jobTitles: 'New', fullName: 'not saved' })));
assert.deepStrictEqual(JSON.parse(storage[profileKey]).opaqueData, existingProfile.opaqueData);
assert(!storage[profileKey].includes('not saved'));
const next = { source: 'fixture', id: 'new', title: 'Engineer', company: 'New', url: 'https://example.invalid/new' };
assert(A.recordEntry(next, A.STATUS.MATCHED));
assert.deepStrictEqual(JSON.parse(storage[trackerKey])[1], existingEntry);
assert(A.setEntryStatus('id:fixture:old', A.STATUS.USER_REPORTED_APPLIED));
assert.deepStrictEqual(JSON.parse(storage[trackerKey])[1].extra, existingEntry.extra);
assert(A.recordEntry(existingEntry.job, A.STATUS.MATCHED));
assert.strictEqual(JSON.parse(storage[trackerKey])[1].status, A.STATUS.USER_REPORTED_APPLIED);

storage[trackerKey] = '{not valid json';
assert.strictEqual(A.recordEntry(next, A.STATUS.MATCHED), null);
assert.strictEqual(A.setEntryStatus('id:fixture:old', A.STATUS.USER_REPORTED_APPLIED), false);
assert.strictEqual(storage[trackerKey], '{not valid json');
storage[profileKey] = '{not valid json';
assert.strictEqual(A.saveProfile(A.DEFAULT_PROFILE), false);
assert.strictEqual(storage[profileKey], '{not valid json');

Promise.all([
  A.submitApplication(next, {}, {}, false),
  A.submitApplication(next, {}, {}, true),
  A.retryWithAnswers('id:fixture:new', { answer: 'synthetic' })
]).then(results => {
  results.forEach(result => assert.strictEqual(result.status, A.STATUS.UNSUPPORTED));
  assert.strictEqual(networkCalls, 0);
  console.log('PREPARATION PASS');
}).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
