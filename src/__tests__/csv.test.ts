import { describe, expect, it } from 'vitest';
import {
  buildCsvContent,
  escapeCsvCell,
  parseStudentsMasterCsv,
} from '../lib/csv';

describe('CSV export helper', () => {
  it('escapes commas, quotes, and formula-prefixed cells', () => {
    expect(escapeCsvCell('CS2026001')).toBe('CS2026001');
    expect(escapeCsvCell('Room 101, Main')).toBe('"Room 101, Main"');
    expect(escapeCsvCell('He said "hi"')).toBe('"He said ""hi"""');
    expect(escapeCsvCell('=CMD()')).toBe("'=CMD()");
    expect(escapeCsvCell('+123')).toBe("'+123");
  });

  it('builds CRLF-delimited CSV content', () => {
    const csv = buildCsvContent(
      ['Roll No', 'Name', 'Distance (m)'],
      [
        ['CS2026001', 'Aarav Sharma', 12],
        ['CS2026002', 'Patel, Priya', 8],
      ],
    );
    expect(csv).toBe(
      'Roll No,Name,Distance (m)\r\nCS2026001,Aarav Sharma,12\r\nCS2026002,"Patel, Priya",8',
    );
  });

  it('parses valid students_master CSV and flags bad rows', () => {
    const input = [
      'roll_no,name,college_email,department,batch',
      'cs2026001,"Sharma, Aarav",Aarav@College.edu,CS,2026',
      'cs2026002,Bad Email,not-an-email,CS,2026',
      'cs2026001,Duplicate Roll,dup@college.edu,CS,2026',
    ].join('\n');

    const { rows, errors } = parseStudentsMasterCsv(input);
    expect(rows).toEqual([
      {
        roll_no: 'CS2026001',
        name: 'Sharma, Aarav',
        college_email: 'aarav@college.edu',
        department: 'CS',
        batch: '2026',
      },
    ]);
    expect(errors).toHaveLength(2);
  });

  it('auto-generates internal email when college_email column is omitted', () => {
    const input = ['roll_no,name,department,batch', 'CS2026099,Riya Sen,CS,2026'].join(
      '\n',
    );
    const { rows, errors } = parseStudentsMasterCsv(input);
    expect(errors).toHaveLength(0);
    expect(rows).toEqual([
      {
        roll_no: 'CS2026099',
        name: 'Riya Sen',
        college_email: 'cs2026099@students.attendguard.local',
        department: 'CS',
        batch: '2026',
      },
    ]);
  });
});
