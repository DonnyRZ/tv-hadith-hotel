import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';

import { ApiException } from '../auth/api-exception';
import { TvWakeGatewayResultsDto } from './dto/tv-wake-gateway-results.dto';
import { TvWakeGatewayRelay } from './tv-wake-gateway-relay';
import { TvWakeGatewayTokenGuard } from './tv-wake-gateway-token.guard';

@Controller('internal/tv-wake-gateway')
@UseGuards(TvWakeGatewayTokenGuard)
export class TvWakeGatewayController {
  public constructor(private readonly relay: TvWakeGatewayRelay) {}

  @Get('commands/next')
  public async claimNext(@Res() response: Response): Promise<void> {
    response.setHeader('Cache-Control', 'no-store, no-cache');
    response.setHeader('Pragma', 'no-cache');
    if (response.destroyed) return;

    const abortController = new AbortController();
    const abortOnClose = () => abortController.abort();
    response.once('close', abortOnClose);
    try {
      const command = await this.relay.claimNext(abortController.signal);
      if (!response.destroyed) response.status(HttpStatus.OK).json({ command });
    } finally {
      response.off('close', abortOnClose);
    }
  }

  @Post('operations/:operationId/results')
  @HttpCode(HttpStatus.OK)
  public reportResult(
    @Param('operationId', new ParseUUIDPipe()) operationId: string,
    @Body() input: TvWakeGatewayResultsDto,
  ) {
    if (!this.relay.complete({ operationId, items: input.items })) {
      throw new ApiException(HttpStatus.CONFLICT, {
        code: 'TV_WAKE_OPERATION_EXPIRED',
        message: 'The TV wake operation is no longer waiting for a gateway result.',
      });
    }
    return { accepted: true };
  }
}
