export const BULK_CHECK_IN_MAX_ROWS = 30;

export interface BulkCheckInDraft {
  id: string;
  guestName: string;
  roomId: string;
  stayDays: string;
}

export type BulkCheckInValidationError =
  'NO_GUESTS' | 'TOO_MANY_GUESTS' | 'INCOMPLETE_ROW' | 'DUPLICATE_ROOM' | 'INVALID_STAY_DAYS';

export function validateBulkCheckInRows(
  rows: readonly BulkCheckInDraft[],
): BulkCheckInValidationError | null {
  if (rows.length === 0) return 'NO_GUESTS';
  if (rows.length > BULK_CHECK_IN_MAX_ROWS) return 'TOO_MANY_GUESTS';

  const roomIds = rows.map((row) => row.roomId).filter((roomId) => roomId.length > 0);
  if (new Set(roomIds).size !== roomIds.length) return 'DUPLICATE_ROOM';

  for (const row of rows) {
    if (row.guestName.trim().length === 0 || row.roomId.length === 0) return 'INCOMPLETE_ROW';
    const stayDays = Number(row.stayDays);
    if (!Number.isInteger(stayDays) || stayDays < 1 || stayDays > 365) {
      return 'INVALID_STAY_DAYS';
    }
  }
  return null;
}
