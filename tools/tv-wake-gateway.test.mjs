import { Buffer } from 'node:buffer';

import { describe, expect, it, vi } from 'vitest';

import {
  createMagicPacket,
  executeWakeCommand,
  normalizeApiBaseUrl,
  normalizeMacAddress,
  parseRoomMacMap,
  runWakeGatewayAgent,
} from './tv-wake-gateway.mjs';

const TOKEN = 'a-test-token-with-more-than-thirty-two-characters';
const OPERATION_ID = '1e6765c4-40f6-4c27-92c0-15c42ae433ef';
const ROOM_ID = 'ea89d53c-6bd9-4a3d-a0ee-3d0a32a74582';
const ROOM_2_ID = '8058eef2-7313-42e0-b801-740f043919dc';
const API_BASE_URL = 'https://staff.example.test/api/v1';
const ROOM_MAP = parseRoomMacMap(
  '{"201":{"macAddress":"aa:bb:cc:dd:ee:ff","broadcastAddress":"192.168.20.255"}}',
);

function jsonResponse(body, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

describe('TV wake gateway agent', () => {
  it('builds a 102-byte Wake-on-LAN magic packet', () => {
    expect(normalizeMacAddress('AA:BB:CC:DD:EE:FF')).toBe('aabbccddeeff');
    const packet = createMagicPacket('AA:BB:CC:DD:EE:FF');
    expect(packet).toHaveLength(102);
    expect(packet.subarray(0, 6)).toEqual(Buffer.alloc(6, 0xff));
    expect(packet.subarray(6, 12)).toEqual(Buffer.from('aabbccddeeff', 'hex'));
    expect(() => createMagicPacket('not-a-mac')).toThrow('invalid');
  });

  it('requires HTTPS for the outbound API connection', () => {
    expect(normalizeApiBaseUrl('https://staff.example.test/api/v1/')).toBe(API_BASE_URL);
    expect(normalizeApiBaseUrl('http://127.0.0.1:3000/api/v1')).toBe(
      'http://127.0.0.1:3000/api/v1',
    );
    expect(() => normalizeApiBaseUrl('http://staff.example.test/api/v1')).toThrow('HTTPS');
    expect(() => normalizeApiBaseUrl('https://user:pass@staff.example.test/api/v1')).toThrow(
      'HTTPS',
    );
  });

  it('sends local packets per room and returns status without guest details', async () => {
    const sendPacket = vi.fn(async () => undefined);
    const command = {
      operationId: OPERATION_ID,
      rooms: [
        { roomId: ROOM_ID, roomNumber: '201', deviceId: 'device-1' },
        { roomId: ROOM_2_ID, roomNumber: '202', deviceId: 'device-2' },
      ],
    };

    const items = await executeWakeCommand(command, ROOM_MAP, sendPacket, 9);

    expect(items).toEqual([
      { roomId: ROOM_ID, status: 'PACKET_SENT' },
      { roomId: ROOM_2_ID, status: 'NO_MAC_CONFIGURED' },
    ]);
    expect(sendPacket).toHaveBeenCalledOnce();
    expect(sendPacket).toHaveBeenCalledWith('aabbccddeeff', {
      broadcastAddress: '192.168.20.255',
      port: 9,
    });
    expect(JSON.stringify(command)).not.toContain('guestName');
  });

  it('polls the public API over HTTPS, sends WOL locally, then reports per-room status', async () => {
    const controller = new globalThis.AbortController();
    const sendPacket = vi.fn(async () => undefined);
    let pollCount = 0;
    const fetchImpl = vi.fn(async (input, init = {}) => {
      const url = String(input);
      expect(init.headers?.authorization).toBe(`Bearer ${TOKEN}`);
      if (url.endsWith('/internal/tv-wake-gateway/commands/next')) {
        pollCount += 1;
        if (pollCount === 1) {
          expect(init.method).toBeUndefined();
          return jsonResponse({
            command: {
              operationId: OPERATION_ID,
              rooms: [
                { roomId: ROOM_ID, roomNumber: '201', deviceId: 'device-1' },
                { roomId: ROOM_2_ID, roomNumber: '202', deviceId: 'device-2' },
              ],
            },
          });
        }
        controller.abort();
        return jsonResponse({ command: null });
      }
      return jsonResponse({ accepted: true });
    });

    await runWakeGatewayAgent({
      apiBaseUrl: API_BASE_URL,
      token: TOKEN,
      roomMacs: ROOM_MAP,
      sendPacket,
      fetchImpl,
      signal: controller.signal,
      onError: vi.fn(),
    });

    expect(sendPacket).toHaveBeenCalledOnce();
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    const reportCall = fetchImpl.mock.calls[1];
    expect(String(reportCall?.[0])).toBe(
      `${API_BASE_URL}/internal/tv-wake-gateway/operations/${OPERATION_ID}/results`,
    );
    expect(reportCall?.[1]?.method).toBe('POST');
    expect(JSON.parse(String(reportCall?.[1]?.body))).toEqual({
      items: [
        { roomId: ROOM_ID, status: 'PACKET_SENT' },
        { roomId: ROOM_2_ID, status: 'NO_MAC_CONFIGURED' },
      ],
    });
  });
});
