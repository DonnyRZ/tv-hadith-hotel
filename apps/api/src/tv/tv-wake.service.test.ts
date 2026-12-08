import { ConfigService } from '@nestjs/config';
import { describe, expect, it, vi } from 'vitest';

import type { ReceptionistRepository } from '../receptionist/receptionist.repository';
import type { TvDeviceRepository } from './tv-device.repository';
import { TvPresenceRegistry } from './tv-presence.registry';
import type { TvWakeGatewayRelay } from './tv-wake-gateway-relay';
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

function makeService(
  presence = new TvPresenceRegistry(),
  relay = {
    dispatch: vi.fn().mockResolvedValue([{ roomId: ROOM_ID, status: 'PACKET_SENT' }]),
  },
) {
  const tvRepository = {
    list: vi.fn().mockResolvedValue({ items: [tvDevice], total: 1 }),
  } as unknown as TvDeviceRepository;
  const receptionistRepository = {
    findActiveAssignmentByRoomId: vi.fn().mockResolvedValue(guestAssignment),
  } as unknown as ReceptionistRepository;
  const config = new ConfigService({
    TV_WAKE_GATEWAY_TOKEN: TOKEN,
  });
  return {
    service: new TvWakeService(
      tvRepository,
      receptionistRepository,
      config,
      presence,
      relay as unknown as TvWakeGatewayRelay,
    ),
    relay,
  };
}

describe('TvWakeService', () => {
  it('sends only room and device metadata and reports packet status without guest PII', async () => {
    const { service, relay } = makeService();

    const result = await service.wakeRooms(OPERATION_ID, [ROOM_ID]);

    expect(result.items).toEqual([
      {
        roomId: ROOM_ID,
        roomNumber: '201',
        deviceId: DEVICE_ID,
        status: 'WAKE_SIGNAL_SENT',
      },
    ]);
    expect(relay.dispatch).toHaveBeenCalledWith({
      operationId: OPERATION_ID,
      rooms: [{ roomId: ROOM_ID, roomNumber: '201', deviceId: DEVICE_ID }],
    });
  });

  it('skips the gateway when the paired TV app is already connected', async () => {
    const presence = new TvPresenceRegistry();
    presence.connect(DEVICE_ID, 'socket-1');
    const { service, relay } = makeService(presence);

    const result = await service.wakeRooms(OPERATION_ID, [ROOM_ID]);

    expect(result.items[0]?.status).toBe('ALREADY_ONLINE');
    expect(relay.dispatch).not.toHaveBeenCalled();
  });
});
