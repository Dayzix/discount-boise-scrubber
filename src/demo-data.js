import { formatBoiseDateTime } from './time.js';

export const DEMO_POST_COUNT = 300;
export const DEMO_UNIQUE_LOT_COUNT = 288;
export const DEMO_DUPLICATE_POST_COUNT = 12;

export const DEMO_SCENARIO_COUNTS = Object.freeze({
  standard: 116,
  'out-of-order': 50,
  'at-closing': 24,
  'after-closing': 40,
  'no-comments': 20,
  'late-only': 8,
  'missing-timestamp': 14,
  'failed-load': 16,
});

export const DEMO_DUPLICATE_LOTS = Object.freeze([
  7, 23, 41, 67, 89, 113, 142, 170, 198, 221, 247, 271,
]);

const FIRST_NAMES = [
  'Maya', 'Jordan', 'Sam', 'Priya', 'Diego', 'Avery', 'Blake', 'Casey',
  'Riley', 'Quinn', 'Morgan', 'Taylor', 'Jamie', 'Parker', 'Reese', 'Skyler',
];

const LAST_NAMES = [
  'Chen', 'Lee', 'Rivera', 'Shah', 'Alvarez', 'Brooks', 'Nguyen', 'Bennett',
  'Carter', 'Diaz', 'Ellis', 'Foster', 'Grant', 'Hayes', 'Ibarra', 'Jensen',
];

const ITEMS = [
  'Vintage Schwinn Bicycle',
  'Handmade Walnut Cutting Board',
  'Antique Brass Lantern',
  'Mid-Century Ceramic Vase',
  'Cast Iron Skillet',
  'Wool Pendleton Blanket',
  'Signed Landscape Print',
  'Vintage Leather Satchel',
  'Solid Oak Rocking Chair',
  'Retro Film Camera',
  'Copper Tea Kettle',
  'Quilted Patchwork Throw',
  'Vintage Vinyl Record Crate',
  'Carved Wooden Duck Decoy',
  'Enamel Camp Coffee Pot',
  'Leather-Bound Book Set',
  'Hand-Thrown Stoneware Mugs',
  'Vintage Fly Fishing Rod',
  "Brass Ship's Bell",
  'Woven Willow Picnic Basket',
  'Old Map of Idaho',
  'Handmade Leather Belt',
  'Cast Aluminum Cake Mold',
  'Vintage Wooden Ski Pair',
  'Turquoise Cuff Bracelet',
  'Glass Oil Lamp',
  'Classic Board Game Set',
  'Wool Felt Hat',
  'Pressed Glass Pitcher',
  'Vintage Camp Stove',
  'Hand-Carved Wooden Bowl',
  "Collector's Model Train",
];

function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffled(values, random) {
  const copy = [...values];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(random() * (index + 1));
    [copy[index], copy[swapIndex]] = [copy[swapIndex], copy[index]];
  }
  return copy;
}

function createScenarioPool() {
  const pool = [];
  for (const [scenario, count] of Object.entries(DEMO_SCENARIO_COUNTS)) {
    for (let index = 0; index < count; index += 1) {
      pool.push(scenario);
    }
  }
  return shuffled(pool, mulberry32(20261227));
}

function commenterName(lot, commentIndex) {
  const value = (lot * 7 + commentIndex * 5 + 3) % 256;
  return `${FIRST_NAMES[value % FIRST_NAMES.length]} ${LAST_NAMES[Math.floor(value / FIRST_NAMES.length)]}`;
}

function commentText(lot, commentIndex) {
  const bid = 20 + ((lot * 11 + commentIndex * 17) % 95);
  return `$${bid} — I can pick up in Boise.`;
}

function buildComments(scenario, lot, closingAt) {
  const at = (minutes) => new Date(closingAt.getTime() + minutes * 60_000);
  const makeComment = (commentIndex, minutes, extra = {}) => ({
    author: commenterName(lot, commentIndex),
    text: commentText(lot, commentIndex),
    at: at(minutes),
    ...extra,
  });

  switch (scenario) {
    case 'standard': {
      const offsets = lot % 2 === 0 ? [-27, -13, -3] : [-22, -3];
      return offsets.map((minutes, commentIndex) => makeComment(commentIndex, minutes));
    }
    case 'out-of-order':
      return [makeComment(0, -2), makeComment(1, -24), makeComment(2, -11)];
    case 'at-closing':
      return [makeComment(0, -17), makeComment(1, 0), makeComment(2, 4)];
    case 'after-closing':
      return [
        makeComment(0, -19),
        makeComment(1, -6),
        makeComment(2, 2),
        makeComment(3, 11),
      ];
    case 'no-comments':
    case 'failed-load':
      return [];
    case 'late-only':
      return [makeComment(0, 3), makeComment(1, 14)];
    case 'missing-timestamp': {
      const labels = ['timestamp missing', 'a little while ago', 'just now'];
      return [
        makeComment(0, -14),
        makeComment(1, 0, { at: null, timeText: labels[lot % labels.length] }),
      ];
    }
    default:
      throw new Error(`Unknown demo scenario: ${scenario}`);
  }
}

export function createDemoPosts(closingAt) {
  if (!(closingAt instanceof Date) || Number.isNaN(closingAt.getTime())) {
    throw new TypeError('closingAt must be a valid Date.');
  }

  const closingLabel = formatBoiseDateTime(closingAt);
  const scenarios = createScenarioPool();
  const failedStatuses = [500, 503, 404];
  const primaryPosts = [];

  for (let lot = 1; lot <= DEMO_UNIQUE_LOT_COUNT; lot += 1) {
    const scenario = scenarios[lot - 1];
    const item = ITEMS[(lot - 1) % ITEMS.length];
    const post = {
      slug: `lot-${String(lot).padStart(3, '0')}`,
      lotNumber: String(lot),
      title: `Lot ${lot} — ${item}`,
      body: [
        `Fictional demo lot: ${item}. Local pickup in Boise.`,
        `Auction closes at ${closingLabel} (Boise time).`,
      ],
      comments: buildComments(scenario, lot, closingAt),
      scenario,
      isDuplicate: false,
    };

    if (scenario === 'failed-load') {
      post.httpStatus = failedStatuses[lot % failedStatuses.length];
    }

    primaryPosts.push(post);
  }

  const duplicatePosts = DEMO_DUPLICATE_LOTS.map((lot) => {
    const original = primaryPosts[lot - 1];
    return {
      ...original,
      slug: `${original.slug}-duplicate`,
      isDuplicate: true,
      duplicateOf: original.slug,
    };
  });

  return [...primaryPosts, ...duplicatePosts];
}
