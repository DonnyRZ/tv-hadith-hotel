import { timingSafeEqual } from 'node:crypto';
import { Buffer } from 'node:buffer';

import { CanActivate, ExecutionContext, HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';

import { ApiException } from '../auth/api-exception';

@Injectable()
export class TvWakeGatewayTokenGuard implements CanActivate {
  public constructor(private readonly config: ConfigService) {}

  public canActivate(context: ExecutionContext): boolean {
    const configuredToken = this.config.get<string>('TV_WAKE_GATEWAY_TOKEN')?.trim() ?? '';
    const request = context.switchToHttp().getRequest<Request>();
    const authorization = request.headers.authorization;
    const providedToken =
      typeof authorization === 'string' && authorization.startsWith('Bearer ')
        ? authorization.slice('Bearer '.length).trim()
        : '';

    const provided = Buffer.from(providedToken);
    const configured = Buffer.from(configuredToken);
    if (
      configured.length < 32 ||
      provided.length !== configured.length ||
      !timingSafeEqual(provided, configured)
    ) {
      throw new ApiException(HttpStatus.UNAUTHORIZED, {
        code: 'UNAUTHORIZED',
        message: 'The TV gateway credential is missing or invalid.',
      });
    }

    return true;
  }
}
