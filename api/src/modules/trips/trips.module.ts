import { Module } from '@nestjs/common';
import { NotificationsModule } from '#modules/notifications/notifications.module.js';
import { TripLogService } from './trip-log.service.js';
import { TripsController } from './trips.controller.js';
import { TripsService } from './trips.service.js';

/** Viajes de quien conduce (HU-20) y su bitácora de salida y llegada (HU-21). */
@Module({
  imports: [NotificationsModule],
  controllers: [TripsController],
  providers: [TripsService, TripLogService],
})
export class TripsModule {}
