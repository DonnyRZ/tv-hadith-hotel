import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsUUID,
  ValidateNested,
} from 'class-validator';

export class TvWakeGatewayResultItemDto {
  @IsUUID()
  public roomId!: string;

  @IsIn(['PACKET_SENT', 'NO_MAC_CONFIGURED', 'UNREACHABLE'])
  public status!: 'PACKET_SENT' | 'NO_MAC_CONFIGURED' | 'UNREACHABLE';
}

export class TvWakeGatewayResultsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(30)
  @ArrayUnique((item: TvWakeGatewayResultItemDto) => item.roomId)
  @ValidateNested({ each: true })
  @Type(() => TvWakeGatewayResultItemDto)
  public items!: TvWakeGatewayResultItemDto[];
}
