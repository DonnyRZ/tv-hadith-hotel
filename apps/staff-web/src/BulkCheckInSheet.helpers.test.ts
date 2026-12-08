import { describe, expect, it } from 'vitest';

import {
  BULK_CHECK_IN_MAX_ROWS,
  validateBulkCheckInRows,
  type BulkCheckInDraft,
} from './BulkCheckInSheet.helpers';

function rows(count: number): BulkCheckInDraft[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `row-${index}`,
    guestName: `Guest ${index + 1}`,
    roomId: `room-${index + 1}`,
    stayDays: '2',
  }));
}

describe('bulk check-in validation', () => {
  it.each([1, 10, 20, 30])('accepts %i complete guest rows', (count) => {
    expect(validateBulkCheckInRows(rows(count))).toBeNull();
  });

  it('caps the workflow at thirty guests', () => {
    expect(BULK_CHECK_IN_MAX_ROWS).toBe(30);
    expect(validateBulkCheckInRows(rows(31))).toBe('TOO_MANY_GUESTS');
  });

  it('rejects duplicate rooms, missing data, and invalid stay lengths', () => {
    const duplicateRoom = rows(2);
    const first = duplicateRoom[0];
    const second = duplicateRoom[1];
    expect(first).toBeDefined();
    expect(second).toBeDefined();
    if (first === undefined || second === undefined) return;
    duplicateRoom[1] = { ...second, roomId: first.roomId };
    expect(validateBulkCheckInRows(duplicateRoom)).toBe('DUPLICATE_ROOM');

    const oneRow = rows(1)[0];
    expect(oneRow).toBeDefined();
    if (oneRow === undefined) return;
    expect(validateBulkCheckInRows([{ ...oneRow, guestName: '  ' }])).toBe('INCOMPLETE_ROW');
    expect(validateBulkCheckInRows([{ ...oneRow, stayDays: '366' }])).toBe('INVALID_STAY_DAYS');
  });
});
