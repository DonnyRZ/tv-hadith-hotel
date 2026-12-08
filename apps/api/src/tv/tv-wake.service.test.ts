import { ConfigService } from '@nestjs/config';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ReceptionistRepository } from '../receptionist/receptionist.repository';
import type { TvDeviceRepository } from './tv-device.repository';
import { TvPresenceRegistry } from './tv-presence.registry';
import { TvWakeService } from './tv-wake.service';

const ROOM_ID = '0d3f09d6-9177-50fc-bc7a-24c77495a19b';
const DEVICE_ID = '5ed1ed12-578f-423b-b0e0-4a986b969390';
const OPERATION_ID = '804f452d-278d-4683-961a-1dc42d13d8c4';
const TOKEN = 'tv-wake-test-secret-that-is-at-least-thirty-two-chars';
const guestAssignment = {
  id: '6001e403-c17c-4dc9-81cf-2b552f234b13',
  room: { id: ROOM_ID, number: '201' },
  guestName: 'Private Guest Name',
  stayDays: 2,
  status: 'ACTIVE',
  assignedAt: '2026-12-08T00:00:00.000Z',
  updatedAt: '2026-12-08T00:00:00.000Z',
  checkedOutAt: null,
  assignedBy: { id: 'staff-1', displayName: 'Receptionist', role: 'RECEPTIONIST' },
};
const tvDevice = {
  id: DEVICE_ID,
  status: 'CLAIMED',
  room: { id: ROOM_ID, number: '201' },
};

function makeService(presence = new TvPresenceRegistry()) {
  const tvRepository = {
    list: vi.fn().mockResolvedValue({ items: [tvDevice], total: 1 }),
  } as unknown as TvDeviceRepository;
  const receptionistRepository = {
    findActiveAssignmentByRoomId: vi.fn().mockResolvedValue(guestAssignment),
  } as unknown as ReceptionistRepository;
  const config = new ConfigService({
    TV_WAKE_GATEWAY_URL: 'http://10.0.0.8:4319/v1/tv/wake',
    TV_WAKE_GATEWAY_TOKEN: TOKEN,
  });
  return new TvWakeService(tvRepository, receptionistRepository, config, presence);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('TvWakeService', () => {
  it('sends only room and device metadata and reports packet status without guest PII', async () => {
    const service = makeService();
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue({
      ok: true,
      json: async () => ({ items: [{ roomId: ROOM_ID, status: 'PACKET_SENT' }] }),
    } as Response);
    vi.stubGlobal('fetch', fetchMock);

    const result = await service.wakeRooms(OPERATION_ID, [ROOM_ID]);

    expect(result.items).toEqual([
      {
        roomId: ROOM_ID,
        roomNumber: '201',
        deviceId: DEVICE_ID,
        status: 'WAKE_SIGNAL_SENT',
      },
    ]);
    const call = fetchMock.mock.calls[0];
    expect(call).toBeDefined();
    if (call === undefined) return;
    expect(String(call[0])).toBe('http://10.0.0.8:4319/v1/tv/wake');
    expect(call[1]?.headers).toMatchObject({ authorization: `Bearer ${TOKEN}` });
    const body = JSON.parse(String(call[1]?.body)) as Record<string, unknown>;
    expect(body).toEqual({
      operationId: OPERATION_ID,
      rooms: [{ roomId: ROOM_ID, roomNumber: '201', deviceId: DEVICE_ID }],
    });
    expect(JSON.stringify(body)).not.toContain('Private Guest Name');
  });

  it('skips the gateway when the paired TV app is already connected', async () => {
    const presence = new TvPresenceRegistry();
    presence.connect(DEVICE_ID, 'socket-1');
    const service = makeService(presence);
    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetchMock);

    const result = await service.wakeRooms(OPERATION_ID, [ROOM_ID]);

    expect(result.items[0]?.status).toBe('ALREADY_ONLINE');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
