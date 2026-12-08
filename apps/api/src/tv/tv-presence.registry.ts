import { Injectable } from '@nestjs/common';

@Injectable()
export class TvPresenceRegistry {
  private readonly socketsByDeviceId = new Map<string, Set<string>>();
  private readonly deviceIdBySocketId = new Map<string, string>();

  public connect(deviceId: string, socketId: string): void {
    this.disconnect(socketId);
    const socketIds = this.socketsByDeviceId.get(deviceId) ?? new Set<string>();
    socketIds.add(socketId);
    this.socketsByDeviceId.set(deviceId, socketIds);
    this.deviceIdBySocketId.set(socketId, deviceId);
  }

  public disconnect(socketId: string): void {
    const deviceId = this.deviceIdBySocketId.get(socketId);
    if (deviceId === undefined) return;

    const socketIds = this.socketsByDeviceId.get(deviceId);
    socketIds?.delete(socketId);
    if (socketIds?.size === 0) this.socketsByDeviceId.delete(deviceId);
    this.deviceIdBySocketId.delete(socketId);
  }

  public isOnline(deviceId: string): boolean {
    return (this.socketsByDeviceId.get(deviceId)?.size ?? 0) > 0;
  }
}
