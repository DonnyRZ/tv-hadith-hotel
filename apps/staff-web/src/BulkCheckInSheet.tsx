import { createPortal } from 'react-dom';
import { useEffect, useMemo, useRef, useState } from 'react';

import type { Language } from './i18n';
import { managementApi, type BulkGuestAssignmentItem, type TvWakeStatus } from './management-api';
import {
  BULK_CHECK_IN_MAX_ROWS,
  validateBulkCheckInRows,
  type BulkCheckInDraft,
  type BulkCheckInValidationError,
} from './BulkCheckInSheet.helpers';
import type { ReceptionistRoomPreview } from './ReceptionistWorkspace.helpers';
import './BulkCheckInSheet.css';

interface BulkCheckInSheetProps {
  language: Language;
  rooms: ReceptionistRoomPreview[];
  onClose: () => void;
  onComplete: () => void;
}

type CheckInResultRow = {
  clientRowId: string;
  roomNumber: string;
  guestName: string;
  assignment: 'ASSIGNED' | 'FAILED';
  assignmentErrorCode?: string;
  wake: TvWakeStatus | 'NOT_REQUESTED' | 'REQUEST_FAILED';
};

const COPY = {
  uz: {
    eyebrow: 'Guruhli joylashtirish',
    title: 'Bir nechta mehmonni check-in qilish',
    description:
      'Bir tasdiqda mehmonlarni xonalarga joylashtiring va xohlasangiz TV’larni uyg‘otish signalini yuboring.',
    guests: (count: number) => `Mehmonlar: ${count} / ${BULK_CHECK_IN_MAX_ROWS}`,
    room: 'Xona',
    chooseRoom: 'Xonani tanlang',
    guestName: 'Mehmon ismi',
    guestPlaceholder: 'Mehmonning to‘liq ismi',
    stayDays: 'Kun',
    rowStatus: 'Holat',
    ready: 'Check-in uchun tayyor',
    needsDetails: 'Ma’lumotlarni to‘ldiring',
    addGuest: 'Mehmon qatorini qo‘shish',
    removeGuest: 'Qatorni olib tashlash',
    wake: 'TV’larga uyg‘otish signalini yuborish',
    wakeHint: 'TV signali ishlamasa ham mehmon check-in’i saqlanadi.',
    statusLegend: 'Uyg‘otish signali TV’ni yoqishga urinish; TV haqiqatan yoqqanini tasdiqlamaydi.',
    submit: (count: number) => `${count} ta mehmonni check-in qilish`,
    submitting: 'Check-in bajarilmoqda…',
    cancel: 'Bekor qilish',
    close: 'Yopish',
    noRooms: 'Hozir bo‘sh xona yo‘q.',
    duplicate: 'Har bir mehmon uchun alohida xona tanlang.',
    invalid: 'Har bir qatorga ism, xona va 1–365 kun kiriting.',
    tooMany: 'Bir martada ko‘pi bilan 30 ta mehmonni kiriting.',
    requestFailed:
      'Natijani tasdiqlab bo‘lmadi. Xona paneli yangilandi; qayta yuborishdan oldin bandlikni tekshiring.',
    resultTitle: 'Guruh check-in natijalari',
    resultSummary: (assigned: number, failed: number) =>
      `${assigned} ta bajarildi · ${failed} ta bajarilmadi`,
    assigned: 'Check-in bajarildi',
    failed: 'Check-in bajarilmadi',
    assignmentConflict: 'Xona band bo‘lib qolgan. Boshqa xona tanlang.',
    assignmentFailed: 'Check-in bajarilmadi. Xona ma’lumotini yangilang va tekshiring.',
    notRequested: 'TV signali yuborilmadi',
    alreadyOnline: 'TV ilovasi onlayn; kutib olish ekrani yangilanadi',
    notCheckedIn: 'Faol check-in topilmadi; signal yuborilmadi',
    noPairedTv: 'Bu xonaga TV ilovasi biriktirilmagan',
    gatewayNotConfigured: 'Hotel TV gateway sozlanmagan',
    signalSent: 'Uyg‘otish signali yuborildi; TV yoqqani tasdiqlanmadi',
    deviceNotConfigured: 'Gateway’da bu TV uchun MAC manzil yo‘q',
    deviceUnreachable: 'Gateway TV’ga signal yubora olmadi',
    gatewayUnavailable: 'Hotel gateway javob bermadi',
    wakeFailed: 'TV signalining holatini olib bo‘lmadi',
  },
  ru: {
    eyebrow: 'Групповое размещение',
    title: 'Заселить нескольких гостей',
    description:
      'Заселите гостей одним подтверждением и при необходимости отправьте сигнал пробуждения телевизорам.',
    guests: (count: number) => `Гостей: ${count} / ${BULK_CHECK_IN_MAX_ROWS}`,
    room: 'Номер',
    chooseRoom: 'Выберите номер',
    guestName: 'Имя гостя',
    guestPlaceholder: 'Полное имя гостя',
    stayDays: 'Дней',
    rowStatus: 'Статус',
    ready: 'Готов к заезду',
    needsDetails: 'Заполните данные',
    addGuest: 'Добавить строку гостя',
    removeGuest: 'Удалить строку',
    wake: 'Отправить сигнал пробуждения телевизорам',
    wakeHint: 'Заезд сохранится, даже если телевизор не ответит.',
    statusLegend:
      'Сигнал пробуждения пытается включить телевизор, но не подтверждает, что он действительно включился.',
    submit: (count: number) => `Заселить гостей: ${count}`,
    submitting: 'Выполняется заезд…',
    cancel: 'Отмена',
    close: 'Закрыть',
    noRooms: 'Свободных номеров сейчас нет.',
    duplicate: 'Выберите отдельный номер для каждого гостя.',
    invalid: 'Для каждой строки укажите имя, номер и срок от 1 до 365 дней.',
    tooMany: 'За один раз можно заселить не более 30 гостей.',
    requestFailed:
      'Не удалось подтвердить результат. Список номеров обновлён; проверьте занятость перед повторной отправкой.',
    resultTitle: 'Результаты группового заезда',
    resultSummary: (assigned: number, failed: number) =>
      `Заселено: ${assigned} · Не выполнено: ${failed}`,
    assigned: 'Заезд выполнен',
    failed: 'Заезд не выполнен',
    assignmentConflict: 'Номер уже занят. Выберите другой номер.',
    assignmentFailed: 'Заезд не выполнен. Обновите номер и проверьте ещё раз.',
    notRequested: 'Сигнал телевизору не отправлялся',
    alreadyOnline: 'Приложение ТВ в сети; экран приветствия обновится',
    notCheckedIn: 'Активный заезд не найден; сигнал не отправлен',
    noPairedTv: 'Приложение ТВ не привязано к этому номеру',
    gatewayNotConfigured: 'Шлюз управления ТВ в отеле не настроен',
    signalSent: 'Сигнал отправлен; включение ТВ ещё не подтверждено',
    deviceNotConfigured: 'Для этого ТВ не настроен MAC-адрес шлюза',
    deviceUnreachable: 'Шлюз не смог отправить сигнал ТВ',
    gatewayUnavailable: 'Шлюз отеля не ответил',
    wakeFailed: 'Не удалось получить статус сигнала ТВ',
  },
  en: {
    eyebrow: 'Group arrival',
    title: 'Group check-in',
    description:
      'Check in guests to their rooms in one step and optionally send a wake signal to the room TVs.',
    guests: (count: number) => `Guests: ${count} / ${BULK_CHECK_IN_MAX_ROWS}`,
    room: 'Room',
    chooseRoom: 'Choose room',
    guestName: 'Guest name',
    guestPlaceholder: 'Guest full name',
    stayDays: 'Stay (days)',
    rowStatus: 'Status',
    ready: 'Ready to check in',
    needsDetails: 'Complete guest details',
    addGuest: 'Add guest row',
    removeGuest: 'Remove row',
    wake: 'Send wake signal to room TVs',
    wakeHint: 'Guest check-in stays saved if a TV signal fails.',
    statusLegend:
      'A wake signal attempts to turn on the TV. It does not confirm that the TV powered on.',
    submit: (count: number) => `Check in ${count} guests`,
    submitting: 'Checking in…',
    cancel: 'Cancel',
    close: 'Close',
    noRooms: 'There are no vacant rooms right now.',
    duplicate: 'Choose a different room for each guest.',
    invalid: 'Enter a name, room, and stay of 1–365 days for every row.',
    tooMany: 'Check in up to 30 guests at a time.',
    requestFailed:
      'The result could not be confirmed. The room board was refreshed; check room status before resubmitting.',
    resultTitle: 'Group check-in results',
    resultSummary: (assigned: number, failed: number) =>
      `${assigned} checked in · ${failed} not completed`,
    assigned: 'Checked in',
    failed: 'Check-in failed',
    assignmentConflict: 'The room became occupied. Choose another room.',
    assignmentFailed: 'Check-in failed. Refresh the room and try again.',
    notRequested: 'No TV wake signal sent',
    alreadyOnline: 'TV app is online; its welcome screen will refresh',
    notCheckedIn: 'No active check-in; signal not sent',
    noPairedTv: 'No TV app is paired to this room',
    gatewayNotConfigured: 'Hotel TV gateway is not configured',
    signalSent: 'Wake signal sent; TV power is not confirmed',
    deviceNotConfigured: 'No MAC address is configured for this TV',
    deviceUnreachable: 'Gateway could not send a signal to the TV',
    gatewayUnavailable: 'Hotel gateway did not respond',
    wakeFailed: 'Could not retrieve the TV signal status',
  },
} as const;

function createDraft(): BulkCheckInDraft {
  return { id: globalThis.crypto.randomUUID(), guestName: '', roomId: '', stayDays: '1' };
}

function validationMessage(
  error: BulkCheckInValidationError,
  copy: (typeof COPY)[Language],
): string {
  if (error === 'DUPLICATE_ROOM') return copy.duplicate;
  if (error === 'TOO_MANY_GUESTS') return copy.tooMany;
  return copy.invalid;
}

function wakeMessage(status: CheckInResultRow['wake'], copy: (typeof COPY)[Language]): string {
  if (status === 'NOT_REQUESTED') return copy.notRequested;
  if (status === 'REQUEST_FAILED') return copy.wakeFailed;
  const messages: Record<TvWakeStatus, string> = {
    ALREADY_ONLINE: copy.alreadyOnline,
    NOT_CHECKED_IN: copy.notCheckedIn,
    NO_PAIRED_TV: copy.noPairedTv,
    GATEWAY_NOT_CONFIGURED: copy.gatewayNotConfigured,
    WAKE_SIGNAL_SENT: copy.signalSent,
    DEVICE_NOT_CONFIGURED: copy.deviceNotConfigured,
    DEVICE_UNREACHABLE: copy.deviceUnreachable,
    GATEWAY_UNAVAILABLE: copy.gatewayUnavailable,
  };
  return messages[status];
}

export function BulkCheckInSheet({ language, rooms, onClose, onComplete }: BulkCheckInSheetProps) {
  const copy = COPY[language];
  const closeButton = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  const submittingRef = useRef(false);
  const vacantRooms = useMemo(() => rooms.filter((room) => room.status === 'VACANT'), [rooms]);
  const roomById = useMemo(() => new Map(rooms.map((room) => [room.id, room])), [rooms]);
  const [rows, setRows] = useState<BulkCheckInDraft[]>(() => [createDraft()]);
  const [wakeTvs, setWakeTvs] = useState(true);
  const [validationError, setValidationError] = useState('');
  const [requestError, setRequestError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [results, setResults] = useState<CheckInResultRow[] | null>(null);
  const selectedRoomIds = useMemo(() => new Set(rows.map((row) => row.roomId)), [rows]);
  const canSubmit = !submitting && vacantRooms.length > 0;
  const assignedCount = results?.filter((result) => result.assignment === 'ASSIGNED').length ?? 0;
  const failedCount = results === null ? 0 : results.length - assignedCount;

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    const previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    document.body.style.overflow = 'hidden';
    closeButton.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !submittingRef.current) onCloseRef.current();
      if (event.key !== 'Tab') return;
      const dialog = closeButton.current?.closest<HTMLElement>('[role="dialog"]');
      const focusable = dialog?.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
      if (focusable === undefined || focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', onKeyDown);
      previousFocus?.focus();
    };
  }, []);

  function updateRow(id: string, changes: Partial<BulkCheckInDraft>) {
    setRows((current) => current.map((row) => (row.id === id ? { ...row, ...changes } : row)));
    setValidationError('');
  }

  function addRow() {
    if (rows.length >= BULK_CHECK_IN_MAX_ROWS || rows.length >= vacantRooms.length) return;
    setRows((current) => [...current, createDraft()]);
  }

  async function submit() {
    const validation = validateBulkCheckInRows(rows);
    if (validation !== null) {
      setValidationError(validationMessage(validation, copy));
      return;
    }

    setSubmitting(true);
    submittingRef.current = true;
    setValidationError('');
    setRequestError('');
    try {
      const response = await managementApi.bulkAssignGuests(
        rows.map((row) => ({
          clientRowId: row.id,
          roomId: row.roomId,
          guestName: row.guestName.trim(),
          stayDays: Number(row.stayDays),
        })),
      );
      onComplete();

      const successful = response.items.filter(
        (item): item is Extract<BulkGuestAssignmentItem, { status: 'ASSIGNED' }> =>
          item.status === 'ASSIGNED',
      );
      let wakeByRoomId = new Map<string, TvWakeStatus>();
      let wakeRequestFailed = false;
      if (wakeTvs && successful.length > 0) {
        try {
          const wake = await managementApi.wakeTvRooms(
            globalThis.crypto.randomUUID(),
            successful.map((item) => item.roomId),
          );
          wakeByRoomId = new Map(wake.items.map((item) => [item.roomId, item.status]));
        } catch {
          wakeRequestFailed = true;
        }
      }

      setResults(
        response.items.map((item) => {
          const row = rows.find((candidate) => candidate.id === item.clientRowId);
          if (item.status === 'FAILED') {
            return {
              clientRowId: item.clientRowId,
              roomNumber: roomById.get(item.roomId)?.number ?? '—',
              guestName: row?.guestName.trim() ?? '',
              assignment: 'FAILED' as const,
              assignmentErrorCode: item.error.code,
              wake: 'NOT_REQUESTED' as const,
            };
          }
          return {
            clientRowId: item.clientRowId,
            roomNumber: item.assignment.room.number,
            guestName: item.assignment.guestName,
            assignment: 'ASSIGNED' as const,
            wake: wakeTvs
              ? wakeRequestFailed
                ? ('REQUEST_FAILED' as const)
                : (wakeByRoomId.get(item.roomId) ?? 'REQUEST_FAILED')
              : ('NOT_REQUESTED' as const),
          };
        }),
      );
    } catch {
      onComplete();
      setRequestError(copy.requestFailed);
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  return createPortal(
    <div
      className="bulk-checkin-overlay"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !submitting) onClose();
      }}
    >
      <section
        aria-labelledby="bulk-checkin-title"
        aria-modal="true"
        className="bulk-checkin-dialog"
        role="dialog"
      >
        <header className="bulk-checkin-header">
          <span aria-hidden="true" className="bulk-checkin-icon">
            <svg fill="none" viewBox="0 0 24 24">
              <path
                d="M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm6-1a2.5 2.5 0 1 0 0-5M3.5 19v-1.4A4.6 4.6 0 0 1 8.1 13h1.8a4.6 4.6 0 0 1 4.6 4.6V19h-11Zm12-5.4a4.5 4.5 0 0 1 5 4.4v1h-3.9"
                stroke="currentColor"
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth="1.8"
              />
            </svg>
          </span>
          <div className="bulk-checkin-header__copy">
            <p className="admin-eyebrow">{copy.eyebrow}</p>
            <h2 id="bulk-checkin-title">{results === null ? copy.title : copy.resultTitle}</h2>
            <p>{copy.description}</p>
          </div>
          <button
            ref={closeButton}
            aria-label={copy.close}
            className="bulk-checkin-close"
            disabled={submitting}
            onClick={onClose}
            type="button"
          >
            ×
          </button>
        </header>

        {results === null ? (
          <>
            <div className="bulk-checkin-body">
              <p className="bulk-checkin-guests">{copy.guests(rows.length)}</p>
              {vacantRooms.length === 0 ? (
                <p className="bulk-checkin-message is-error" role="status">
                  {copy.noRooms}
                </p>
              ) : (
                <div className="bulk-checkin-table-wrap">
                  <table className="bulk-checkin-table">
                    <caption className="sr-only">{copy.title}</caption>
                    <thead>
                      <tr>
                        <th scope="col">{copy.room}</th>
                        <th scope="col">{copy.guestName}</th>
                        <th scope="col">{copy.stayDays}</th>
                        <th scope="col">{copy.rowStatus}</th>
                        <th scope="col">
                          <span className="sr-only">{copy.removeGuest}</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((row) => (
                        <tr key={row.id}>
                          <td>
                            <select
                              aria-label={`${copy.room}, ${row.guestName || copy.guestName}`}
                              onChange={(event) =>
                                updateRow(row.id, { roomId: event.target.value })
                              }
                              value={row.roomId}
                            >
                              <option value="">{copy.chooseRoom}</option>
                              {vacantRooms.map((room) => (
                                <option
                                  disabled={selectedRoomIds.has(room.id) && room.id !== row.roomId}
                                  key={room.id}
                                  value={room.id}
                                >
                                  {room.number}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td>
                            <input
                              aria-label={`${copy.guestName}, ${row.roomId ? (roomById.get(row.roomId)?.number ?? '') : ''}`}
                              autoComplete="off"
                              maxLength={200}
                              onChange={(event) =>
                                updateRow(row.id, { guestName: event.target.value })
                              }
                              placeholder={copy.guestPlaceholder}
                              value={row.guestName}
                            />
                          </td>
                          <td>
                            <input
                              aria-label={`${copy.stayDays}, ${row.guestName || copy.guestName}`}
                              max={365}
                              min={1}
                              onChange={(event) =>
                                updateRow(row.id, { stayDays: event.target.value })
                              }
                              type="number"
                              value={row.stayDays}
                            />
                          </td>
                          <td>
                            <span
                              className={
                                row.guestName.trim().length > 0 &&
                                row.roomId.length > 0 &&
                                Number.isInteger(Number(row.stayDays)) &&
                                Number(row.stayDays) >= 1 &&
                                Number(row.stayDays) <= 365
                                  ? 'bulk-checkin-ready'
                                  : 'bulk-checkin-incomplete'
                              }
                            >
                              {row.guestName.trim().length > 0 &&
                              row.roomId.length > 0 &&
                              Number.isInteger(Number(row.stayDays)) &&
                              Number(row.stayDays) >= 1 &&
                              Number(row.stayDays) <= 365
                                ? `✓ ${copy.ready}`
                                : copy.needsDetails}
                            </span>
                          </td>
                          <td>
                            <button
                              aria-label={`${copy.removeGuest}, ${row.guestName || copy.guestName}`}
                              className="bulk-checkin-remove"
                              disabled={rows.length === 1 || submitting}
                              onClick={() =>
                                setRows((current) => current.filter((item) => item.id !== row.id))
                              }
                              type="button"
                            >
                              ×
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {validationError.length > 0 && (
                <p className="bulk-checkin-message is-error" role="alert">
                  {validationError}
                </p>
              )}
              {requestError.length > 0 && (
                <p className="bulk-checkin-message is-error" role="alert">
                  {requestError}
                </p>
              )}

              <button
                className="bulk-checkin-add"
                disabled={
                  rows.length >= BULK_CHECK_IN_MAX_ROWS ||
                  rows.length >= vacantRooms.length ||
                  submitting
                }
                onClick={addRow}
                type="button"
              >
                <span aria-hidden="true">＋</span>
                {copy.addGuest}
              </button>

              <label className="bulk-checkin-wake-option">
                <input
                  checked={wakeTvs}
                  disabled={submitting}
                  onChange={(event) => setWakeTvs(event.target.checked)}
                  type="checkbox"
                />
                <span>
                  <strong>{copy.wake}</strong>
                  <small>{copy.wakeHint}</small>
                </span>
              </label>
              <p className="bulk-checkin-status-legend" role="note">
                <span aria-hidden="true">ⓘ</span>
                <span>
                  <strong>{copy.rowStatus}:</strong> {copy.statusLegend}
                </span>
              </p>
            </div>
            <footer className="bulk-checkin-footer">
              <span className="bulk-checkin-count">{copy.guests(rows.length)}</span>
              <div>
                <button
                  className="admin-button admin-button--quiet"
                  disabled={submitting}
                  onClick={onClose}
                  type="button"
                >
                  {copy.cancel}
                </button>
                <button
                  className="admin-button admin-button--primary"
                  disabled={!canSubmit}
                  onClick={() => void submit()}
                  type="button"
                >
                  {submitting ? copy.submitting : copy.submit(rows.length)}
                </button>
              </div>
            </footer>
          </>
        ) : (
          <>
            <div className="bulk-checkin-body bulk-checkin-results">
              <p className="bulk-checkin-result-summary" role="status">
                {copy.resultSummary(assignedCount, failedCount)}
              </p>
              <ul>
                {results.map((result) => (
                  <li
                    className={`bulk-checkin-result is-${result.assignment.toLowerCase()}`}
                    key={result.clientRowId}
                  >
                    <div className="bulk-checkin-result__guest">
                      <strong>{result.roomNumber}</strong>
                      <span>{result.guestName}</span>
                    </div>
                    <div className="bulk-checkin-result__status">
                      <span>{result.assignment === 'ASSIGNED' ? copy.assigned : copy.failed}</span>
                      <small>
                        {result.assignment === 'FAILED'
                          ? result.assignmentErrorCode === 'ROOM_ASSIGNMENT_CONFLICT'
                            ? copy.assignmentConflict
                            : copy.assignmentFailed
                          : wakeMessage(result.wake, copy)}
                      </small>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
            <footer className="bulk-checkin-footer">
              <span className="bulk-checkin-count">
                {copy.resultSummary(assignedCount, failedCount)}
              </span>
              <button
                className="admin-button admin-button--primary"
                onClick={onClose}
                type="button"
              >
                {copy.close}
              </button>
            </footer>
          </>
        )}
      </section>
    </div>,
    document.body,
  );
}
