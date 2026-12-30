import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const DATA_ROOT = process.env.DISCOUNT_BOISE_DATA_DIR
  ? path.resolve(process.env.DISCOUNT_BOISE_DATA_DIR)
  : PROJECT_ROOT;
export const PRIVATE_DIR = path.join(DATA_ROOT, '.private');
export const DEFAULT_IMPORTS_DIR = path.join(DATA_ROOT, 'imports');
export const DOWNLOADS_OUTPUT_DIR = path.join(os.homedir(), 'Downloads', 'Discount Boise Scrubbed');
export const DOCUMENTS_OUTPUT_DIR = path.join(os.homedir(), 'Documents', 'Discount Boise Scrubbed');
export const DEFAULT_OUTPUT_DIR = DOWNLOADS_OUTPUT_DIR;

export function resolveDefaultOutputDir() {
  if (existsSync(DOWNLOADS_OUTPUT_DIR)) {
    return DOWNLOADS_OUTPUT_DIR;
  }
  return DOCUMENTS_OUTPUT_DIR;
}
export const DEFAULT_FACEBOOK_PROFILE_DIR = path.join(PRIVATE_DIR, 'facebook-profile');
export const DEFAULT_TEST_MANIFEST_PATH = path.join(DEFAULT_IMPORTS_DIR, 'facebook-test-10.jsonl');
export const DEFAULT_TEST_OBSERVED_PATH = path.join(DEFAULT_IMPORTS_DIR, 'observed-10.jsonl');
export const DEFAULT_TEST_OBSERVED_TEMPLATE_PATH = path.join(
  DEFAULT_IMPORTS_DIR,
  'observed-10.template.jsonl',
);
export const DEFAULT_TEST_RESULT_PATH = path.join(PRIVATE_DIR, 'facebook-test-latest.json');
export const DEFAULT_TEST_PASS_MARKER_PATH = path.join(PRIVATE_DIR, 'facebook-test-pass.json');
export const DEFAULT_NIGHTLY_MANIFEST_PATH = path.join(
  DEFAULT_IMPORTS_DIR,
  'facebook-posts-300.jsonl',
);
export const DEFAULT_DISCOVERED_MANIFEST_PATH = path.join(
  DEFAULT_IMPORTS_DIR,
  'facebook-posts-discovered.jsonl',
);
export const DEFAULT_FACEBOOK_GROUP_URL = 'https://www.facebook.com/groups/1417128775568470';
