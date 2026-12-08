import { describe, expect, it } from 'vitest';

import { TvWakeGatewayRelay } from './tv-wake-gateway-relay';

const OPERATION_ID = '804f452d-278d-4683-961a-1dc42d13d8c4';
const ROOM_ID = '0d3f09d6-9177-50fc-bc7a-24c77495a19b';
const ROOM_2_ID = '6f8091fb-8d19-4530-ab33-90631b527e9d';

describe('TV wake gateway relay', () => {
  it('delivers queued commands and accepts only a complete matching room result', async () => {
    const relay = new TvWakeGatewayRelay();
    const command = {
      operationId: OPERATION_ID,
      rooms: [
        { roomId: ROOM_ID, roomNumber: '201', deviceId: 'device-1' },
        { roomId: ROOM_2_ID, roomNumber: '202', deviceId: 'device-2' },
      ],
    };
    const resultPromise = relay.dispatch(command);

    await expect(relay.claimNext()).resolves.toEqual(command);
    expect(
      relay.complete({
        operationId: OPERATION_ID,
        items: [
          { roomId: ROOM_ID, status: 'PACKET_SENT' },
          { roomId: '8058eef2-7313-42e0-b801-740f043919dc', status: 'UNREACHABLE' },
        ],
      }),
    ).toBe(false);
    expect(
      relay.complete({
        operationId: OPERATION_ID,
        items: [
          { roomId: ROOM_ID, status: 'PACKET_SENT' },
          { roomId: ROOM_2_ID, status: 'NO_MAC_CONFIGURED' },
        ],
      }),
    ).toBe(true);
    await expect(resultPromise).resolves.toEqual([
      { roomId: ROOM_ID, status: 'PACKET_SENT' },
      { roomId: ROOM_2_ID, status: 'NO_MAC_CONFIGURED' },
    ]);
  });

  it('releases an idle long poll when the gateway connection closes', async () => {
    const relay = new TvWakeGatewayRelay();
    const controller = new AbortController();
    const waiting = relay.claimNext(controller.signal);

    controller.abort();

    await expect(waiting).resolves.toBeNull();
  });
});
