import { Buffer } from 'node:buffer';
import { createSocket } from 'node:dgram';
import { isIPv4 } from 'node:net';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const MAX_ROOMS_PER_WAKE = 30;
const DEFAULT_UDP_PORT = 9;
const DEFAULT_BROADCAST_ADDRESS = '255.255.255.255';
const DEFAULT_RETRY_DELAY_MS = 1_000;
const MAX_RETRY_DELAY_MS = 30_000;
const POLL_REQUEST_TIMEOUT_MS = 30_000;

export function normalizeMacAddress(value) {
  if (typeof value !== 'string') throw new TypeError('TV MAC address must be a string.');
  const normalized = value.replaceAll(':', '').replaceAll('-', '').trim().toLowerCase();
  if (!/^[0-9a-f]{12}$/u.test(normalized)) throw new TypeError('TV MAC address is invalid.');
  return normalized;
}

export function createMagicPacket(macAddress) {
  const mac = Buffer.from(normalizeMacAddress(macAddress), 'hex');
  const packet = Buffer.alloc(6 + 16 * mac.length, 0xff);
  for (let offset = 6; offset < packet.length; offset += mac.length) mac.copy(packet, offset);
  return packet;
}

export function parseRoomMacMap(value) {
  const parsed = JSON.parse(value);
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new TypeError('TV_WAKE_ROOM_MACS must be a JSON object keyed by room number.');
  }

  const entries = Object.entries(parsed).map(([roomNumber, raw]) => {
    if (!/^\d{1,12}$/u.test(roomNumber)) throw new TypeError('Room numbers must be numeric.');
    const target = typeof raw === 'string' ? { macAddress: raw } : raw;
    if (target === null || typeof target !== 'object' || typeof target.macAddress !== 'string') {
      throw new TypeError(`TV_WAKE_ROOM_MACS entry for room ${roomNumber} is invalid.`);
    }
    const broadcastAddress = target.broadcastAddress ?? DEFAULT_BROADCAST_ADDRESS;
    if (typeof broadcastAddress !== 'string' || !isIPv4(broadcastAddress)) {
      throw new TypeError(`TV_WAKE_ROOM_MACS broadcast address for room ${roomNumber} is invalid.`);
    }
    return [roomNumber, { macAddress: normalizeMacAddress(target.macAddress), broadcastAddress }];
  });
  return new Map(entries);
}

export function normalizeApiBaseUrl(value) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error('TV_WAKE_API_URL is required.');
  }
  const endpoint = new globalThis.URL(value.trim());
  const loopback =
    endpoint.hostname === 'localhost' ||
    endpoint.hostname === '127.0.0.1' ||
    endpoint.hostname === '[::1]';
  if (
    (endpoint.protocol !== 'https:' && !(endpoint.protocol === 'http:' && loopback)) ||
    endpoint.username.length > 0 ||
    endpoint.password.length > 0 ||
    endpoint.search.length > 0 ||
    endpoint.hash.length > 0
  ) {
    throw new Error('TV_WAKE_API_URL must use HTTPS, except for loopback development.');
  }
  return endpoint.href.replace(/\/+$/u, '');
}

export function sendWakeOnLan(
  macAddress,
  {
    broadcastAddress = DEFAULT_BROADCAST_ADDRESS,
    port = DEFAULT_UDP_PORT,
    socketFactory = createSocket,
  } = {},
) {
  const packet = createMagicPacket(macAddress);
  if (!isIPv4(broadcastAddress)) throw new TypeError('Wake broadcast address must be IPv4.');
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new TypeError('Wake UDP port is invalid.');
  }

  return new Promise((resolve, reject) => {
    const socket = socketFactory('udp4');
    socket.once('error', (error) => {
      socket.close();
      reject(error);
    });
    socket.bind(0, () => {
      socket.setBroadcast(true);
      socket.send(packet, port, broadcastAddress, (error) => {
        socket.close();
        if (error) reject(error);
        else resolve();
      });
    });
  });
}

export async function executeWakeCommand(
  command,
  roomMacs,
  sendPacket = sendWakeOnLan,
  udpPort = 9,
) {
  if (!isWakeCommand(command)) throw new TypeError('Wake command from API is invalid.');
  return Promise.all(
    command.rooms.map(async ({ roomId, roomNumber }) => {
      const target = roomMacs.get(roomNumber);
      if (target === undefined) return { roomId, status: 'NO_MAC_CONFIGURED' };
      try {
        await sendPacket(target.macAddress, {
          broadcastAddress: target.broadcastAddress,
          port: udpPort,
        });
        return { roomId, status: 'PACKET_SENT' };
      } catch {
        return { roomId, status: 'UNREACHABLE' };
      }
    }),
  );
}

export async function runWakeGatewayAgent({
  apiBaseUrl,
  token,
  roomMacs,
  udpPort = DEFAULT_UDP_PORT,
  sendPacket = sendWakeOnLan,
  fetchImpl = globalThis.fetch,
  signal,
  onError = (error) => {
    process.stderr.write(`TV wake gateway connection failed: ${errorMessage(error)}\n`);
  },
}) {
  const baseUrl = normalizeApiBaseUrl(apiBaseUrl);
  if (typeof token !== 'string' || token.length < 32) {
    throw new Error('TV_WAKE_GATEWAY_TOKEN must contain at least 32 characters.');
  }
  if (!Number.isInteger(udpPort) || udpPort < 1 || udpPort > 65535) {
    throw new Error('TV_WAKE_UDP_PORT must be a valid UDP port.');
  }
  if (typeof fetchImpl !== 'function') throw new TypeError('A fetch implementation is required.');

  const nextCommandUrl = `${baseUrl}/internal/tv-wake-gateway/commands/next`;
  let retryDelayMs = DEFAULT_RETRY_DELAY_MS;
  let pendingReport = null;

  while (signal?.aborted !== true) {
    try {
      if (pendingReport !== null) {
        const response = await fetchImpl(
          `${baseUrl}/internal/tv-wake-gateway/operations/${encodeURIComponent(pendingReport.operationId)}/results`,
          {
            method: 'POST',
            headers: {
              authorization: `Bearer ${token}`,
              'content-type': 'application/json',
            },
            body: JSON.stringify({ items: pendingReport.items }),
            signal: requestSignal(signal, POLL_REQUEST_TIMEOUT_MS),
          },
        );
        if (response.status === 409) {
          pendingReport = null;
          retryDelayMs = DEFAULT_RETRY_DELAY_MS;
          continue;
        }
        if (!response.ok) throw new Error(`API rejected wake result (${response.status}).`);
        pendingReport = null;
        retryDelayMs = DEFAULT_RETRY_DELAY_MS;
        continue;
      }

      const response = await fetchImpl(nextCommandUrl, {
        headers: { authorization: `Bearer ${token}` },
        signal: requestSignal(signal, POLL_REQUEST_TIMEOUT_MS),
      });
      if (!response.ok) throw new Error(`API rejected gateway poll (${response.status}).`);
      const body = await response.json();
      if (!isCommandResponse(body))
        throw new Error('API returned an invalid wake command response.');
      retryDelayMs = DEFAULT_RETRY_DELAY_MS;
      if (body.command === null) continue;

      const items = await executeWakeCommand(body.command, roomMacs, sendPacket, udpPort);
      pendingReport = { operationId: body.command.operationId, items };
    } catch (error) {
      if (signal?.aborted === true) break;
      onError(error);
      await delay(retryDelayMs, signal);
      retryDelayMs = Math.min(retryDelayMs * 2, MAX_RETRY_DELAY_MS);
    }
  }
}

export function startWakeGatewayAgent(env = process.env) {
  const apiBaseUrl = normalizeApiBaseUrl(env.TV_WAKE_API_URL ?? '');
  const token = env.TV_WAKE_GATEWAY_TOKEN ?? '';
  const roomMacs = parseRoomMacMap(env.TV_WAKE_ROOM_MACS ?? '{}');
  const udpPort = Number(env.TV_WAKE_UDP_PORT ?? DEFAULT_UDP_PORT);
  const controller = new globalThis.AbortController();
  const stop = () => controller.abort();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  return runWakeGatewayAgent({ apiBaseUrl, token, roomMacs, udpPort, signal: controller.signal });
}

function requestSignal(signal, timeoutMs) {
  const timeout = globalThis.AbortSignal.timeout(timeoutMs);
  return signal === undefined ? timeout : globalThis.AbortSignal.any([signal, timeout]);
}

function delay(ms, signal) {
  if (signal?.aborted === true) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = globalThis.setTimeout(done, ms);
    const onAbort = () => done();
    function done() {
      globalThis.clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function isCommandResponse(value) {
  return (
    value !== null &&
    typeof value === 'object' &&
    'command' in value &&
    (value.command === null || isWakeCommand(value.command))
  );
}

function isWakeCommand(value) {
  return (
    value !== null &&
    typeof value === 'object' &&
    'operationId' in value &&
    typeof value.operationId === 'string' &&
    /^[0-9a-f-]{36}$/iu.test(value.operationId) &&
    'rooms' in value &&
    Array.isArray(value.rooms) &&
    value.rooms.length > 0 &&
    value.rooms.length <= MAX_ROOMS_PER_WAKE &&
    value.rooms.every(
      (room) =>
        room !== null &&
        typeof room === 'object' &&
        'roomId' in room &&
        typeof room.roomId === 'string' &&
        /^[0-9a-f-]{36}$/iu.test(room.roomId) &&
        'roomNumber' in room &&
        typeof room.roomNumber === 'string' &&
        /^\d{1,12}$/u.test(room.roomNumber) &&
        'deviceId' in room &&
        typeof room.deviceId === 'string',
    ) &&
    new Set(value.rooms.map((room) => room.roomId)).size === value.rooms.length
  );
}

function errorMessage(error) {
  return error instanceof Error ? error.message : 'unknown error';
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    await startWakeGatewayAgent();
  } catch (error) {
    process.stderr.write(`${errorMessage(error)}\n`);
    process.exitCode = 1;
  }
}
