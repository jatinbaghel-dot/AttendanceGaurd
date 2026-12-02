/**
 * Escapes a single CSV field safely, mitigating CSV formula injection
 * when exported files are opened in Excel or Google Sheets.
 */
export function escapeCsvCell(value: unknown): string {
  let str = value === null || value === undefined ? '' : String(value);

  // Prefix cells starting with spreadsheet formula triggers
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }

  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildCsvContent(
  headers: string[],
  rows: unknown[][],
): string {
  const lines = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((row) => row.map(escapeCsvCell).join(',')),
  ];
  return lines.join('\r\n');
}

export function downloadCsvFile(filename: string, csvContent: string): void {
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export interface ParsedStudentMasterRow {
  roll_no: string;
  name: string;
  college_email: string;
  department: string | null;
  batch: string | null;
}

export interface CsvParseResult {
  rows: ParsedStudentMasterRow[];
  errors: string[];
}

/**
 * Splits a single CSV line respecting RFC-4180 double-quoted fields.
 */
export function parseCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < line.length && line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Generates an internal auth identity for students_master rows when an admin
 * adds a student or uploads a CSV without an explicit college_email column.
 */
export function generateInternalStudentEmail(rollNo: string): string {
  const safeRoll = rollNo.trim().toLowerCase().replace(/[^a-z0-9._-]/g, '');
  return `${safeRoll}@students.attendguard.local`;
}

/**
 * Parses a students_master CSV string into normalized rows and row-level validation errors.
 * Required columns: roll_no, name (optional: college_email, department, batch).
 */
export function parseStudentsMasterCsv(csvText: string): CsvParseResult {
  const lines = csvText
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length < 2) {
    return {
      rows: [],
      errors: ['CSV must include a header row and at least one student row.'],
    };
  }

  const rawHeaders = parseCsvLine(lines[0]).map((h) =>
    h.toLowerCase().replace(/[\s-]+/g, '_'),
  );

  const findCol = (aliases: string[]): number =>
    rawHeaders.findIndex((h) => aliases.includes(h));

  const rollIdx = findCol(['roll_no', 'rollno', 'roll', 'roll_number']);
  const nameIdx = findCol(['name', 'student_name', 'full_name']);
  const emailIdx = findCol(['college_email', 'email', 'email_address']);
  const deptIdx = findCol(['department', 'dept', 'branch']);
  const batchIdx = findCol(['batch', 'year', 'cohort']);

  if (rollIdx === -1 || nameIdx === -1) {
    return {
      rows: [],
      errors: ['Missing required CSV headers: roll_no, name.'],
    };
  }

  const rows: ParsedStudentMasterRow[] = [];
  const errors: string[] = [];
  const seenRolls = new Set<string>();

  for (let i = 1; i < lines.length; i++) {
    const cols = parseCsvLine(lines[i]);
    const roll_no = (cols[rollIdx] ?? '').trim().toUpperCase();
    const name = (cols[nameIdx] ?? '').trim().replace(/\s+/g, ' ');
    const rawEmail = emailIdx !== -1 ? (cols[emailIdx] ?? '').trim().toLowerCase() : '';
    const college_email = rawEmail || (roll_no ? generateInternalStudentEmail(roll_no) : '');
    const department = deptIdx !== -1 ? (cols[deptIdx] ?? '').trim() || null : null;
    const batch = batchIdx !== -1 ? (cols[batchIdx] ?? '').trim() || null : null;

    const lineNo = i + 1;
    if (!roll_no || !name) {
      errors.push(`Row ${lineNo}: roll_no and name are required.`);
      continue;
    }
    if (rawEmail && !EMAIL_RE.test(rawEmail)) {
      errors.push(`Row ${lineNo}: invalid email "${rawEmail}".`);
      continue;
    }
    if (seenRolls.has(roll_no)) {
      errors.push(`Row ${lineNo}: duplicate roll_no "${roll_no}" in CSV.`);
      continue;
    }

    seenRolls.add(roll_no);
    rows.push({ roll_no, name, college_email, department, batch });
  }

  return { rows, errors };
}
