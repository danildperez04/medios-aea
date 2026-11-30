import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, type EntityManager } from 'typeorm';
import type { AuthenticatedUser } from '#common/decorators/current-user.decorator.js';
import { AuditAction, RequestStatus } from '#common/enums/domain.enums.js';
import { AuditLog } from '#modules/audit/entities/audit-log.entity.js';
import { NotificationsService } from '#modules/notifications/notifications.service.js';
import { ReservationAssignment } from '#modules/reservations/entities/reservation-assignment.entity.js';
import { ReservationRequest } from '#modules/reservations/entities/reservation-request.entity.js';
import { Vehicle } from '#modules/resources/entities/vehicle.entity.js';
import type { FinishTripDto } from './dto/finish-trip.dto.js';
import type { StartTripDto } from './dto/start-trip.dto.js';
import { TripLog } from './entities/trip-log.entity.js';
import { finishOdometerError, startOdometerError, startTimeError } from './trip-log.rules.js';
import type { TripView } from './trip.view.js';
import { TripsService } from './trips.service.js';

const KM = new Intl.NumberFormat('es-NI');

/**
 * Bitácora del viaje (RF-22, RF-23, HU-21): la salida y la llegada las registra la
 * persona asignada como conductor, tenga el rol que tenga (RN-16).
 *
 * Candados, en el mismo orden que el resto del sistema: primero la solicitud (así una
 * cancelación o una reasignación de la misma solicitud esperan, y ven el viaje iniciado),
 * después el vehículo, cuyo kilometraje se lee o se actualiza.
 */
@Injectable()
export class TripLogService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(TripsService) private readonly trips: TripsService,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
  ) {}

  /** Registra la salida: kilometraje y combustible (RF-22). */
  async start(
    reservationId: string,
    dto: StartTripDto,
    actor: AuthenticatedUser,
    now: Date = new Date(),
  ): Promise<TripView> {
    await this.dataSource.transaction(async (manager) => {
      const { request, assignment } = await this.lockOwnTrip(manager, reservationId, actor);
      if (assignment.trip) {
        throw new ConflictException('La salida de este viaje ya está registrada.');
      }
      const timeError = startTimeError(request.startsAt, now);
      if (timeError) throw new ConflictException(timeError);

      const vehicle = await this.lockVehicle(manager, assignment.resourceId);
      const odometerError = vehicle
        ? startOdometerError(dto.odometer, vehicle.currentOdometer)
        : null;
      if (odometerError) throw new BadRequestException(odometerError);

      await manager.insert(TripLog, {
        assignmentId: assignment.id,
        startedAt: now,
        startOdometer: dto.odometer,
        startFuelLevel: dto.fuelLevel,
      });
    });
    return this.trips.mineByReservation(actor.id, reservationId);
  }

  /**
   * Registra la llegada (RF-23): actualiza el kilometraje del vehículo y la solicitud
   * pasa a COMPLETED (RN-11, RN-12). Queda en la auditoría y se avisa a quien pidió.
   */
  async finish(
    reservationId: string,
    dto: FinishTripDto,
    actor: AuthenticatedUser,
    now: Date = new Date(),
  ): Promise<TripView> {
    await this.dataSource.transaction(async (manager) => {
      const { request, assignment } = await this.lockOwnTrip(manager, reservationId, actor);
      const trip = assignment.trip;
      if (!trip) {
        throw new ConflictException('Primero registra la salida del viaje.');
      }
      if (trip.finishedAt) {
        throw new ConflictException('La llegada de este viaje ya está registrada.');
      }
      const odometerError = finishOdometerError(dto.odometer, trip.startOdometer);
      if (odometerError) throw new BadRequestException(odometerError);

      await manager.update(TripLog, trip.id, {
        finishedAt: now,
        endOdometer: dto.odometer,
        endFuelLevel: dto.fuelLevel,
        fuelAddedLiters: dto.fuelAddedLiters === undefined ? null : dto.fuelAddedLiters.toFixed(2),
        observations: dto.observations || null,
      });

      // El odómetro del vehículo nunca retrocede, aunque otra bitácora ya lo haya subido.
      const vehicle = await this.lockVehicle(manager, assignment.resourceId);
      if (vehicle && dto.odometer > vehicle.currentOdometer) {
        await manager.update(Vehicle, vehicle.resourceId, { currentOdometer: dto.odometer });
      }

      await manager.update(ReservationRequest, request.id, { status: RequestStatus.COMPLETED });
      const distance = dto.odometer - trip.startOdometer;
      await manager.save(
        manager.create(AuditLog, {
          actorId: actor.id,
          action: AuditAction.COMPLETE,
          entity: 'reservation_request',
          entityId: request.id,
          payload: {
            assignmentId: assignment.id,
            startOdometer: trip.startOdometer,
            endOdometer: dto.odometer,
            distance,
          },
        }),
      );

      if (request.requesterId !== actor.id) {
        await this.notifications.notifyUsers(manager, [request.requesterId], {
          title: `Viaje ${request.code} completado`,
          body: `${actor.fullName} registró la llegada de ${request.destination}: ${KM.format(distance)} km recorridos.`,
          data: { kind: 'RESERVATION_COMPLETED', reservationId: request.id },
        });
      }
    });
    return this.trips.mineByReservation(actor.id, reservationId);
  }

  /**
   * Bloquea la solicitud y devuelve la asignación vigente, si quien llama es su
   * conductor. A cualquier otra persona, 404: no se revela el viaje ajeno.
   */
  private async lockOwnTrip(
    manager: EntityManager,
    reservationId: string,
    actor: AuthenticatedUser,
  ): Promise<{ request: ReservationRequest; assignment: ReservationAssignment }> {
    const request = await manager.findOne(ReservationRequest, {
      where: { id: reservationId },
      lock: { mode: 'pessimistic_write' },
    });
    const assignment = request
      ? await manager.findOne(ReservationAssignment, {
          where: { requestId: request.id, active: true },
          relations: { driver: true, trip: true },
        })
      : null;
    if (!request || !assignment || assignment.driver?.userId !== actor.id) {
      throw new NotFoundException('No tienes asignado ese viaje.');
    }
    if (request.status !== RequestStatus.APPROVED) {
      throw new ConflictException(
        request.status === RequestStatus.COMPLETED
          ? 'Este viaje ya terminó.'
          : 'La solicitud ya no está aprobada: no hay viaje que registrar.',
      );
    }
    return { request, assignment };
  }

  private lockVehicle(manager: EntityManager, resourceId: string): Promise<Vehicle | null> {
    return manager.findOne(Vehicle, {
      where: { resourceId },
      lock: { mode: 'pessimistic_write' },
    });
  }
}
