import { Injectable } from '@nestjs/common';

export type TvWakeGatewayPacketStatus = 'PACKET_SENT' | 'NO_MAC_CONFIGURED' | 'UNREACHABLE';

export interface TvWakeGatewayRoomTarget {
  roomId: string;
  roomNumber: string;
  deviceId: string;
}

export interface TvWakeGatewayCommand {
  operationId: string;
  rooms: TvWakeGatewayRoomTarget[];
}

export interface TvWakeGatewayResultItem {
  roomId: string;
  status: TvWakeGatewayPacketStatus;
}

export interface TvWakeGatewayResult {
  operationId: string;
  items: TvWakeGatewayResultItem[];
}

const MAX_PENDING_OPERATIONS = 100;
const COMMAND_POLL_TIMEOUT_MS = 20_000;
const OPERATION_RESULT_TIMEOUT_MS = 12_000;
const ALLOWED_PACKET_STATUSES = new Set<TvWakeGatewayPacketStatus>([
  'PACKET_SENT',
  'NO_MAC_CONFIGURED',
  'UNREACHABLE',
]);

@Injectable()
export class TvWakeGatewayRelay {
  private readonly commandQueue: TvWakeGatewayCommand[] = [];
  private readonly pollWaiters = new Set<(command: TvWakeGatewayCommand | null) => void>();
  private readonly pendingOperations = new Map<
    string,
    {
      expectedRoomIds: Set<string>;
      resolve: (result: TvWakeGatewayResultItem[] | null) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();

  public dispatch(command: TvWakeGatewayCommand): Promise<TvWakeGatewayResultItem[] | null> {
    if (
      this.pendingOperations.has(command.operationId) ||
      this.pendingOperations.size >= MAX_PENDING_OPERATIONS
    ) {
      return Promise.resolve(null);
    }

    return new Promise((resolve) => {
      const timer = setTimeout(
        () => this.finishOperation(command.operationId, null),
        OPERATION_RESULT_TIMEOUT_MS,
      );
      this.pendingOperations.set(command.operationId, {
        expectedRoomIds: new Set(command.rooms.map((room) => room.roomId)),
        resolve,
        timer,
      });

      const waiter = this.pollWaiters.values().next().value;
      if (waiter !== undefined) {
        waiter(command);
      } else {
        this.commandQueue.push(command);
      }
    });
  }

  public claimNext(signal?: AbortSignal): Promise<TvWakeGatewayCommand | null> {
    const command = this.commandQueue.shift();
    if (command !== undefined) return Promise.resolve(command);
    if (signal?.aborted === true) return Promise.resolve(null);

    return new Promise((resolve) => {
      const timerHandle: { current?: ReturnType<typeof setTimeout> } = {};
      const waiter = (nextCommand: TvWakeGatewayCommand | null) => {
        if (timerHandle.current !== undefined) globalThis.clearTimeout(timerHandle.current);
        this.pollWaiters.delete(waiter);
        signal?.removeEventListener('abort', onAbort);
        resolve(nextCommand);
      };
      const onAbort = () => waiter(null);
      timerHandle.current = globalThis.setTimeout(() => waiter(null), COMMAND_POLL_TIMEOUT_MS);
      this.pollWaiters.add(waiter);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  public complete(result: TvWakeGatewayResult): boolean {
    const pending = this.pendingOperations.get(result.operationId);
    if (pending === undefined || result.items.length !== pending.expectedRoomIds.size) return false;

    const reportedRoomIds = new Set<string>();
    for (const item of result.items) {
      if (
        !pending.expectedRoomIds.has(item.roomId) ||
        reportedRoomIds.has(item.roomId) ||
        !ALLOWED_PACKET_STATUSES.has(item.status)
      ) {
        return false;
      }
      reportedRoomIds.add(item.roomId);
    }
    if (reportedRoomIds.size !== pending.expectedRoomIds.size) return false;

    this.finishOperation(result.operationId, result.items);
    return true;
  }

  private finishOperation(operationId: string, result: TvWakeGatewayResultItem[] | null): void {
    const pending = this.pendingOperations.get(operationId);
    if (pending === undefined) return;

    this.pendingOperations.delete(operationId);
    clearTimeout(pending.timer);
    const queuedIndex = this.commandQueue.findIndex(
      (command) => command.operationId === operationId,
    );
    if (queuedIndex >= 0) this.commandQueue.splice(queuedIndex, 1);
    pending.resolve(result);
  }
}
