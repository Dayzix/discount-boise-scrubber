import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  STATUS_COULD_NOT_READ,
  STATUS_NEEDS_REVIEW,
  STATUS_NO_COMMENTS,
  STATUS_OK,
} from '../auction.js';
import { buildAuctionSheetSummary } from '../auction-sheet.js';
import { PROJECT_ROOT } from './paths.js';

export const CLOUD_KEYCHAIN_SERVICE = 'DiscountBoiseScrubberFirebase';
export const CLOUD_APP_NAME = 'Discount Boise Scrubber';
export const CLOUD_SCHEMA_VERSION = 1;
export const PRODUCTION_PROJECT_ID = 'discount-boise-auction';
export const PRODUCTION_API_KEY = 'AIzaSyAWf5aJGONniCeQTK7RiAJvS5BlFe-dJww';
export const DEV_PROJECT_ID = 'discount-boise-dev-2026';
export const DEV_API_KEY = 'AIzaSyDgZ1Mzsl5kWpzgIvYBIt9zL3hHjF7tQw8';

const FIRESTORE_ROOT = 'https://firestore.googleapis.com/v1';
const IDENTITY_ROOT = 'https://identitytoolkit.googleapis.com/v1';
const SECURE_TOKEN_ROOT = 'https://securetoken.googleapis.com/v1';
const REQUEST_TIMEOUT_MS = 20_000;
const CLOUD_APP_VERSION = '1.1.0';

const XLSX_CONTENT_TYPE =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const CSV_CONTENT_TYPE = 'text/csv; charset=utf-8';

function sleepDefault(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function resolveCloudTarget(env = process.env) {
  const projectId = String(
    env.DISCOUNT_BOISE_FIREBASE_PROJECT_ID || PRODUCTION_PROJECT_ID,
  ).trim();
  const configuredKey = String(env.DISCOUNT_BOISE_FIREBASE_API_KEY || '').trim();
  const apiKey =
    configuredKey ||
    (projectId === PRODUCTION_PROJECT_ID
      ? PRODUCTION_API_KEY
      : projectId === DEV_PROJECT_ID
        ? DEV_API_KEY
        : '');
  if (!apiKey) {
    throw new Error(
      `Unknown Firebase project "${projectId}". Set DISCOUNT_BOISE_FIREBASE_API_KEY or use ${PRODUCTION_PROJECT_ID} / ${DEV_PROJECT_ID}.`,
    );
  }
  return { projectId, apiKey };
}

function keychainAccount() {
  return process.env.USER || os.userInfo().username;
}

export function readCloudCredentialsFromKeychain() {
  try {
    const value = execFileSync(
      'security',
      [
        'find-generic-password',
        '-a',
        keychainAccount(),
        '-s',
        CLOUD_KEYCHAIN_SERVICE,
        '-w',
      ],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5_000 },
    ).trim();
    if (!value) {
      return null;
    }
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function writeCloudCredentialsToKeychain(credentials) {
  const payload = JSON.stringify(credentials);
  execFileSync(
    'security',
    [
      'add-generic-password',
      '-U',
      '-a',
      keychainAccount(),
      '-s',
      CLOUD_KEYCHAIN_SERVICE,
      '-w',
      payload,
    ],
    { stdio: ['ignore', 'ignore', 'ignore'], timeout: 5_000 },
  );
}

export function clearCloudCredentialsFromKeychain() {
  try {
    execFileSync(
      'security',
      ['delete-generic-password', '-a', keychainAccount(), '-s', CLOUD_KEYCHAIN_SERVICE],
      { stdio: ['ignore', 'ignore', 'ignore'], timeout: 5_000 },
    );
  } catch {
    // Nothing stored is already clear.
  }
}

export const keychainCredentialStore = {
  read: readCloudCredentialsFromKeychain,
  write: writeCloudCredentialsToKeychain,
  clear: clearCloudCredentialsFromKeychain,
};

// ---- Firestore REST value builders --------------------------------------

function fsString(value) {
  return { stringValue: String(value ?? '') };
}

function fsInt(value) {
  return { integerValue: String(Math.trunc(Number(value) || 0)) };
}

function fsDouble(value) {
  const number = Number(value);
  return { doubleValue: Number.isFinite(number) ? number : 0 };
}

function fsBool(value) {
  return { booleanValue: Boolean(value) };
}

function fsBytes(data) {
  const buffer = Buffer.isBuffer(data) ? data : Buffer.from(data);
  return { bytesValue: buffer.toString('base64') };
}

function fsArray(values) {
  return { arrayValue: { values } };
}

function fsMap(fields) {
  return { mapValue: { fields } };
}

async function readResponseJson(response) {
  if (typeof response.text === 'function') {
    const text = await response.text();
    if (!text) {
      return null;
    }
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }
  if (typeof response.json === 'function') {
    return response.json();
  }
  return null;
}

function errorMessageFromBody(body) {
  if (!body) {
    return '';
  }
  if (typeof body === 'string') {
    return body;
  }
  return (
    body?.error?.message ||
    body?.error_description ||
    body?.error?.status ||
    (typeof body?.error === 'string' ? body.error : '') ||
    body?.message ||
    ''
  );
}

async function requestJson(fetchImpl, url, options, label) {
  let response;
  try {
    response = await fetchImpl(url, {
      ...options,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    const error2 = new Error(`${label} failed: ${error?.message || 'network error'}`);
    error2.cause = error;
    throw error2;
  }
  const body = await readResponseJson(response);
  if (!response.ok) {
    const details = errorMessageFromBody(body);
    const error = new Error(`${label} failed: ${details || `HTTP ${response.status}`}`);
    error.status = response.status;
    throw error;
  }
  return body;
}

function firestoreDocumentsRoot(projectId) {
  return `projects/${projectId}/databases/(default)/documents`;
}

function documentName(projectId, documentPath) {
  return `${firestoreDocumentsRoot(projectId)}/${documentPath}`;
}

// ---- Firebase Auth (device account) -------------------------------------

export async function signUpScrubberDevice({ target, fetchImpl = fetch }) {
  const email = `device-${randomBytes(12).toString('hex')}@device.dayzix.invalid`;
  const password = randomBytes(24).toString('hex');
  const url = `${IDENTITY_ROOT}/accounts:signUp?key=${encodeURIComponent(target.apiKey)}`;
  const body = await requestJson(
    fetchImpl,
    url,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, returnSecureToken: true }),
    },
    'Firebase sign-up',
  );
  if (!body?.idToken || !body?.refreshToken || !body?.localId) {
    throw new Error('Firebase sign-up returned an incomplete session.');
  }
  // The password is intentionally not returned or stored: only the refresh
  // token is kept in the macOS Keychain, like the dedicated device session.
  return {
    uid: body.localId,
    email,
    idToken: body.idToken,
    refreshToken: body.refreshToken,
  };
}

export async function refreshScrubberSession({ credentials, target, fetchImpl = fetch }) {
  if (!credentials?.refreshToken) {
    throw new Error('No saved Scrubber connection token. Run "npm run fb:connect" first.');
  }
  const url = `${SECURE_TOKEN_ROOT}/token?key=${encodeURIComponent(target.apiKey)}`;
  const body = await requestJson(
    fetchImpl,
    url,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: credentials.refreshToken,
      }).toString(),
    },
    'Firebase session refresh',
  );
  const idToken = body?.id_token || body?.idToken;
  if (!idToken) {
    throw new Error('Firebase session refresh returned no ID token.');
  }
  const refreshToken = body?.refresh_token || body?.refreshToken || credentials.refreshToken;
  const uid = body?.user_id || body?.userId || credentials.uid;
  const updated = {
    ...credentials,
    uid,
    refreshToken,
  };
  return {
    idToken,
    credentials: updated,
    refreshed: refreshToken !== credentials.refreshToken,
  };
}

// ---- Firestore document reads/writes ------------------------------------

export async function commitDocument({
  target,
  idToken,
  path: documentPath,
  fields,
  serverTimestampFields = [],
  existence = 'any',
  fetchImpl = fetch,
}) {
  const write = {
    update: {
      name: documentName(target.projectId, documentPath),
      fields,
    },
    updateMask: {
      fieldPaths: [...Object.keys(fields), ...serverTimestampFields],
    },
  };
  if (serverTimestampFields.length > 0) {
    write.updateTransforms = serverTimestampFields.map((fieldPath) => ({
      fieldPath,
      setToServerValue: 'REQUEST_TIME',
    }));
  }
  if (existence === 'mustNotExist') {
    write.currentDocument = { exists: false };
  } else if (existence === 'mustExist') {
    write.currentDocument = { exists: true };
  }
  const url = `${FIRESTORE_ROOT}/projects/${target.projectId}/databases/(default)/documents:commit`;
  const body = await requestJson(
    fetchImpl,
    url,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ writes: [write] }),
    },
    'Firestore commit',
  );
  if (!body || !Array.isArray(body.writeResults)) {
    throw new Error('Firestore commit returned an unexpected response.');
  }
  return body;
}

export async function readDeviceDocument({ target, idToken, uid, fetchImpl = fetch }) {
  const url = `${FIRESTORE_ROOT}/${firestoreDocumentsRoot(target.projectId)}/devices/${encodeURIComponent(uid)}`;
  const response = await fetchImpl(url, {
    method: 'GET',
    headers: { Authorization: `Bearer ${idToken}` },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (response.status === 404) {
    return null;
  }
  const body = await readResponseJson(response);
  if (!response.ok) {
    const details = errorMessageFromBody(body);
    const error = new Error(`Firestore device read failed: ${details || `HTTP ${response.status}`}`);
    error.status = response.status;
    throw error;
  }
  const fields = body?.fields || {};
  return {
    status: fields?.status?.stringValue || 'unknown',
    registrationCode: fields?.registrationCode?.stringValue || '',
    clientType: fields?.clientType?.stringValue || null,
  };
}

export function deviceRegistrationFields({
  uid,
  deviceId,
  registrationCode,
  platform = 'macos',
  architecture = process.arch === 'arm64' ? 'arm64' : 'x64',
  appVersion = CLOUD_APP_VERSION,
  displayName = CLOUD_APP_NAME,
}) {
  return {
    uid: fsString(uid),
    deviceId: fsString(deviceId),
    displayName: fsString(displayName),
    status: fsString('pending'),
    platform: fsString(platform),
    architecture: fsString(architecture),
    appVersion: fsString(appVersion),
    registrationCode: fsString(registrationCode),
    wipeRequested: fsBool(false),
  };
}

async function createDeviceRegistration({
  target,
  idToken,
  uid,
  deviceId,
  registrationCode,
  fetchImpl,
}) {
  await commitDocument({
    target,
    idToken,
    path: `devices/${uid}`,
    fields: deviceRegistrationFields({ uid, deviceId, registrationCode }),
    serverTimestampFields: [
      'firstSeenAt',
      'lastSeenAt',
      'lastSessionStartedAt',
      'createdAt',
      'updatedAt',
    ],
    existence: 'mustNotExist',
    fetchImpl,
  });
}

// ---- Connect / status ----------------------------------------------------

export async function connectFacebookCloud({
  env = process.env,
  fetchImpl = fetch,
  credentialsStore = keychainCredentialStore,
  wait = true,
  reset = false,
  pollMs = 3_000,
  timeoutMs = 10 * 60 * 1000,
  sleep = sleepDefault,
  logger = () => {},
} = {}) {
  const target = resolveCloudTarget(env);
  if (reset) {
    await credentialsStore.clear();
  }
  let credentials = await credentialsStore.read();
  if (credentials && credentials.projectId !== target.projectId) {
    throw new Error(
      `This Mac is connected to Firebase project ${credentials.projectId}, not ${target.projectId}. Run "npm run fb:connect -- --reset" to connect it to ${target.projectId}.`,
    );
  }

  if (!credentials) {
    logger(`Registering ${CLOUD_APP_NAME} with ${target.projectId}...`);
    const signUp = await signUpScrubberDevice({ target, fetchImpl });
    const deviceId = randomUUID();
    const registrationCode = String(Math.floor(Math.random() * 1_000_000)).padStart(6, '0');
    await createDeviceRegistration({
      target,
      idToken: signUp.idToken,
      uid: signUp.uid,
      deviceId,
      registrationCode,
      fetchImpl,
    });
    credentials = {
      version: 1,
      projectId: target.projectId,
      uid: signUp.uid,
      email: signUp.email,
      refreshToken: signUp.refreshToken,
      deviceId,
      registrationCode,
      connectedAt: new Date().toISOString(),
    };
    await credentialsStore.write(credentials);
    logger(`Registered as ${CLOUD_APP_NAME}. Approval code: ${registrationCode}`);
    if (!wait) {
      return {
        connected: false,
        status: 'pending',
        projectId: target.projectId,
        uid: credentials.uid,
        registrationCode,
      };
    }
  }

  let session = await refreshScrubberSession({ credentials, target, fetchImpl });
  if (session.refreshed) {
    credentials = session.credentials;
    await credentialsStore.write(credentials);
  }

  const started = Date.now();
  let lastAnnouncedCode = '';
  for (;;) {
    let device;
    try {
      device = await readDeviceDocument({
        target,
        idToken: session.idToken,
        uid: credentials.uid,
        fetchImpl,
      });
    } catch (error) {
      if (!wait) {
        throw error;
      }
      device = null;
    }
    if (device) {
      const code = device.registrationCode || credentials.registrationCode || '';
      if (device.status === 'active') {
        return {
          connected: true,
          status: 'active',
          projectId: target.projectId,
          uid: credentials.uid,
          registrationCode: code,
        };
      }
      if (device.status === 'revoked') {
        return {
          connected: false,
          status: 'revoked',
          projectId: target.projectId,
          uid: credentials.uid,
          registrationCode: code,
        };
      }
      if (!wait) {
        return {
          connected: false,
          status: device.status,
          projectId: target.projectId,
          uid: credentials.uid,
          registrationCode: code,
        };
      }
      if (code && code !== lastAnnouncedCode) {
        lastAnnouncedCode = code;
        logger(
          `Waiting for admin approval (code ${code}). Open the iPhone Admin tab -> Devices or the Mac Admin app -> Devices and approve "${CLOUD_APP_NAME}" as a Mac.`,
        );
      }
    } else if (!wait) {
      throw new Error('The warehouse device document could not be read.');
    }
    if (Date.now() - started >= timeoutMs) {
      throw new Error(
        `Still waiting for admin approval (code ${lastAnnouncedCode || credentials.registrationCode || 'unknown'}). Approve the device, then run "npm run fb:connect" again.`,
      );
    }
    await sleep(pollMs);
  }
}

export async function getFacebookCloudStatus({
  env = process.env,
  fetchImpl = fetch,
  credentialsStore = keychainCredentialStore,
} = {}) {
  const target = resolveCloudTarget(env);
  const credentials = await credentialsStore.read();
  if (!credentials) {
    return {
      connected: false,
      status: 'not-connected',
      projectId: target.projectId,
    };
  }
  if (credentials.projectId !== target.projectId) {
    return {
      connected: false,
      status: 'different-project',
      projectId: target.projectId,
      connectedProjectId: credentials.projectId,
    };
  }
  const session = await refreshScrubberSession({ credentials, target, fetchImpl });
  if (session.refreshed) {
    await credentialsStore.write(session.credentials);
  }
  const device = await readDeviceDocument({
    target,
    idToken: session.idToken,
    uid: credentials.uid,
    fetchImpl,
  });
  const status = device?.status || 'missing';
  return {
    connected: status === 'active',
    status,
    projectId: target.projectId,
    uid: credentials.uid,
    registrationCode: device?.registrationCode || credentials.registrationCode || '',
    clientType: device?.clientType || null,
  };
}

// ---- CSV + payload building ---------------------------------------------

export function parseCsv(text) {
  const source = String(text ?? '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (inQuotes) {
      if (character === '"') {
        if (source[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += character;
      }
      continue;
    }
    if (character === '"') {
      inQuotes = true;
    } else if (character === ',') {
      row.push(field);
      field = '';
    } else if (character === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (character === '\r') {
      if (source[index + 1] !== '\n') {
        row.push(field);
        rows.push(row);
        row = [];
        field = '';
      }
    } else {
      field += character;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

export function parseSheetCsv(text) {
  const rows = parseCsv(text);
  if (rows.length < 2) {
    throw new Error('The auction sheet CSV is missing its header rows.');
  }
  const header = rows[1].map((cell) => String(cell ?? '').trim());
  if (
    header[0] !== 'Auction #' ||
    header[1] !== 'Bid' ||
    header[2] !== 'Winner' ||
    header[3] !== 'Description'
  ) {
    throw new Error('The auction sheet CSV does not have the expected Auction # / Bid / Winner / Description columns.');
  }
  const sheetRows = [];
  for (let index = 2; index < rows.length; index += 1) {
    const cells = rows[index];
    if (!cells || cells.every((cell) => String(cell ?? '').trim() === '')) {
      break;
    }
    sheetRows.push({
      auctionNumber: String(cells[0] ?? '').trim(),
      bid: String(cells[1] ?? '').trim(),
      winner: String(cells[2] ?? '').trim(),
      description: String(cells[3] ?? '').trim(),
    });
  }
  return {
    dayLabel: String(rows[0][0] ?? '').trim(),
    dateLabel: String(rows[0][1] ?? '').trim(),
    rows: sheetRows,
  };
}

export function parseCloseCsv(text) {
  const rows = parseCsv(text);
  if (rows.length === 0) {
    return new Map();
  }
  const header = rows[0].map((cell) => String(cell ?? '').trim());
  const lotIndex = header.indexOf('lot_number');
  const statusIndex = header.indexOf('status');
  const map = new Map();
  if (lotIndex < 0 || statusIndex < 0) {
    return map;
  }
  for (let index = 1; index < rows.length; index += 1) {
    const cells = rows[index];
    if (!cells) {
      continue;
    }
    const lotKey = String(cells[lotIndex] ?? '').trim().toUpperCase();
    if (!lotKey) {
      continue;
    }
    map.set(lotKey, {
      status: String(cells[statusIndex] ?? '').trim(),
    });
  }
  return map;
}

export function parseBidValue(bid) {
  const text = String(bid ?? '')
    .replace(/,/g, '')
    .replace(/\$/g, '')
    .trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(text)) {
    return null;
  }
  const numeric = Number(text);
  return Number.isFinite(numeric) && numeric >= 0 ? numeric : null;
}

function inferStatus(row) {
  if (row.winner === STATUS_NEEDS_REVIEW) {
    return STATUS_NEEDS_REVIEW;
  }
  if (row.winner === STATUS_COULD_NOT_READ) {
    return STATUS_COULD_NOT_READ;
  }
  if (row.bid) {
    return STATUS_OK;
  }
  if (row.winner) {
    return STATUS_OK;
  }
  return STATUS_NO_COMMENTS;
}

export function buildFacebookAuctionPayload({ reportDate, outDir }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(reportDate ?? ''))) {
    throw new Error('A publish date like YYYY-MM-DD is required.');
  }
  if (!outDir) {
    throw new Error('A nightly output folder is required.');
  }
  const reportPath = path.join(outDir, `facebook-nightly-${reportDate}-run-report.json`);
  const sheetCsvPath = path.join(outDir, `facebook-auction-sheet-${reportDate}.csv`);
  const sheetXlsxPath = path.join(outDir, `facebook-auction-sheet-${reportDate}.xlsx`);
  const closeCsvPath = path.join(outDir, `facebook-auction-close-${reportDate}.csv`);

  const missing = [reportPath, sheetCsvPath, sheetXlsxPath, closeCsvPath].filter(
    (file) => !existsSync(file),
  );
  if (missing.length > 0) {
    throw new Error(
      `Cannot publish ${reportDate}: missing ${missing.map((file) => path.basename(file)).join(', ')} in ${outDir}.`,
    );
  }

  const report = JSON.parse(readFileSync(reportPath, 'utf8'));
  if (report?.loginProblem) {
    throw new Error(
      `Run ${reportDate} stopped on a Facebook login problem; there is no completed sheet to publish.`,
    );
  }
  const sheetCsvText = readFileSync(sheetCsvPath, 'utf8');
  const closeCsvText = readFileSync(closeCsvPath, 'utf8');
  const xlsxData = readFileSync(sheetXlsxPath);

  const sheet = parseSheetCsv(sheetCsvText);
  if (sheet.rows.length === 0) {
    throw new Error(`The auction sheet for ${reportDate} has no rows.`);
  }
  const closeStatuses = parseCloseCsv(closeCsvText);
  const rows = sheet.rows.map((row) => {
    const status =
      closeStatuses.get(row.auctionNumber.toUpperCase())?.status || inferStatus(row);
    return {
      auctionNumber: row.auctionNumber,
      bid: row.bid,
      bidValue: parseBidValue(row.bid),
      winner: row.winner,
      description: row.description,
      status,
      reviewReason: '',
    };
  });
  const sheetSummary = buildAuctionSheetSummary(rows);
  const couldNotRead = rows.filter((row) => row.status === STATUS_COULD_NOT_READ).length;
  const summary = {
    totalLots: rows.length,
    sold: sheetSummary.sold,
    noBids: sheetSummary.noBids,
    needsReview: sheetSummary.needsReview,
    couldNotRead,
    totalBidValue: sheetSummary.totalBidValue,
    totalBidsLabel: sheetSummary.totalBidsLabel,
  };

  return {
    reportDate,
    report,
    rows,
    summary,
    sheets: {
      xlsx: {
        filename: path.basename(sheetXlsxPath),
        contentType: XLSX_CONTENT_TYPE,
        size: xlsxData.length,
        data: xlsxData,
      },
      csv: {
        filename: path.basename(sheetCsvPath),
        contentType: CSV_CONTENT_TYPE,
        size: Buffer.byteLength(sheetCsvText, 'utf8'),
        data: Buffer.from(sheetCsvText, 'utf8'),
      },
    },
  };
}

function sheetFileFields(sheet) {
  return fsMap({
    filename: fsString(sheet.filename),
    contentType: fsString(sheet.contentType),
    size: fsInt(sheet.size),
    data: fsBytes(sheet.data),
  });
}

export function facebookAuctionDocumentFields(payload, { uid }) {
  const { report, summary, rows, sheets } = payload;
  return {
    schemaVersion: fsInt(CLOUD_SCHEMA_VERSION),
    date: fsString(payload.reportDate),
    status: fsString(report?.ok === false ? 'issues' : 'clean'),
    source: fsString('discount-boise-scrubber'),
    mode: fsString(String(report?.mode || 'unknown').slice(0, 32)),
    cutoffBoise: fsString(String(report?.cutoffBoise || '').slice(0, 64)),
    reportDate: fsString(payload.reportDate),
    generatedAt: fsString(String(report?.generatedAt || '').slice(0, 40)),
    summary: fsMap({
      totalLots: fsInt(summary.totalLots),
      sold: fsInt(summary.sold),
      noBids: fsInt(summary.noBids),
      needsReview: fsInt(summary.needsReview),
      couldNotRead: fsInt(summary.couldNotRead),
      totalBidValue: fsDouble(summary.totalBidValue),
      totalBidsLabel: fsString(summary.totalBidsLabel),
    }),
    rows: fsArray(
      rows.map((row) =>
        fsMap({
          auctionNumber: fsString(row.auctionNumber),
          bid: fsString(row.bid),
          bidValue: row.bidValue === null ? { nullValue: null } : fsDouble(row.bidValue),
          winner: fsString(row.winner),
          description: fsString(row.description),
          status: fsString(row.status),
          reviewReason: fsString(row.reviewReason || ''),
        }),
      ),
    ),
    sheets: fsMap({
      xlsx: sheetFileFields(sheets.xlsx),
      csv: sheetFileFields(sheets.csv),
    }),
    updatedBy: fsString(uid),
  };
}

/// QA-only: a Firestore-shaped document for the iPhone simulator's local Bids
/// preview (`-dayzixBidsPreview YES`). It never talks to Firebase.
export function buildFacebookAuctionPreviewDocument({
  reportDate,
  outDir,
  projectId = PRODUCTION_PROJECT_ID,
}) {
  const payload = buildFacebookAuctionPayload({ reportDate, outDir });
  const now = new Date().toISOString();
  return {
    name: documentName(projectId, `facebookAuctions/${reportDate}`),
    fields: facebookAuctionDocumentFields(payload, { uid: 'preview' }),
    createTime: now,
    updateTime: now,
  };
}

// ---- Scrubber problem alerts --------------------------------------------

export const SCRAPER_ALERT_KINDS = [
  'login-problem',
  'timeout',
  'no-posts',
  'runtime-error',
  'nightly-failed',
];

function clampText(value, max) {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

export function scraperAlertDocumentFields(
  { reportDate, kind, message, stage = '', postUrl = '', detail = '' },
  { uid },
) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(reportDate ?? ''))) {
    throw new Error('An alert date like YYYY-MM-DD is required.');
  }
  if (!SCRAPER_ALERT_KINDS.includes(kind)) {
    throw new Error(`Unknown Scrubber alert kind: ${String(kind)}`);
  }
  const cleanMessage = clampText(message, 400) || 'The Scrubber needs attention.';
  return {
    schemaVersion: fsInt(1),
    date: fsString(reportDate),
    kind: fsString(kind),
    message: fsString(cleanMessage),
    stage: fsString(clampText(stage, 64)),
    postUrl: fsString(clampText(postUrl, 500)),
    detail: fsString(clampText(detail, 1000)),
    status: fsString('blocked'),
    updatedBy: fsString(uid),
  };
}

/**
 * Writes `scraperAlerts/{date}` when the nightly is blocked (login screen,
 * checkpoint/captcha, timeout, no posts, crash). The Cloud Function turns this
 * into a phone push; the device keeps retrying on its own.
 */
export async function publishScraperAlert({
  reportDate,
  kind,
  message,
  stage = '',
  postUrl = '',
  detail = '',
  env = process.env,
  fetchImpl = fetch,
  credentialsStore = keychainCredentialStore,
  logger = () => {},
}) {
  const target = resolveCloudTarget(env);
  const credentials = await credentialsStore.read();
  if (!credentials) {
    return { status: 'skipped', reason: 'not-connected', date: reportDate, kind };
  }
  if (credentials.projectId !== target.projectId) {
    throw new Error(
      `This Mac is connected to Firebase project ${credentials.projectId}, not ${target.projectId}.`,
    );
  }
  const fields = scraperAlertDocumentFields(
    { reportDate, kind, message, stage, postUrl, detail },
    { uid: credentials.uid },
  );
  const session = await refreshScrubberSession({ credentials, target, fetchImpl });
  if (session.refreshed) {
    await credentialsStore.write(session.credentials);
  }
  await commitDocument({
    target,
    idToken: session.idToken,
    path: `scraperAlerts/${reportDate}`,
    fields,
    serverTimestampFields: ['updatedAt'],
    fetchImpl,
  });
  logger(`Raised Scrubber alert (${kind}) for ${reportDate} for the iPhone app.`);
  return { status: 'uploaded', date: reportDate, kind };
}

// ---- Publish -------------------------------------------------------------

export async function publishFacebookAuctionNight({
  reportDate,
  outDir,
  env = process.env,
  fetchImpl = fetch,
  credentialsStore = keychainCredentialStore,
  logger = () => {},
}) {
  const target = resolveCloudTarget(env);
  const credentials = await credentialsStore.read();
  if (!credentials) {
    return { status: 'skipped', reason: 'not-connected', date: reportDate };
  }
  if (credentials.projectId !== target.projectId) {
    throw new Error(
      `This Mac is connected to Firebase project ${credentials.projectId}, not ${target.projectId}.`,
    );
  }
  const payload = buildFacebookAuctionPayload({ reportDate, outDir });
  const session = await refreshScrubberSession({ credentials, target, fetchImpl });
  if (session.refreshed) {
    await credentialsStore.write(session.credentials);
  }
  const fields = facebookAuctionDocumentFields(payload, { uid: credentials.uid });
  await commitDocument({
    target,
    idToken: session.idToken,
    path: `facebookAuctions/${reportDate}`,
    fields,
    serverTimestampFields: ['uploadedAt', 'updatedAt'],
    fetchImpl,
  });
  logger(
    `Uploaded ${reportDate} for the iPhone app: ${payload.summary.totalLots} lots, ${payload.summary.totalBidsLabel} total bids.`,
  );
  return {
    status: 'uploaded',
    date: reportDate,
    totalLots: payload.summary.totalLots,
    sold: payload.summary.sold,
    noBids: payload.summary.noBids,
    totalBidValue: payload.summary.totalBidValue,
    totalBidsLabel: payload.summary.totalBidsLabel,
  };
}

export async function publishFacebookAuctionWithRetry({
  attempts = 3,
  delayMs = 2_000,
  sleep = sleepDefault,
  logger = () => {},
  ...options
}) {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await publishFacebookAuctionNight(options);
    } catch (error) {
      lastError = error;
      if (attempt < attempts) {
        logger(
          `Publish attempt ${attempt}/${attempts} failed: ${error?.message || error}. Retrying...`,
        );
        await sleep(delayMs * attempt);
      }
    }
  }
  throw lastError;
}

// ---- Pending upload markers + folder discovery ---------------------------

function pendingDir(stateDir) {
  return path.join(stateDir, 'cloud-publish-pending');
}

function pendingPath(stateDir, reportDate) {
  return path.join(pendingDir(stateDir), `${reportDate}.json`);
}

async function writeJsonAtomic(filePath, value) {
  await mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const temporaryPath = `${filePath}.${process.pid}.tmp`;
  try {
    await writeFile(temporaryPath, `${JSON.stringify(value, null, 2)}\n`, {
      encoding: 'utf8',
      mode: 0o600,
    });
    await chmod(temporaryPath, 0o600).catch(() => {});
    await rename(temporaryPath, filePath);
  } catch (error) {
    await rm(temporaryPath, { force: true }).catch(() => {});
    throw error;
  }
}

export async function writePendingPublishMarker({ stateDir, reportDate, outDir, error }) {
  await writeJsonAtomic(pendingPath(stateDir, reportDate), {
    reportDate,
    outDir,
    error: String(error || ''),
    createdAt: new Date().toISOString(),
  });
}

export async function clearPendingPublishMarker({ stateDir, reportDate }) {
  await rm(pendingPath(stateDir, reportDate), { force: true }).catch(() => {});
}

export async function retryPendingFacebookUploads({
  stateDir,
  env = process.env,
  fetchImpl = fetch,
  credentialsStore = keychainCredentialStore,
  logger = () => {},
  attempts = 3,
  delayMs = 2_000,
  sleep = sleepDefault,
}) {
  const dir = pendingDir(stateDir);
  let files = [];
  try {
    files = readdirSync(dir).filter((name) => name.endsWith('.json'));
  } catch {
    return [];
  }
  if (files.length === 0) {
    return [];
  }
  const credentials = await credentialsStore.read();
  if (!credentials) {
    return [];
  }
  const results = [];
  for (const file of files.sort()) {
    const markerPath = path.join(dir, file);
    let marker;
    try {
      marker = JSON.parse(await readFile(markerPath, 'utf8'));
    } catch {
      continue;
    }
    if (!marker?.reportDate || !marker?.outDir) {
      continue;
    }
    try {
      const result = await publishFacebookAuctionWithRetry({
        reportDate: marker.reportDate,
        outDir: marker.outDir,
        env,
        fetchImpl,
        credentialsStore,
        attempts,
        delayMs,
        sleep,
        logger,
      });
      await clearPendingPublishMarker({ stateDir, reportDate: marker.reportDate });
      logger(`Retried pending iPhone upload for ${marker.reportDate}: ${result.totalBidsLabel} total bids.`);
      results.push(result);
    } catch (error) {
      logger(
        `Pending iPhone upload for ${marker.reportDate} still failed: ${error?.message || error}`,
      );
      results.push({ status: 'failed', date: marker.reportDate, error: error?.message || String(error) });
    }
  }
  return results;
}

export function resolveReportOutDir(reportDate, { env = process.env, homeDir = os.homedir() } = {}) {
  const candidates = [];
  const dataDir = env.DISCOUNT_BOISE_DATA_DIR ? path.resolve(env.DISCOUNT_BOISE_DATA_DIR) : null;
  if (dataDir) {
    candidates.push(path.join(dataDir, 'Reports', reportDate));
  }
  candidates.push(path.join(PROJECT_ROOT, 'Reports', reportDate));
  candidates.push(
    path.join(
      homeDir,
      'Library',
      'Application Support',
      'Discount Boise Scrubber',
      'Reports',
      reportDate,
    ),
  );
  candidates.push(path.join(homeDir, 'Documents', 'Discount Boise Scrubbed', reportDate));
  candidates.push(path.join(homeDir, 'Downloads', 'Discount Boise Scrubbed', reportDate));
  for (const candidate of candidates) {
    if (existsSync(path.join(candidate, `facebook-nightly-${reportDate}-run-report.json`))) {
      return candidate;
    }
  }
  throw new Error(
    `No nightly report found for ${reportDate}. Looked in: ${candidates.join(', ')}. Pass --out-dir <dir> if it is somewhere else.`,
  );
}

export function findLatestReportDate({ env = process.env, homeDir = os.homedir() } = {}) {
  const roots = [];
  const dataDir = env.DISCOUNT_BOISE_DATA_DIR ? path.resolve(env.DISCOUNT_BOISE_DATA_DIR) : null;
  if (dataDir) {
    roots.push(path.join(dataDir, 'Reports'));
  }
  roots.push(path.join(PROJECT_ROOT, 'Reports'));
  roots.push(
    path.join(homeDir, 'Library', 'Application Support', 'Discount Boise Scrubber', 'Reports'),
  );
  roots.push(path.join(homeDir, 'Documents', 'Discount Boise Scrubbed'));
  roots.push(path.join(homeDir, 'Downloads', 'Discount Boise Scrubbed'));
  let latest = '';
  for (const root of roots) {
    let names = [];
    try {
      names = readdirSync(root);
    } catch {
      continue;
    }
    for (const name of names) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(name) || name <= latest) {
        continue;
      }
      const folder = path.join(root, name);
      if (
        existsSync(path.join(folder, `facebook-nightly-${name}-run-report.json`)) &&
        existsSync(path.join(folder, `facebook-auction-sheet-${name}.csv`)) &&
        existsSync(path.join(folder, `facebook-auction-sheet-${name}.xlsx`))
      ) {
        latest = name;
      }
    }
  }
  return latest;
}
