import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  buildFacebookAuctionPayload,
  buildFacebookAuctionPreviewDocument,
  clearPendingPublishMarker,
  connectFacebookCloud,
  facebookAuctionDocumentFields,
  findLatestReportDate,
  getFacebookCloudStatus,
  parseBidValue,
  parseCsv,
  parseSheetCsv,
  publishFacebookAuctionNight,
  publishScraperAlert,
  resolveReportOutDir,
  retryPendingFacebookUploads,
  scraperAlertDocumentFields,
  writePendingPublishMarker,
} from '../src/facebook/cloud.js';

const REPORT_DATE = '2026-12-28';

async function makeNightlyFolder(overrides = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'facebook-cloud-'));
  const report = {
    ok: false,
    mode: 'auto-discover',
    cutoffBoise: '2026-12-28 22:00:00 MST',
    reportDate: REPORT_DATE,
    generatedAt: '2026-12-29T08:14:23.743Z',
    dailyRows: 4,
    ...overrides.report,
  };
  const sheetCsv =
    overrides.sheetCsv ??
    [
      'MONDAY,12/28,,',
      'Auction #,Bid,Winner,Description',
      'Mon1,$25.50,Riley Example,"Corded Leaf Blower, 18V"',
      'Mon2,,,No comment item',
      'Mon3,,Needs review.,Review item',
      'Mon4,,Couldn’t read.,Broken item',
      '',
      '1 no bids,,,',
      '1 sold,,,',
      '$25.50 total bids,,,',
      '',
    ].join('\n');
  const closeCsv =
    overrides.closeCsv ??
    [
      'post_url,title,lot_number,latest_commenter,comment_time,status',
      'https://example.invalid/1,Blower,Mon1,Riley Example,2026-12-28 19:58:00 MST,OK',
      'https://example.invalid/2,No comment,Mon2,,,No comments.',
      'https://example.invalid/3,Review,Mon3,,,Needs review.',
      'https://example.invalid/4,Broken,Mon4,,,Couldn’t read.',
      '',
    ].join('\n');
  const xlsx = Buffer.from('fake-xlsx-bytes');
  await writeFile(
    path.join(dir, `facebook-nightly-${REPORT_DATE}-run-report.json`),
    `${JSON.stringify(report, null, 2)}\n`,
  );
  await writeFile(path.join(dir, `facebook-auction-sheet-${REPORT_DATE}.csv`), sheetCsv);
  await writeFile(path.join(dir, `facebook-auction-close-${REPORT_DATE}.csv`), closeCsv);
  await writeFile(path.join(dir, `facebook-auction-sheet-${REPORT_DATE}.xlsx`), xlsx);
  return { dir, report, sheetCsv, closeCsv, xlsx };
}

function memoryCredentialStore(initial = null) {
  const state = { credentials: initial && { ...initial } };
  return {
    state,
    read: () => (state.credentials ? { ...state.credentials } : null),
    write: (value) => {
      state.credentials = { ...value };
    },
    clear: () => {
      state.credentials = null;
    },
  };
}

function jsonResponse(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => (body === undefined ? '' : JSON.stringify(body)),
  };
}

test('parseCsv and sheet CSV parsing handle quoted commas and the summary rows', () => {
  const rows = parseCsv('a,"b,c","d""e"\n1,2,3\n');
  assert.deepEqual(rows, [
    ['a', 'b,c', 'd"e'],
    ['1', '2', '3'],
  ]);

  const sheet = parseSheetCsv(
    [
      'MONDAY,12/28,,',
      'Auction #,Bid,Winner,Description',
      'Mon1,$25.00,Rich,"Item, with comma"',
      'Mon2,,,No comment item',
      '',
      '1 no bids,,,',
      '1 sold,,,',
      '$25 total bids,,,',
    ].join('\n'),
  );
  assert.equal(sheet.dayLabel, 'MONDAY');
  assert.equal(sheet.dateLabel, '12/28');
  assert.equal(sheet.rows.length, 2);
  assert.equal(sheet.rows[0].description, 'Item, with comma');
  assert.equal(parseBidValue('$25.50'), 25.5);
  assert.equal(parseBidValue('1,250.00'), 1250);
  assert.equal(parseBidValue('Needs review.'), null);
  assert.equal(parseBidValue(''), null);
});

test('building the Facebook auction payload reconstructs statuses and totals from the sheet files', async () => {
  const { dir, report, xlsx } = await makeNightlyFolder();
  try {
    const payload = buildFacebookAuctionPayload({ reportDate: REPORT_DATE, outDir: dir });
    assert.equal(payload.reportDate, REPORT_DATE);
    assert.equal(payload.report.generatedAt, report.generatedAt);
    assert.equal(payload.rows.length, 4);
    assert.deepEqual(payload.rows[0], {
      auctionNumber: 'Mon1',
      bid: '$25.50',
      bidValue: 25.5,
      winner: 'Riley Example',
      description: 'Corded Leaf Blower, 18V',
      status: 'OK',
      reviewReason: '',
    });
    assert.equal(payload.rows[1].status, 'No comments.');
    assert.equal(payload.rows[2].status, 'Needs review.');
    assert.equal(payload.rows[3].status, 'Couldn’t read.');
    assert.deepEqual(payload.summary, {
      totalLots: 4,
      sold: 1,
      noBids: 1,
      needsReview: 2,
      couldNotRead: 1,
      totalBidValue: 25.5,
      totalBidsLabel: '$25.50',
    });
    assert.equal(payload.sheets.xlsx.filename, `facebook-auction-sheet-${REPORT_DATE}.xlsx`);
    assert.equal(payload.sheets.xlsx.contentType, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    assert.deepEqual(payload.sheets.xlsx.data, xlsx);
    assert.equal(
      payload.sheets.csv.size,
      Buffer.byteLength(readFileSync(path.join(dir, `facebook-auction-sheet-${REPORT_DATE}.csv`))),
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('the Firestore document fields match the shared schema and use bytes for sheets', async () => {
  const { dir, xlsx } = await makeNightlyFolder();
  try {
    const payload = buildFacebookAuctionPayload({ reportDate: REPORT_DATE, outDir: dir });
    const fields = facebookAuctionDocumentFields(payload, { uid: 'uid-scrubber' });
    assert.equal(fields.schemaVersion.integerValue, '1');
    assert.equal(fields.date.stringValue, REPORT_DATE);
    assert.equal(fields.reportDate.stringValue, REPORT_DATE);
    assert.equal(fields.status.stringValue, 'issues');
    assert.equal(fields.source.stringValue, 'discount-boise-scrubber');
    assert.equal(fields.updatedBy.stringValue, 'uid-scrubber');
    assert.equal(fields.updatedAt, undefined);
    assert.equal(fields.uploadedAt, undefined);

    const summary = fields.summary.mapValue.fields;
    assert.equal(summary.totalLots.integerValue, '4');
    assert.equal(summary.sold.integerValue, '1');
    assert.equal(summary.noBids.integerValue, '1');
    assert.equal(summary.needsReview.integerValue, '2');
    assert.equal(summary.couldNotRead.integerValue, '1');
    assert.equal(summary.totalBidValue.doubleValue, 25.5);
    assert.equal(summary.totalBidsLabel.stringValue, '$25.50');

    const rows = fields.rows.arrayValue.values;
    assert.equal(rows.length, 4);
    const first = rows[0].mapValue.fields;
    assert.equal(first.auctionNumber.stringValue, 'Mon1');
    assert.equal(first.bidValue.doubleValue, 25.5);
    assert.equal(first.status.stringValue, 'OK');
    assert.equal(rows[1].mapValue.fields.bidValue.nullValue, null);

    const sheets = fields.sheets.mapValue.fields;
    const xlsxField = sheets.xlsx.mapValue.fields;
    assert.equal(xlsxField.filename.stringValue, `facebook-auction-sheet-${REPORT_DATE}.xlsx`);
    assert.equal(xlsxField.size.integerValue, String(xlsx.length));
    assert.equal(Buffer.from(xlsxField.data.bytesValue, 'base64').toString(), 'fake-xlsx-bytes');
    assert.equal(sheets.csv.mapValue.fields.contentType.stringValue, 'text/csv; charset=utf-8');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('preview document is Firestore-shaped and needs no network', async () => {
  const { dir } = await makeNightlyFolder();
  try {
    const document = buildFacebookAuctionPreviewDocument({
      reportDate: REPORT_DATE,
      outDir: dir,
    });
    assert.equal(
      document.name,
      `projects/discount-boise-auction/databases/(default)/documents/facebookAuctions/${REPORT_DATE}`,
    );
    assert.equal(document.fields.date.stringValue, REPORT_DATE);
    assert.equal(document.fields.updatedBy.stringValue, 'preview');
    assert.equal(document.fields.summary.mapValue.fields.totalBidsLabel.stringValue, '$25.50');
    assert.deepEqual(JSON.parse(JSON.stringify(document)), document);
    assert.match(document.createTime, /^\d{4}-\d{2}-\d{2}T/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('publish authenticates with the saved refresh token and commits the dated document', async () => {
  const { dir } = await makeNightlyFolder();
  const credentials = memoryCredentialStore({
    version: 1,
    projectId: 'discount-boise-auction',
    uid: 'uid-scrubber',
    refreshToken: 'refresh-1',
  });
  const requests = [];
  const fakeFetch = async (url, options = {}) => {
    requests.push({ url: String(url), options });
    if (String(url).includes('securetoken.googleapis.com/v1/token')) {
      return jsonResponse(200, {
        id_token: 'id-token-1',
        refresh_token: 'refresh-2',
        expires_in: '3600',
        user_id: 'uid-scrubber',
      });
    }
    if (String(url).includes('documents:commit')) {
      return jsonResponse(200, { writeResults: [{ updateTime: '2026-12-30T00:00:00Z' }] });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };
  try {
    const result = await publishFacebookAuctionNight({
      reportDate: REPORT_DATE,
      outDir: dir,
      env: { DISCOUNT_BOISE_FIREBASE_PROJECT_ID: 'discount-boise-auction' },
      fetchImpl: fakeFetch,
      credentialsStore: credentials,
    });
    assert.equal(result.status, 'uploaded');
    assert.equal(result.totalBidsLabel, '$25.50');
    assert.equal(result.totalLots, 4);
    assert.equal(credentials.state.credentials.refreshToken, 'refresh-2');

    assert.equal(requests.length, 2);
    assert.match(requests[0].url, /securetoken\.googleapis\.com\/v1\/token/);
    assert.match(String(requests[0].options.body), /grant_type=refresh_token/);
    assert.equal(requests[1].options.headers.Authorization, 'Bearer id-token-1');
    const write = JSON.parse(requests[1].options.body).writes[0];
    assert.equal(
      write.update.name,
      `projects/discount-boise-auction/databases/(default)/documents/facebookAuctions/${REPORT_DATE}`,
    );
    assert.deepEqual(write.updateTransforms, [
      { fieldPath: 'uploadedAt', setToServerValue: 'REQUEST_TIME' },
      { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
    ]);
    assert.ok(write.updateMask.fieldPaths.includes('uploadedAt'));
    assert.ok(write.updateMask.fieldPaths.includes('updatedAt'));
    assert.ok(write.updateMask.fieldPaths.includes('summary'));
    const fields = write.update.fields;
    assert.equal(fields.date.stringValue, REPORT_DATE);
    assert.equal(fields.updatedBy.stringValue, 'uid-scrubber');
    assert.equal(fields.summary.mapValue.fields.totalBidsLabel.stringValue, '$25.50');
    assert.equal(
      Buffer.from(fields.sheets.mapValue.fields.xlsx.mapValue.fields.data.bytesValue, 'base64').toString(),
      'fake-xlsx-bytes',
    );
    assert.equal(JSON.stringify(write).includes('password'), false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('Scrubber problem alerts write a shape-checked blocked document', async () => {
  assert.throws(
    () =>
      scraperAlertDocumentFields(
        { reportDate: 'bad-date', kind: 'login-problem', message: 'x' },
        { uid: 'uid-1' }
      ),
    /alert date/
  );
  assert.throws(
    () =>
      scraperAlertDocumentFields(
        { reportDate: REPORT_DATE, kind: 'unknown-kind', message: 'x' },
        { uid: 'uid-1' }
      ),
    /Unknown Scrubber alert kind/
  );
  const fields = scraperAlertDocumentFields(
    {
      reportDate: REPORT_DATE,
      kind: 'login-problem',
      message: '  Facebook   is showing a checkpoint or security prompt.  ',
      stage: 'reading',
      postUrl: 'https://example.invalid/post',
      detail: 'login problem kind: checkpoint',
    },
    { uid: 'uid-alert' }
  );
  assert.equal(fields.schemaVersion.integerValue, '1');
  assert.equal(fields.date.stringValue, REPORT_DATE);
  assert.equal(fields.kind.stringValue, 'login-problem');
  assert.equal(
    fields.message.stringValue,
    'Facebook is showing a checkpoint or security prompt.'
  );
  assert.equal(fields.status.stringValue, 'blocked');
  assert.equal(fields.updatedBy.stringValue, 'uid-alert');
  assert.equal(fields.updatedAt, undefined);

  const credentials = memoryCredentialStore({
    version: 1,
    projectId: 'discount-boise-auction',
    uid: 'uid-alert',
    refreshToken: 'refresh-1',
  });
  const commits = [];
  const fakeFetch = async (url, options = {}) => {
    if (String(url).includes('securetoken.googleapis.com/v1/token')) {
      return jsonResponse(200, {
        id_token: 'id-token-alert',
        refresh_token: 'refresh-alert-2',
        user_id: 'uid-alert',
      });
    }
    if (String(url).includes('documents:commit')) {
      commits.push({ url: String(url), options });
      return jsonResponse(200, { writeResults: [{ updateTime: '2026-12-30T00:00:00Z' }] });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };
  const result = await publishScraperAlert({
    reportDate: REPORT_DATE,
    kind: 'login-problem',
    message: 'Facebook is showing a login screen.',
    stage: 'auto-discovery',
    env: { DISCOUNT_BOISE_FIREBASE_PROJECT_ID: 'discount-boise-auction' },
    fetchImpl: fakeFetch,
    credentialsStore: credentials,
  });
  assert.equal(result.status, 'uploaded');
  assert.equal(result.kind, 'login-problem');
  assert.equal(commits.length, 1);
  const write = JSON.parse(commits[0].options.body).writes[0];
  assert.equal(
    write.update.name,
    `projects/discount-boise-auction/databases/(default)/documents/scraperAlerts/${REPORT_DATE}`
  );
  assert.deepEqual(write.updateTransforms, [
    { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
  ]);
  assert.equal(write.update.fields.kind.stringValue, 'login-problem');
  assert.equal(write.update.fields.status.stringValue, 'blocked');
  assert.equal(credentials.state.credentials.refreshToken, 'refresh-alert-2');

  const skipped = await publishScraperAlert({
    reportDate: REPORT_DATE,
    kind: 'timeout',
    message: 'Timed out',
    credentialsStore: memoryCredentialStore(null),
    fetchImpl: async () => {
      throw new Error('network should not be called');
    },
  });
  assert.equal(skipped.status, 'skipped');
});

test('publish skips cleanly when no connection is stored', async () => {
  const { dir } = await makeNightlyFolder();
  try {
    const result = await publishFacebookAuctionNight({
      reportDate: REPORT_DATE,
      outDir: dir,
      credentialsStore: memoryCredentialStore(null),
      fetchImpl: async () => {
        throw new Error('network should not be called');
      },
    });
    assert.deepEqual(result, { status: 'skipped', reason: 'not-connected', date: REPORT_DATE });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('connect registers a pending device, stores only the refresh token, and waits for admin approval', async () => {
  const credentials = memoryCredentialStore(null);
  const requests = [];
  let deviceReads = 0;
  const fakeFetch = async (url, options = {}) => {
    const textUrl = String(url);
    requests.push({ url: textUrl, options });
    if (textUrl.includes('accounts:signUp')) {
      const body = JSON.parse(options.body);
      assert.match(body.email, /^device-[0-9a-f]+@device\.dayzix\.invalid$/);
      assert.ok(body.password.length >= 32);
      return jsonResponse(200, {
        idToken: 'signup-id-token',
        refreshToken: 'signup-refresh-token',
        localId: 'uid-new',
        email: body.email,
      });
    }
    if (textUrl.includes('documents:commit')) {
      return jsonResponse(200, { writeResults: [{ updateTime: '2026-12-30T00:00:00Z' }] });
    }
    if (textUrl.includes('securetoken.googleapis.com/v1/token')) {
      return jsonResponse(200, {
        id_token: 'id-token-1',
        refresh_token: 'signup-refresh-token',
        user_id: 'uid-new',
      });
    }
    if (textUrl.includes('/documents/devices/uid-new')) {
      deviceReads += 1;
      return jsonResponse(200, {
        fields: {
          status: { stringValue: deviceReads === 1 ? 'pending' : 'active' },
          registrationCode: { stringValue: '123456' },
        },
      });
    }
    throw new Error(`Unexpected fetch: ${textUrl}`);
  };
  const logs = [];
  try {
    const result = await connectFacebookCloud({
      env: { DISCOUNT_BOISE_FIREBASE_PROJECT_ID: 'discount-boise-auction' },
      fetchImpl: fakeFetch,
      credentialsStore: credentials,
      wait: true,
      pollMs: 1,
      timeoutMs: 50,
      sleep: async () => {},
      logger: (message) => logs.push(message),
    });
    assert.equal(result.connected, true);
    assert.equal(result.status, 'active');
    assert.equal(result.uid, 'uid-new');

    const stored = credentials.state.credentials;
    assert.equal(stored.projectId, 'discount-boise-auction');
    assert.equal(stored.uid, 'uid-new');
    assert.equal(stored.refreshToken, 'signup-refresh-token');
    assert.match(stored.registrationCode, /^\d{6}$/);
    assert.equal(result.registrationCode, '123456');
    assert.ok(stored.deviceId);
    assert.equal('password' in stored, false);

    const signUp = requests.find((entry) => entry.url.includes('accounts:signUp'));
    assert.ok(signUp);
    const deviceCommit = requests.find(
      (entry) => entry.url.includes('documents:commit') && entry.options.method === 'POST',
    );
    const write = JSON.parse(deviceCommit.options.body).writes[0];
    assert.equal(
      write.update.name,
      'projects/discount-boise-auction/databases/(default)/documents/devices/uid-new',
    );
    assert.equal(write.update.fields.displayName.stringValue, 'Discount Boise Scrubber');
    assert.equal(write.update.fields.status.stringValue, 'pending');
    assert.equal(write.update.fields.platform.stringValue, 'macos');
    assert.match(write.update.fields.registrationCode.stringValue, /^\d{6}$/);
    assert.deepEqual(write.currentDocument, { exists: false });
    assert.deepEqual(
      write.updateTransforms.map((entry) => entry.fieldPath),
      ['firstSeenAt', 'lastSeenAt', 'lastSessionStartedAt', 'createdAt', 'updatedAt'],
    );
    assert.ok(write.updateMask.fieldPaths.includes('registrationCode'));
    assert.ok(deviceReads >= 2);
    assert.ok(logs.some((line) => line.includes('Waiting for admin approval')));
  } finally {
    await credentials.clear();
  }
});

test('status and pending upload retry read the stored connection and marker', async () => {
  const { dir } = await makeNightlyFolder();
  const stateDir = await mkdtemp(path.join(os.tmpdir(), 'facebook-pending-'));
  const credentials = memoryCredentialStore({
    version: 1,
    projectId: 'discount-boise-auction',
    uid: 'uid-scrubber',
    refreshToken: 'refresh-1',
    registrationCode: '123456',
  });
  const fakeFetch = async (url) => {
    const textUrl = String(url);
    if (textUrl.includes('securetoken.googleapis.com/v1/token')) {
      return jsonResponse(200, {
        id_token: 'id-token-1',
        refresh_token: 'refresh-1',
        user_id: 'uid-scrubber',
      });
    }
    if (textUrl.includes('/documents/devices/uid-scrubber')) {
      return jsonResponse(200, {
        fields: {
          status: { stringValue: 'active' },
          registrationCode: { stringValue: '123456' },
        },
      });
    }
    if (textUrl.includes('documents:commit')) {
      return jsonResponse(200, { writeResults: [{ updateTime: '2026-12-30T00:00:00Z' }] });
    }
    throw new Error(`Unexpected fetch: ${textUrl}`);
  };
  try {
    const status = await getFacebookCloudStatus({
      env: { DISCOUNT_BOISE_FIREBASE_PROJECT_ID: 'discount-boise-auction' },
      fetchImpl: fakeFetch,
      credentialsStore: credentials,
    });
    assert.equal(status.connected, true);
    assert.equal(status.status, 'active');
    assert.equal(status.registrationCode, '123456');

    await writePendingPublishMarker({
      stateDir,
      reportDate: REPORT_DATE,
      outDir: dir,
      error: 'offline earlier',
    });
    const results = await retryPendingFacebookUploads({
      stateDir,
      env: { DISCOUNT_BOISE_FIREBASE_PROJECT_ID: 'discount-boise-auction' },
      fetchImpl: fakeFetch,
      credentialsStore: credentials,
      attempts: 1,
      sleep: async () => {},
    });
    assert.equal(results.length, 1);
    assert.equal(results[0].status, 'uploaded');
    assert.equal(results[0].totalBidsLabel, '$25.50');
    const markerAfter = await readPendingMarker(stateDir, REPORT_DATE);
    assert.equal(markerAfter, null);
    await clearPendingPublishMarker({ stateDir, reportDate: REPORT_DATE });
  } finally {
    await rm(dir, { recursive: true, force: true });
    await rm(stateDir, { recursive: true, force: true });
  }
});

async function readPendingMarker(stateDir, reportDate) {
  try {
    return await readFile(
      path.join(stateDir, 'cloud-publish-pending', `${reportDate}.json`),
      'utf8',
    );
  } catch {
    return null;
  }
}

test('report folder discovery uses the App Support / Documents order', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'facebook-reports-'));
  try {
    const reports = path.join(root, 'Reports', REPORT_DATE);
    await mkdir(reports, { recursive: true });
    await writeFile(
      path.join(reports, `facebook-nightly-${REPORT_DATE}-run-report.json`),
      '{"ok":true}\n',
    );
    await writeFile(path.join(reports, `facebook-auction-sheet-${REPORT_DATE}.csv`), 'sheet\n');
    await writeFile(path.join(reports, `facebook-auction-sheet-${REPORT_DATE}.xlsx`), 'xlsx\n');
    const options = { env: { DISCOUNT_BOISE_DATA_DIR: root }, homeDir: root };
    assert.equal(resolveReportOutDir(REPORT_DATE, options), reports);
    assert.equal(findLatestReportDate(options), REPORT_DATE);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
