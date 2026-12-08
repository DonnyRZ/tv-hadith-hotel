import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsInt,
  IsNotEmpty,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

import { MAX_GUEST_STAY_DAYS, MIN_GUEST_STAY_DAYS } from '../receptionist.types';

export const MAX_BULK_GUEST_ASSIGNMENTS = 30;

export class BulkGuestAssignmentRowDto {
  @IsUUID()
  public clientRowId!: string;

  @IsUUID()
  public roomId!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  public guestName!: string;

  @Type(() => Number)
  @IsInt()
  @Min(MIN_GUEST_STAY_DAYS)
  @Max(MAX_GUEST_STAY_DAYS)
  public stayDays!: number;
}

export class BulkAssignGuestsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_BULK_GUEST_ASSIGNMENTS)
  @ArrayUnique((row: BulkGuestAssignmentRowDto) => row.clientRowId)
  @ArrayUnique((row: BulkGuestAssignmentRowDto) => row.roomId)
  @ValidateNested({ each: true })
  @Type(() => BulkGuestAssignmentRowDto)
  public items!: BulkGuestAssignmentRowDto[];
}
