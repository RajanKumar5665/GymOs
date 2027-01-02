import { MemberImportInput, type MemberSummary } from '@gymos/shared';
import { api } from '../../../lib/api';

function parseRows(csv: string) {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let state: 'plain' | 'quoted' | 'closed' = 'plain';
  for (let index = 0; index <= csv.length; index++) {
    const char = csv[index];
    if (state === 'quoted') {
      if (char === undefined) throw new Error('CSV contains an unclosed quote.');
      if (char === '"' && csv[index + 1] === '"') {
        field += '"';
        index++;
      } else if (char === '"') state = 'closed';
      else field += char;
    } else if (char === ',' || char === '\r' || char === '\n' || char === undefined) {
      row.push(field.trim());
      field = '';
      state = 'plain';
      if (char === ',') continue;
      if (row.some(Boolean)) rows.push(row);
      row = [];
      if (char === '\r' && csv[index + 1] === '\n') index++;
    } else if (state === 'closed' || (char === '"' && field)) {
      throw new Error('CSV contains an unexpected quote or character after a quoted field.');
    } else if (char === '"') state = 'quoted';
    else field += char;
  }
  return rows;
}

/** Accepts 2027-03-31, and 31/03/2027 or 31-03-2027 as spreadsheets in India write it. */
function isoDay(value: string | undefined) {
  const local = value?.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  return local ? [local[3], local[2]!.padStart(2, '0'), local[1]!.padStart(2, '0')].join('-') : value || undefined;
}

export function parseMemberCsv(text: string) {
  const [header = [], ...rows] = parseRows(text.replace(/^\uFEFF/, ''));
  const columns = header.map((value) => value.toLowerCase());
  const name = columns.indexOf('full_name');
  const phone = columns.indexOf('phone');
  const email = columns.indexOf('email');
  const plan = columns.indexOf('plan');
  const planEnd = columns.indexOf('plan_end');
  const dueRupees = columns.indexOf('due_rupees');
  const duePaise = columns.indexOf('due_paise');
  if (name < 0 || phone < 0 || new Set(columns).size !== columns.length) {
    throw new Error('Use a single header row containing full_name and phone. Email is optional.');
  }
  if (rows.some((row) => row.length !== header.length)) {
    throw new Error('Every CSV record must have the same number of columns as the header.');
  }
  const result = MemberImportInput.safeParse({
    members: rows.map((row) => ({
      fullName: row[name],
      phone: row[phone]?.replace(/^'(?=\+\d+$)/, ''),
      email: row[email] || undefined,
      plan: row[plan] || undefined,
      planEndsOn: isoDay(row[planEnd]),
      duePaise: row[dueRupees] ? Math.round(Number(row[dueRupees]) * 100) : Number(row[duePaise] || 0) || undefined,
    })),
  });
  if (!result.success) {
    const issue = result.error.issues[0];
    const index = issue?.path[1];
    if (issue && typeof index === 'number') {
      throw new Error('Member ' + (index + 1) + ' (' + String(issue.path[2]) + '): ' + issue.message);
    }
    throw new Error('Include between 1 and 50 member records per file.');
  }
  return result.data;
}

function csvField(value: string | number) {
  const text = String(value);
  const safe = /^[\s]*[=+\-@\t\r\n]/.test(text) ? "'" + text : text;
  return '"' + safe.replaceAll('"', '""') + '"';
}

function downloadCsv(name: string, content: string) {
  const url = URL.createObjectURL(new Blob(['\uFEFF', content], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadMemberTemplate() {
  downloadCsv('gymos-member-import.csv', 'full_name,phone,email,plan,plan_end,due_rupees\r\n');
}

export async function exportMembers(filters: { q: string; membership: string }) {
  const rows = ['full_name,phone,email,member_code,status,plan,plan_end,due_paise'];
  let cursor: string | undefined;
  do {
    const page = await api.page<MemberSummary>('/admin/members/export', { ...filters, cursor, limit: 100 });
    for (const member of page.data) {
      rows.push(
        [
          member.fullName,
          member.phone,
          member.email ?? '',
          member.memberCode,
          member.status,
          member.currentMembership?.planName ?? '',
          member.currentMembership?.endDate ?? '',
          member.duePaise,
        ]
          .map(csvField)
          .join(','),
      );
    }
    cursor = page.meta?.nextCursor ?? undefined;
  } while (cursor);
  downloadCsv('gymos-members.csv', rows.join('\r\n'));
}
