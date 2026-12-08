import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsUUID } from 'class-validator';

import { MAX_BULK_GUEST_ASSIGNMENTS } from '../../receptionist/dto/bulk-assign-guests.dto';

export class WakeRoomTvsDto {
  @IsUUID()
  public operationId!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_BULK_GUEST_ASSIGNMENTS)
  @ArrayUnique()
  @IsUUID(undefined, { each: true })
  public roomIds!: string[];
}
