import { timingSafeEqual } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { createSocket } from 'node:dgram';
import { createServer } from 'node:http';
import { isIPv4, isIPv6 } from 'node:net';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const MAX_ROOMS_PER_WAKE = 30;
const MAX_REQUEST_BYTES = 32_768;
const DEFAULT_PORT = 4319;
const DEFAULT_UDP_PORT = 9;
const DEFAULT_BROADCAST_ADDRESS = '255.255.255.255';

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

export function createWakeGatewayServer({
  token,
  roomMacs,
  udpPort = DEFAULT_UDP_PORT,
  sendPacket = sendWakeOnLan,
}) {
  if (typeof token !== 'string' || token.length < 32) {
    throw new Error('TV_WAKE_GATEWAY_TOKEN must contain at least 32 characters.');
  }
  if (!Number.isInteger(udpPort) || udpPort < 1 || udpPort > 65535) {
    throw new Error('TV_WAKE_UDP_PORT must be a valid UDP port.');
  }

  return createServer(async (request, response) => {
    if (request.method !== 'POST' || request.url !== '/v1/tv/wake') {
      response.writeHead(404).end();
      return;
    }
    if (!authorized(request.headers.authorization, token)) {
      response.writeHead(401).end();
      return;
    }

    let body;
    try {
      body = await readJsonBody(request);
    } catch {
      response.writeHead(400).end();
      return;
    }
    if (!isWakeRequest(body)) {
      response.writeHead(400).end();
      return;
    }

    const items = await Promise.all(
      body.rooms.map(async ({ roomId, roomNumber }) => {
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

    response.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
    response.end(JSON.stringify({ operationId: body.operationId, items }));
  });
}

export function startWakeGateway(env = process.env) {
  const token = env.TV_WAKE_GATEWAY_TOKEN ?? '';
  const roomMacs = parseRoomMacMap(env.TV_WAKE_ROOM_MACS ?? '{}');
  const udpPort = Number(env.TV_WAKE_UDP_PORT ?? DEFAULT_UDP_PORT);
  const port = Number(env.TV_WAKE_GATEWAY_PORT ?? DEFAULT_PORT);
  const host = env.TV_WAKE_GATEWAY_BIND_ADDRESS ?? '127.0.0.1';
  if (!Number.isInteger(udpPort) || udpPort < 1 || udpPort > 65535) {
    throw new Error('TV_WAKE_UDP_PORT must be a valid UDP port.');
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('TV_WAKE_GATEWAY_PORT must be a valid TCP port.');
  }
  if (!isPrivateBindAddress(host)) {
    throw new Error(
      'TV_WAKE_GATEWAY_BIND_ADDRESS must be localhost or a private IPv4/IPv6 address.',
    );
  }

  const server = createWakeGatewayServer({ token, roomMacs, udpPort });
  server.listen(port, host, () => {
    process.stdout.write(`TV wake gateway listening on ${host}:${port}\n`);
  });
  return server;
}

function isPrivateBindAddress(host) {
  if (host === 'localhost' || host === '::1') return true;
  if (isIPv4(host)) {
    const [first, second] = host.split('.').map(Number);
    return (
      first === 10 ||
      (first === 172 && second >= 16 && second <= 31) ||
      (first === 192 && second === 168) ||
      first === 127 ||
      (first === 169 && second === 254)
    );
  }
  return isIPv6(host) && /^(fc|fd)/iu.test(host);
}

function authorized(value, expectedToken) {
  if (typeof value !== 'string' || !value.startsWith('Bearer ')) return false;
  const received = Buffer.from(value.slice('Bearer '.length));
  const expected = Buffer.from(expectedToken);
  return received.length === expected.length && timingSafeEqual(received, expected);
}

function isWakeRequest(value) {
  return (
    value !== null &&
    typeof value === 'object' &&
    typeof value.operationId === 'string' &&
    /^[0-9a-f-]{36}$/iu.test(value.operationId) &&
    Array.isArray(value.rooms) &&
    value.rooms.length > 0 &&
    value.rooms.length <= MAX_ROOMS_PER_WAKE &&
    value.rooms.every(
      (room) =>
        room !== null &&
        typeof room === 'object' &&
        typeof room.roomId === 'string' &&
        /^[0-9a-f-]{36}$/iu.test(room.roomId) &&
        typeof room.roomNumber === 'string' &&
        /^\d{1,12}$/u.test(room.roomNumber),
    ) &&
    new Set(value.rooms.map((room) => room.roomId)).size === value.rooms.length
  );
}

async function readJsonBody(request) {
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > MAX_REQUEST_BYTES) throw new Error('Request body is too large.');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    startWakeGateway();
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : 'TV wake gateway failed.'}\n`);
    process.exitCode = 1;
  }
}
