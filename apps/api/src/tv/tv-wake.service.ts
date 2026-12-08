import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { RECEPTIONIST_REPOSITORY } from '../receptionist/receptionist.repository';
import type { ReceptionistRepository } from '../receptionist/receptionist.repository';
import { TV_DEVICE_REPOSITORY } from './tv-device.repository';
import type { TvDeviceRepository } from './tv-device.repository';
import { TvPresenceRegistry } from './tv-presence.registry';
import { TvWakeGatewayRelay } from './tv-wake-gateway-relay';

const MAX_WAKE_ROOMS = 30;

export type TvWakeRoomStatus =
  | 'ALREADY_ONLINE'
  | 'NOT_CHECKED_IN'
  | 'NO_PAIRED_TV'
  | 'GATEWAY_NOT_CONFIGURED'
  | 'WAKE_SIGNAL_SENT'
  | 'DEVICE_NOT_CONFIGURED'
  | 'DEVICE_UNREACHABLE'
  | 'GATEWAY_UNAVAILABLE';

export interface WakeRoomResult {
  roomId: string;
  roomNumber: string | null;
  deviceId: string | null;
  status: TvWakeRoomStatus;
}

@Injectable()
export class TvWakeService {
  public constructor(
    @Inject(TV_DEVICE_REPOSITORY) private readonly tvRepository: TvDeviceRepository,
    @Inject(RECEPTIONIST_REPOSITORY)
    private readonly receptionistRepository: ReceptionistRepository,
    private readonly config: ConfigService,
    private readonly presence: TvPresenceRegistry,
    private readonly gatewayRelay: TvWakeGatewayRelay,
  ) {}

  public async wakeRooms(operationId: string, roomIds: string[]) {
    if (
      roomIds.length < 1 ||
      roomIds.length > MAX_WAKE_ROOMS ||
      new Set(roomIds).size !== roomIds.length
    ) {
      throw new BadRequestException('TV wake batches must contain 1–30 unique rooms.');
    }

    const assignments = await Promise.all(
      roomIds.map((roomId) => this.receptionistRepository.findActiveAssignmentByRoomId(roomId)),
    );
    const deviceLists = await Promise.all(
      roomIds.map((roomId, index) =>
        assignments[index] === null || assignments[index] === undefined
          ? Promise.resolve(null)
          : this.tvRepository.list({ page: 1, pageSize: 1, roomId, status: 'CLAIMED' }),
      ),
    );

    const results: WakeRoomResult[] = roomIds.map((roomId, index) => {
      const assignment = assignments[index];
      if (assignment === null || assignment === undefined) {
        return { roomId, roomNumber: null, deviceId: null, status: 'NOT_CHECKED_IN' };
      }

      const device = deviceLists[index]?.items[0];
      if (device === undefined || device.room === null) {
        return {
          roomId,
          roomNumber: assignment.room.number,
          deviceId: null,
          status: 'NO_PAIRED_TV',
        };
      }
      if (this.presence.isOnline(device.id)) {
        return {
          roomId,
          roomNumber: assignment.room.number,
          deviceId: device.id,
          status: 'ALREADY_ONLINE',
        };
      }
      return {
        roomId,
        roomNumber: assignment.room.number,
        deviceId: device.id,
        status: 'GATEWAY_NOT_CONFIGURED',
      };
    });

    const gatewayToken = this.config.get<string>('TV_WAKE_GATEWAY_TOKEN')?.trim() ?? '';
    const eligible = results.filter(
      (item): item is WakeRoomResult & { roomNumber: string; deviceId: string } =>
        item.status === 'GATEWAY_NOT_CONFIGURED' &&
        item.roomNumber !== null &&
        item.deviceId !== null,
    );
    if (eligible.length === 0 || gatewayToken.length < 32) {
      return { operationId, items: results };
    }

    const gatewayResults = await this.gatewayRelay.dispatch({
      operationId,
      rooms: eligible.map(({ roomId, roomNumber, deviceId }) => ({ roomId, roomNumber, deviceId })),
    });
    const gatewayByRoomId = new Map(gatewayResults?.map((item) => [item.roomId, item]));
    return {
      operationId,
      items: results.map((item) => {
        if (item.status !== 'GATEWAY_NOT_CONFIGURED') return item;
        if (gatewayResults === null) return { ...item, status: 'GATEWAY_UNAVAILABLE' as const };
        const reply = gatewayByRoomId.get(item.roomId);
        if (reply === undefined) return { ...item, status: 'GATEWAY_UNAVAILABLE' as const };
        const status: TvWakeRoomStatus =
          reply.status === 'PACKET_SENT'
            ? 'WAKE_SIGNAL_SENT'
            : reply.status === 'NO_MAC_CONFIGURED'
              ? 'DEVICE_NOT_CONFIGURED'
              : 'DEVICE_UNREACHABLE';
        return { ...item, status };
      }),
    };
  }
}
