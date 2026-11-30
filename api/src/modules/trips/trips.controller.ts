import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { CurrentUser, type AuthenticatedUser } from '#common/decorators/current-user.decorator.js';
import { Roles } from '#common/decorators/roles.decorator.js';
import { UserRole } from '#common/enums/domain.enums.js';
import { FinishTripDto } from './dto/finish-trip.dto.js';
import { StartTripDto } from './dto/start-trip.dto.js';
import { TripLogService } from './trip-log.service.js';
import type { TripView } from './trip.view.js';
import { TripsService } from './trips.service.js';

/**
 * Viajes de quien conduce (RF-21, HU-20). Abierto a los tres roles: conduce quien esté
 * asignado, sea técnico, coordinación o chofer de planta (RN-16, ADR 0004).
 */
@ApiTags('Viajes')
@ApiBearerAuth()
@Roles(UserRole.ADMIN, UserRole.REQUESTER, UserRole.DRIVER)
@Controller('trips')
export class TripsController {
  constructor(
    @Inject(TripsService) private readonly trips: TripsService,
    @Inject(TripLogService) private readonly log: TripLogService,
  ) {}

  @Get('mine')
  @ApiOperation({ summary: 'Mis viajes de hoy y próximos, como conductor asignado' })
  mine(@CurrentUser() user: AuthenticatedUser): Promise<TripView[]> {
    return this.trips.mine(user.id);
  }

  @Get('mine/:reservationId')
  @ApiOperation({ summary: 'Un viaje que conduzco, por el id de su solicitud' })
  @ApiResponse({ status: 404, description: 'No lo conduce esta persona' })
  mineByReservation(
    @CurrentUser() user: AuthenticatedUser,
    @Param('reservationId', new ParseUUIDPipe({ version: '4' })) reservationId: string,
  ): Promise<TripView> {
    return this.trips.mineByReservation(user.id, reservationId);
  }

  @Post('mine/:reservationId/start')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Registrar la salida de un viaje que conduzco (km y combustible)' })
  @ApiResponse({ status: 404, description: 'No lo conduce esta persona' })
  @ApiResponse({ status: 409, description: 'Ya salió, todavía es temprano o ya no está aprobado' })
  start(
    @CurrentUser() user: AuthenticatedUser,
    @Param('reservationId', new ParseUUIDPipe({ version: '4' })) reservationId: string,
    @Body() dto: StartTripDto,
  ): Promise<TripView> {
    return this.log.start(reservationId, dto, user);
  }

  @Post('mine/:reservationId/finish')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Registrar la llegada: actualiza el km del vehículo y completa la solicitud',
  })
  @ApiResponse({ status: 404, description: 'No lo conduce esta persona' })
  @ApiResponse({ status: 409, description: 'No ha salido o ya llegó' })
  finish(
    @CurrentUser() user: AuthenticatedUser,
    @Param('reservationId', new ParseUUIDPipe({ version: '4' })) reservationId: string,
    @Body() dto: FinishTripDto,
  ): Promise<TripView> {
    return this.log.finish(reservationId, dto, user);
  }
}
