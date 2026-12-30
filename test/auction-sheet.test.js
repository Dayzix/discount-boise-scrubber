import test from 'node:test';
import assert from 'node:assert/strict';
import { strFromU8, unzipSync } from 'fflate';
import {
  STATUS_COULD_NOT_READ,
  STATUS_NEEDS_REVIEW,
  STATUS_NO_COMMENTS,
  STATUS_OK,
} from '../src/auction.js';
import {
  buildAuctionSheetRows,
  buildAuctionSheetSummary,
  buildAuctionSheetXlsx,
  getAuctionSheetHeader,
  parseBidAmount,
  shortenItemDescription,
  toAuctionSheetCsv,
} from '../src/auction-sheet.js';

test('parseBidAmount extracts currency bids from comment text', () => {
  assert.equal(parseBidAmount('30'), '$30.00');
  assert.equal(parseBidAmount('$40'), '$40.00');
  assert.equal(parseBidAmount('$1,200.50'), '$1,200.50');
  assert.equal(parseBidAmount('I bid 35'), '$35.00');
  assert.equal(parseBidAmount("I'll bid $27.50"), '$27.50');
  assert.equal(parseBidAmount('$5 — I can pick up tonight.'), '$5.00');
  assert.equal(parseBidAmount('I will take it'), '');
  assert.equal(parseBidAmount('$0'), '');
  assert.equal(parseBidAmount(''), '');
});

test('shortenItemDescription keeps descriptions recognizable and short', () => {
  assert.equal(
    shortenItemDescription(
      'Bedsure Checkered Fleece Throw Christmas Blanket Gift, Sage Green, 50"×60" Green Christmas Blanket, Couch/Sofa/Bed/Office, Lightweight Design, Soft Cozy Cute, Gifts for Women Girls, Room Decor',
    ),
    'Bedsure Checkered Fleece Throw Christmas Blanket Gift',
  );
  assert.equal(
    shortenItemDescription(
      'SCITOO 11464 Alternator 12V 180A fit for Audi for Q7 3.6L 2009-2010 for Audi for Q7 4.2L 2009 |high output alternator|New Alternator',
    ),
    'SCITOO 11464 Alternator 12V 180A',
  );
  assert.equal(
    shortenItemDescription(
      'Baby Play Mat for Floor,1.3" Thick Cushioned Playpen Mat 50"x50",Extra Soft Elasti-Foam',
    ),
    'Baby Play Mat for Floor',
  );
  assert.equal(
    shortenItemDescription('My favorite couch center is sinking in a bit.'),
    'My favorite couch center is sinking in a bit',
  );
  assert.equal(
    shortenItemDescription(
      'Obee Odee 3-in-1 Portable Baby High Chair for Babies and Toddlers (Grey) Foldable High Chair for Toddlers with Adjustable Legs',
    ),
    'Obee Odee 3-in-1 Portable Baby High Chair',
  );
  assert.equal(
    shortenItemDescription(
      '8x10 Washable Area Rugs for Living Room (Charcoal Blush Ivory) for Living Room Dining Room',
    ),
    '8x10 Washable Area Rugs for Living Room',
  );

  const long = shortenItemDescription(
    'Supercalifragilisticexpialidocious Extraordinarily Long Product Title Without Any Natural Break Points At All',
  );
  assert.ok(long.length <= 60);
  assert.ok(long.endsWith('…'));
});

test('getAuctionSheetHeader derives weekday and month/day from the Boise report date', () => {
  assert.deepEqual(getAuctionSheetHeader('2026-12-27'), {
    dayLabel: 'SUNDAY',
    dateLabel: '12/27',
    sheetName: 'SUNDAY 12-27',
  });
  assert.deepEqual(getAuctionSheetHeader('2026-12-23'), {
    dayLabel: 'WEDNESDAY',
    dateLabel: '12/23',
    sheetName: 'WEDNESDAY 12-23',
  });
  assert.throws(() => getAuctionSheetHeader('not-a-date'), /Invalid report date/);
});

function sampleRows() {
  return [
    {
      post_url: 'https://example.invalid/sun251',
      lot_number: 'Sun251',
      title: 'My favorite couch center is sinking in a bit',
      item_description: 'My favorite couch center is sinking in a bit',
      short_description: 'My favorite couch center is sinking in a bit',
      latest_commenter: 'Kaitlyn Wolf',
      bid: '$35.00',
      status: STATUS_OK,
    },
    {
      post_url: 'https://example.invalid/sun241',
      lot_number: 'Sun241',
      title: 'Note: Gray',
      item_description:
        'Medium Dog Bed Cat Bed 18x26 Inch, Calming Pet Bed for Dogs & Cats, Machine Washable',
      short_description: 'Medium Dog Bed Cat Bed 18x26 Inch',
      latest_commenter: '',
      bid: '',
      status: STATUS_NEEDS_REVIEW,
      reviewReason: 'Auction closing time could not be read from the post text.',
    },
    {
      post_url: 'https://example.invalid/sun249',
      lot_number: 'Sun249',
      title: 'SCITOO Alternator',
      item_description: 'SCITOO 11464 Alternator 12V 180A fit for Audi, high output alternator',
      short_description: 'SCITOO 11464 Alternator 12V 180A',
      latest_commenter: '',
      bid: '',
      status: STATUS_NO_COMMENTS,
    },
    {
      post_url: 'https://example.invalid/sun242',
      lot_number: 'Sun242',
      title: 'Nuzzle Pillow',
      item_description: 'Nuzzle Neck Pillow Adjustable Standard Size Set of 2',
      short_description: 'Nuzzle Neck Pillow Adjustable Standard Size Set of 2',
      latest_commenter: 'Todd Dunnigan',
      bid: '$42.00',
      status: STATUS_OK,
    },
    {
      post_url: 'https://example.invalid/sun240',
      lot_number: 'Sun240',
      title: 'Area Rugs & Mats <Set>',
      item_description: 'Area Rugs & Mats <Set>',
      short_description: 'Area Rugs & Mats <Set>',
      latest_commenter: '',
      bid: '',
      status: STATUS_COULD_NOT_READ,
      reviewReason: 'HTTP 500',
    },
    {
      post_url: 'https://example.invalid/sun250',
      lot_number: 'Sun250',
      title: 'Blanket',
      item_description: 'Bedsure Checkered Fleece Throw Christmas Blanket Gift, Sage Green',
      short_description: 'Bedsure Checkered Fleece Throw Christmas Blanket Gift',
      latest_commenter: 'Deanna Black',
      bid: '$20.00',
      status: STATUS_OK,
    },
  ];
}

test('buildAuctionSheetRows sorts lots naturally and maps statuses to Bid/Winner/Description', () => {
  const rows = buildAuctionSheetRows(sampleRows());

  assert.deepEqual(
    rows.map((row) => row.auctionNumber),
    ['Sun240', 'Sun241', 'Sun242', 'Sun249', 'Sun250', 'Sun251'],
  );

  const byLot = Object.fromEntries(rows.map((row) => [row.auctionNumber, row]));
  assert.equal(byLot.Sun250.bid, '$20.00');
  assert.equal(byLot.Sun250.bidValue, 20);
  assert.equal(byLot.Sun250.winner, 'Deanna Black');
  assert.equal(byLot.Sun250.description, 'Bedsure Checkered Fleece Throw Christmas Blanket Gift');

  assert.equal(byLot.Sun249.bid, '');
  assert.equal(byLot.Sun249.winner, '');
  assert.equal(byLot.Sun249.status, STATUS_NO_COMMENTS);
  assert.equal(byLot.Sun249.description, 'SCITOO 11464 Alternator 12V 180A');

  assert.equal(byLot.Sun241.bid, '');
  assert.equal(byLot.Sun241.winner, 'Needs review.');
  assert.equal(byLot.Sun241.description, 'Medium Dog Bed Cat Bed 18x26 Inch');

  assert.equal(byLot.Sun240.winner, 'Couldn’t read.');
  assert.equal(byLot.Sun240.description, 'Area Rugs & Mats <Set>');
});

test('buildAuctionSheetSummary counts no bids, sold, review rows, and total winning bids', () => {
  const summary = buildAuctionSheetSummary(buildAuctionSheetRows(sampleRows()));

  assert.equal(summary.noBids, 1);
  assert.equal(summary.sold, 3);
  assert.equal(summary.needsReview, 2);
  assert.equal(summary.totalBidValue, 97);
  assert.equal(summary.totalBidsLabel, '$97');

  const clean = buildAuctionSheetSummary(
    buildAuctionSheetRows([
      {
        lot_number: 'Sun1',
        latest_commenter: 'Amy G.',
        bid: '$42.50',
        status: STATUS_OK,
        short_description: 'Rug',
      },
      {
        lot_number: 'Sun2',
        latest_commenter: '',
        bid: '',
        status: STATUS_NO_COMMENTS,
        short_description: 'Vase',
      },
    ]),
  );
  assert.deepEqual(clean, {
    noBids: 1,
    sold: 1,
    needsReview: 0,
    totalBidValue: 42.5,
    totalBidsLabel: '$42.50',
  });
});

test('toAuctionSheetCsv uses the day/date header, four columns, and summary lines', () => {
  const csv = toAuctionSheetCsv(sampleRows(), '2026-12-27');
  const lines = csv.trimEnd().split('\n');

  assert.equal(lines.length, 13);
  assert.equal(lines[0], 'SUNDAY,12/27,,');
  assert.equal(lines[1], 'Auction #,Bid,Winner,Description');
  assert.equal(lines[2], 'Sun240,,Couldn’t read.,Area Rugs & Mats <Set>');
  assert.equal(lines[3], 'Sun241,,Needs review.,Medium Dog Bed Cat Bed 18x26 Inch');
  assert.equal(lines[4], 'Sun242,$42.00,Todd Dunnigan,Nuzzle Neck Pillow Adjustable Standard Size Set of 2');
  assert.equal(lines[5], 'Sun249,,,SCITOO 11464 Alternator 12V 180A');
  assert.equal(lines[6], 'Sun250,$20.00,Deanna Black,Bedsure Checkered Fleece Throw Christmas Blanket Gift');
  assert.equal(lines[7], 'Sun251,$35.00,Kaitlyn Wolf,My favorite couch center is sinking in a bit');
  assert.equal(lines[8], '');
  assert.equal(lines[9], '1 no bids,,,');
  assert.equal(lines[10], '2 needs review,,,');
  assert.equal(lines[11], '3 sold,,,');
  assert.equal(lines[12], '$97 total bids,,,');
});

test('the sheet summary omits the needs-review line when there are none', () => {
  const csv = toAuctionSheetCsv(
    [
      {
        lot_number: 'Sun1',
        latest_commenter: 'Amy G.',
        bid: '$20.00',
        status: STATUS_OK,
        short_description: 'Rug',
      },
      {
        lot_number: 'Sun2',
        latest_commenter: '',
        bid: '',
        status: STATUS_NO_COMMENTS,
        short_description: 'Vase',
      },
    ],
    '2026-12-27',
  );
  const lines = csv.trimEnd().split('\n');
  assert.deepEqual(lines.slice(-4), ['', '1 no bids,,,', '1 sold,,,', '$20 total bids,,,']);
});

test('buildAuctionSheetXlsx produces a styled spreadsheet with numeric bids and status rows', () => {
  const buffer = buildAuctionSheetXlsx(sampleRows(), '2026-12-27');
  assert.equal(Buffer.from(buffer.subarray(0, 2)).toString('utf8'), 'PK');

  const files = unzipSync(buffer);
  const names = Object.keys(files).sort();
  assert.deepEqual(names, [
    '[Content_Types].xml',
    '_rels/.rels',
    'xl/_rels/workbook.xml.rels',
    'xl/styles.xml',
    'xl/workbook.xml',
    'xl/worksheets/sheet1.xml',
  ]);

  const workbookXml = strFromU8(files['xl/workbook.xml']);
  assert.match(workbookXml, /<sheet name="SUNDAY 12-27"/);

  const stylesXml = strFromU8(files['xl/styles.xml']);
  assert.match(stylesXml, /numFmtId="164"/);
  assert.match(stylesXml, /formatCode="&quot;\$&quot;#,##0\.00"/);
  assert.match(stylesXml, /<u\/>/);

  const sheetXml = strFromU8(files['xl/worksheets/sheet1.xml']);
  assert.match(sheetXml, /<t xml:space="preserve">SUNDAY<\/t>/);
  assert.match(sheetXml, /<t xml:space="preserve">12\/27<\/t>/);
  assert.match(sheetXml, /<t xml:space="preserve">Auction #<\/t>/);
  assert.match(sheetXml, /<t xml:space="preserve">Winner<\/t>/);
  assert.match(sheetXml, /<t xml:space="preserve">Description<\/t>/);
  assert.match(sheetXml, /<c r="B5" s="6"><v>42<\/v><\/c>/);
  assert.match(sheetXml, /<t xml:space="preserve">Todd Dunnigan<\/t>/);
  assert.match(sheetXml, /<t xml:space="preserve">Needs review\.<\/t>/);
  assert.match(sheetXml, /<t xml:space="preserve">Couldn’t read\.<\/t>/);
  assert.match(sheetXml, /Area Rugs &amp; Mats &lt;Set&gt;/);
  assert.match(sheetXml, /<pane ySplit="2" topLeftCell="A3" activePane="bottomLeft" state="frozen"\/>/);

  assert.match(sheetXml, /<t xml:space="preserve">1 no bids<\/t>/);
  assert.match(sheetXml, /<t xml:space="preserve">2 needs review<\/t>/);
  assert.match(sheetXml, /<t xml:space="preserve">3 sold<\/t>/);
  assert.match(sheetXml, /<t xml:space="preserve">\$97 total bids<\/t>/);
  assert.match(sheetXml, /<c r="A10" s="15"/);
  assert.match(sheetXml, /<c r="A11" s="16"/);
  assert.match(sheetXml, /<c r="A12" s="15"/);
  assert.match(sheetXml, /<c r="A13" s="15"/);
  assert.match(sheetXml, /<mergeCells count="4"><mergeCell ref="A10:D10"\/><mergeCell ref="A11:D11"\/><mergeCell ref="A12:D12"\/><mergeCell ref="A13:D13"\/><\/mergeCells>/);
});
