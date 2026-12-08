import { once } from 'node:events';
import { Buffer } from 'node:buffer';

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  createMagicPacket,
  createWakeGatewayServer,
  normalizeMacAddress,
  parseRoomMacMap,
  startWakeGateway,
} from './tv-wake-gateway.mjs';

const TOKEN = 'a-test-token-with-more-than-thirty-two-characters';
const OPERATION_ID = '1e6765c4-40f6-4c27-92c0-15c42ae433ef';
const ROOM_ID = 'ea89d53c-6bd9-4a3d-a0ee-3d0a32a74582';
const listeners = [];

async function listen(server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  listeners.push(server);
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('Server did not bind TCP.');
  return `http://127.0.0.1:${address.port}/v1/tv/wake`;
}

afterEach(async () => {
  await Promise.all(
    listeners
      .splice(0)
      .map(
        (server) =>
          new Promise((resolve, reject) =>
            server.close((error) => (error ? reject(error) : resolve())),
          ),
      ),
  );
});

describe('TV wake gateway', () => {
  it('builds a 102-byte Wake-on-LAN magic packet', () => {
    expect(normalizeMacAddress('AA:BB:CC:DD:EE:FF')).toBe('aabbccddeeff');
    const packet = createMagicPacket('AA:BB:CC:DD:EE:FF');
    expect(packet).toHaveLength(102);
    expect(packet.subarray(0, 6)).toEqual(Buffer.alloc(6, 0xff));
    expect(packet.subarray(6, 12)).toEqual(Buffer.from('aabbccddeeff', 'hex'));
    expect(() => createMagicPacket('not-a-mac')).toThrow('invalid');
  });

  it('refuses public and wildcard bind addresses', () => {
    expect(() =>
      startWakeGateway({
        TV_WAKE_GATEWAY_TOKEN: TOKEN,
        TV_WAKE_ROOM_MACS: '{}',
        TV_WAKE_GATEWAY_BIND_ADDRESS: '0.0.0.0',
      }),
    ).toThrow('private IPv4/IPv6');
  });

  it('authenticates and reports per-room send outcomes without claiming TV power', async () => {
    const sendPacket = vi.fn(async () => undefined);
    const server = createWakeGatewayServer({
      token: TOKEN,
      roomMacs: parseRoomMacMap('{"201":{"macAddress":"aa:bb:cc:dd:ee:ff"}}'),
      sendPacket,
    });
    const endpoint = await listen(server);
    const requestBody = {
      operationId: OPERATION_ID,
      rooms: [
        { roomId: ROOM_ID, roomNumber: '201', deviceId: 'device-id' },
        {
          roomId: '8058eef2-7313-42e0-b801-740f043919dc',
          roomNumber: '202',
          deviceId: 'device-id-2',
        },
      ],
    };

    const unauthorized = await globalThis.fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer wrong' },
      body: JSON.stringify(requestBody),
    });
    expect(unauthorized.status).toBe(401);
    expect(sendPacket).not.toHaveBeenCalled();

    const response = await globalThis.fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify(requestBody),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      operationId: OPERATION_ID,
      items: [
        { roomId: ROOM_ID, status: 'PACKET_SENT' },
        { roomId: '8058eef2-7313-42e0-b801-740f043919dc', status: 'NO_MAC_CONFIGURED' },
      ],
    });
    expect(sendPacket).toHaveBeenCalledOnce();
  });
});
