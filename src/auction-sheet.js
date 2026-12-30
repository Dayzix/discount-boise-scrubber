import { zipSync, strToU8 } from 'fflate';
import {
  STATUS_COULD_NOT_READ,
  STATUS_NEEDS_REVIEW,
  STATUS_NO_COMMENTS,
  STATUS_OK,
  csvCell,
} from './auction.js';

const CURRENCY_FORMAT = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const WEEKDAYS = [
  'SUNDAY',
  'MONDAY',
  'TUESDAY',
  'WEDNESDAY',
  'THURSDAY',
  'FRIDAY',
  'SATURDAY',
];

const XML_ESCAPES = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&apos;',
};

function xmlEscape(value) {
  return String(value ?? '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/[&<>"']/g, (character) => XML_ESCAPES[character]);
}

export function parseBidAmount(text) {
  const source = String(text ?? '')
    .replace(/\u00a0/g, ' ')
    .trim();
  if (!source) {
    return '';
  }

  let match = /\$\s*([\d,]+(?:\.\d{1,2})?)/.exec(source);
  if (!match) {
    match = /\b(?:bid|bids|offer)\s*(?:of|is|at)?\s*\$?\s*([\d,]+(?:\.\d{1,2})?)/i.exec(
      source,
    );
  }
  if (!match) {
    match = /^\s*(?:i\s+(?:will\s+|'ll\s+)?bid\s+)?\$?\s*([\d,]+(?:\.\d{1,2})?)\b/i.exec(
      source,
    );
  }
  if (!match) {
    return '';
  }

  const value = Number(match[1].replace(/,/g, ''));
  if (!Number.isFinite(value) || value <= 0) {
    return '';
  }
  return CURRENCY_FORMAT.format(value);
}

export function shortenItemDescription(description, maxLength = 60) {
  let text = String(description ?? '')
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.!?]+$/, '');
  if (!text) {
    return '';
  }
  if (text.length <= maxLength) {
    return text;
  }

  const boundary = /[,;:|(•]|\s[-–—]\s/.exec(text);
  if (boundary && boundary.index >= 12) {
    const head = text.slice(0, boundary.index).trim();
    if (head.length <= maxLength) {
      return head;
    }
    if (head.length > 0) {
      text = head;
    }
  }

  if (text.length > maxLength) {
    const clause = /\s+(?:for|with|fit for|compatible with|including|includes)\s+/i.exec(text);
    if (clause && clause.index >= 18) {
      const head = text.slice(0, clause.index).trim();
      if (head.length <= maxLength) {
        return head;
      }
      text = head;
    }
  }

  if (text.length <= maxLength) {
    return text;
  }

  let cut = text.slice(0, maxLength - 1);
  const lastSpace = cut.lastIndexOf(' ');
  if (lastSpace >= 20) {
    cut = cut.slice(0, lastSpace);
  }
  return `${cut.trim()}…`;
}

export function getAuctionSheetHeader(reportDate) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(reportDate ?? ''));
  if (!match) {
    throw new Error(`Invalid report date for auction sheet: ${reportDate}`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  if (!Number.isInteger(weekday)) {
    throw new Error(`Invalid report date for auction sheet: ${reportDate}`);
  }
  return {
    dayLabel: WEEKDAYS[weekday],
    dateLabel: `${month}/${day}`,
    sheetName: `${WEEKDAYS[weekday]} ${month}-${day}`.slice(0, 31),
  };
}

function lotSortKey(lotNumber) {
  const text = String(lotNumber ?? '').trim().toUpperCase();
  const match = /^(.*?)(\d+)$/.exec(text);
  if (!match) {
    return { prefix: text, number: Number.POSITIVE_INFINITY };
  }
  return { prefix: match[1], number: Number(match[2]) };
}

export function compareLotNumbers(left, right) {
  const a = lotSortKey(left);
  const b = lotSortKey(right);
  if (a.prefix !== b.prefix) {
    return a.prefix.localeCompare(b.prefix);
  }
  if (a.number !== b.number) {
    return a.number - b.number;
  }
  return String(left).localeCompare(String(right));
}

export function buildAuctionSheetRows(rows) {
  return [...rows]
    .sort((left, right) => compareLotNumbers(left.lot_number, right.lot_number))
    .map((row) => {
      const ok = row.status === STATUS_OK;
      const description =
        row.short_description ||
        shortenItemDescription(row.item_description || row.title || '') ||
        '';
      const bid = ok ? row.bid || '' : '';
      const numericBid = bid ? Number(bid.replace(/[^0-9.]/g, '')) : null;
      let winner = '';
      if (ok) {
        winner = row.latest_commenter || '';
      } else if (row.status === STATUS_COULD_NOT_READ || row.status === STATUS_NEEDS_REVIEW) {
        winner = row.status;
      }

      return {
        auctionNumber: String(row.lot_number ?? ''),
        bid,
        bidValue: Number.isFinite(numericBid) ? numericBid : null,
        winner,
        description,
        status: row.status,
        reviewReason: row.reviewReason || '',
      };
    });
}

function formatTotalBids(total) {
  const rounded = Math.round(total * 100) / 100;
  return `$${Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2)}`;
}

export function buildAuctionSheetSummary(sheetRows) {
  let noBids = 0;
  let sold = 0;
  let needsReview = 0;
  let totalBidValue = 0;

  for (const row of sheetRows) {
    if (row.status === STATUS_OK && row.bidValue !== null) {
      sold += 1;
      totalBidValue += row.bidValue;
    } else if (row.status === STATUS_NO_COMMENTS) {
      noBids += 1;
    } else {
      needsReview += 1;
    }
  }

  return {
    noBids,
    sold,
    needsReview,
    totalBidValue,
    totalBidsLabel: formatTotalBids(totalBidValue),
  };
}

function summaryLines(summary) {
  const lines = [`${summary.noBids} no bids`];
  if (summary.needsReview > 0) {
    lines.push(`${summary.needsReview} needs review`);
  }
  lines.push(`${summary.sold} sold`, `${summary.totalBidsLabel} total bids`);
  return lines;
}

export function toAuctionSheetCsv(rows, reportDate) {
  const header = getAuctionSheetHeader(reportDate);
  const sheetRows = buildAuctionSheetRows(rows);
  const summary = buildAuctionSheetSummary(sheetRows);
  const lines = [
    [header.dayLabel, header.dateLabel, '', ''].map(csvCell).join(','),
    ['Auction #', 'Bid', 'Winner', 'Description'].map(csvCell).join(','),
  ];
  for (const row of sheetRows) {
    lines.push(
      [row.auctionNumber, row.bid, row.winner, row.description].map(csvCell).join(','),
    );
  }
  lines.push('');
  for (const line of summaryLines(summary)) {
    lines.push(`${csvCell(line)},,,`);
  }
  return `${lines.join('\n')}\n`;
}

function inlineStringCell(ref, style, value) {
  return `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${xmlEscape(value)}</t></is></c>`;
}

function worksheetXml(sheetRows, header) {
  const rows = [];

  rows.push(
    `<row r="1" ht="21" customHeight="1">${inlineStringCell('A1', 1, header.dayLabel)}${inlineStringCell('B1', 2, header.dateLabel)}</row>`,
  );
  rows.push(
    `<row r="2" ht="19" customHeight="1">${inlineStringCell('A2', 3, 'Auction #')}${inlineStringCell('B2', 3, 'Bid')}${inlineStringCell('C2', 3, 'Winner')}${inlineStringCell('D2', 3, 'Description')}</row>`,
  );

  sheetRows.forEach((sheetRow, index) => {
    const rowNumber = index + 3;
    let auctionStyle = 5;
    let emptyStyle = 4;
    let reviewStyle = 4;
    let descriptionStyle = 14;

    if (sheetRow.status === STATUS_NO_COMMENTS) {
      auctionStyle = 9;
      emptyStyle = 8;
      reviewStyle = 8;
      descriptionStyle = 8;
    } else if (sheetRow.status === STATUS_NEEDS_REVIEW) {
      auctionStyle = 11;
      emptyStyle = 10;
      reviewStyle = 10;
      descriptionStyle = 10;
    } else if (sheetRow.status === STATUS_COULD_NOT_READ) {
      auctionStyle = 13;
      emptyStyle = 12;
      reviewStyle = 12;
      descriptionStyle = 12;
    }

    const bidCell =
      sheetRow.bidValue === null
        ? `<c r="B${rowNumber}" s="${emptyStyle}"/>`
        : `<c r="B${rowNumber}" s="6"><v>${sheetRow.bidValue}</v></c>`;
    const winnerStyle = sheetRow.status === STATUS_OK ? 7 : reviewStyle;
    const winnerCell =
      sheetRow.winner === ''
        ? `<c r="C${rowNumber}" s="${winnerStyle}"/>`
        : inlineStringCell(`C${rowNumber}`, winnerStyle, sheetRow.winner);

    rows.push(
      `<row r="${rowNumber}">${inlineStringCell(`A${rowNumber}`, auctionStyle, sheetRow.auctionNumber)}${bidCell}${winnerCell}${inlineStringCell(`D${rowNumber}`, descriptionStyle, sheetRow.description)}</row>`,
    );
  });

  const lastRow = Math.max(sheetRows.length + 2, 2);
  const summary = buildAuctionSheetSummary(sheetRows);
  const labels = summaryLines(summary);
  const summaryStartRow = lastRow + 2;
  const needsReviewIndex = summary.needsReview > 0 ? 1 : -1;
  const mergedRanges = [];

  labels.forEach((label, index) => {
    const rowNumber = summaryStartRow + index;
    const style = index === needsReviewIndex ? 16 : 15;
    rows.push(
      `<row r="${rowNumber}" ht="19" customHeight="1"><c r="A${rowNumber}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${xmlEscape(label)}</t></is></c></row>`,
    );
    mergedRanges.push(`<mergeCell ref="A${rowNumber}:D${rowNumber}"/>`);
  });

  const lastSheetRow = summaryStartRow + labels.length - 1;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<dimension ref="A1:D${lastSheetRow}"/>
<sheetViews><sheetView workbookViewId="0"><pane ySplit="2" topLeftCell="A3" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
<sheetFormatPr defaultRowHeight="18"/>
<cols><col min="1" max="1" width="12" customWidth="1"/><col min="2" max="2" width="11" customWidth="1"/><col min="3" max="3" width="29" customWidth="1"/><col min="4" max="4" width="58" customWidth="1"/></cols>
<sheetData>
${rows.join('\n')}
</sheetData>
<mergeCells count="${mergedRanges.length}">${mergedRanges.join('')}</mergeCells>
</worksheet>`;
}

function stylesXml() {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="1"><numFmt numFmtId="164" formatCode="&quot;$&quot;#,##0.00"/></numFmts>
<fonts count="6">
<font><sz val="11"/><name val="Calibri"/><family val="2"/></font>
<font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font>
<font><b/><sz val="12"/><color rgb="FF000000"/><name val="Calibri"/><family val="2"/></font>
<font><u/><sz val="11"/><color rgb="FF1155CC"/><name val="Calibri"/><family val="2"/></font>
<font><b/><i/><sz val="11"/><color rgb="FF7F5F00"/><name val="Calibri"/><family val="2"/></font>
<font><b/><sz val="11"/><color rgb="FF9C0006"/><name val="Calibri"/><family val="2"/></font>
</fonts>
<fills count="6">
<fill><patternFill patternType="none"/></fill>
<fill><patternFill patternType="gray125"/></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FF63E663"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFE7E6E6"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFFFF2CC"/><bgColor indexed="64"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFF8D7DA"/><bgColor indexed="64"/></patternFill></fill>
</fills>
<borders count="2">
<border><left/><right/><top/><bottom/><diagonal/></border>
<border><left style="thin"><color rgb="FF7F7F7F"/></left><right style="thin"><color rgb="FF7F7F7F"/></right><top style="thin"><color rgb="FF7F7F7F"/></top><bottom style="thin"><color rgb="FF7F7F7F"/></bottom><diagonal/></border>
</borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="17">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="2" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="0" fontId="2" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="0" fontId="1" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>
<xf numFmtId="0" fontId="1" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
<xf numFmtId="0" fontId="3" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>
<xf numFmtId="0" fontId="0" fillId="2" borderId="1" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>
<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="0" fontId="4" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>
<xf numFmtId="0" fontId="1" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="0" fontId="5" fillId="5" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>
<xf numFmtId="0" fontId="1" fillId="5" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>
<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
<xf numFmtId="0" fontId="4" fillId="4" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="left" vertical="center"/></xf>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;
}

export function buildAuctionSheetXlsx(rows, reportDate) {
  const header = getAuctionSheetHeader(reportDate);
  const sheetRows = buildAuctionSheetRows(rows);

  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`;

  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheets><sheet name="${xmlEscape(header.sheetName)}" sheetId="1" r:id="rId1"/></sheets>
</workbook>`;

  const workbookRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  return zipSync(
    {
      '[Content_Types].xml': strToU8(contentTypes),
      '_rels/.rels': strToU8(rootRels),
      'xl/workbook.xml': strToU8(workbook),
      'xl/_rels/workbook.xml.rels': strToU8(workbookRels),
      'xl/styles.xml': strToU8(stylesXml()),
      'xl/worksheets/sheet1.xml': strToU8(worksheetXml(sheetRows, header)),
    },
    { level: 6 },
  );
}
