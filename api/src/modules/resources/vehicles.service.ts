import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource, getRepositoryToken } from '@nestjs/typeorm';
import { DataSource, Not, Repository } from 'typeorm';
import { PaginatedResponse } from '#common/dto/pagination.dto.js';
import {
  BlackoutReason,
  RequestStatus,
  ResourceStatus,
  ResourceType,
} from '#common/enums/domain.enums.js';
import { managuaDayOf } from '#common/utils/calendar.js';
import type { CreateVehicleDto } from './dto/create-vehicle.dto.js';
import type { UpdateVehicleDto } from './dto/update-vehicle.dto.js';
import type { VehicleFiltersDto } from './dto/vehicle-filters.dto.js';
import { Resource } from './entities/resource.entity.js';
import { Vehicle } from './entities/vehicle.entity.js';
import { toVehicleView, type VehicleView } from './vehicle.view.js';
import {
  toVehicleMaintenance,
  type MaintenanceRow,
  type VehicleMaintenance,
} from './vehicle-maintenance.js';
import { occupancyOf, type Occupancy, type TripFact } from './vehicle-occupancy.rules.js';

/**
 * Vehículos (RF-06, HU-05). Cada vehículo es un `resource` de tipo VEHICLE más su
 * detalle 1:1 en `vehicle`; se crean y actualizan juntos en una transacción.
 * Un vehículo nunca se borra (tiene historial de viajes): pasa a INACTIVE.
 */
@Injectable()
export class VehiclesService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(getRepositoryToken(Vehicle)) private readonly vehicles: Repository<Vehicle>,
  ) {}

  async findAll(filters: VehicleFiltersDto): Promise<PaginatedResponse<VehicleView>> {
    const page = filters.page ?? 1;
    const limit = filters.limit ?? 20;
    const query = this.vehicles
      .createQueryBuilder('vehicle')
      .innerJoinAndSelect('vehicle.resource', 'resource');

    if (filters.status) {
      query.andWhere('resource.status = :status', { status: filters.status });
    } else {
      query.andWhere('resource.status <> :inactive', { inactive: ResourceStatus.INACTIVE });
    }
    if (filters.search) {
      query.andWhere(
        `(resource.name ILIKE :search OR vehicle.plate ILIKE :search
          OR vehicle.brand ILIKE :search OR vehicle.model ILIKE :search)`,
        { search: `%${filters.search}%` },
      );
    }

    const [rows, total] = await query
      .orderBy('resource.name', 'ASC')
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();
    const occupancy = await this.occupancyFor(rows.map((vehicle) => vehicle.resourceId));
    return new PaginatedResponse(
      rows.map((vehicle) =>
        toVehicleView(vehicle.resource, vehicle, occupancy.get(vehicle.resourceId)),
      ),
      total,
      page,
      limit,
    );
  }

  async findOneOrFail(id: string): Promise<VehicleView> {
    const vehicle = await this.vehicles.findOne({
      where: { resourceId: id },
      relations: { resource: true },
    });
    if (!vehicle) throw new NotFoundException('El vehículo no existe.');
    const occupancy = await this.occupancyFor([vehicle.resourceId]);
    return toVehicleView(vehicle.resource, vehicle, occupancy.get(vehicle.resourceId));
  }

  /**
   * Ocupación actual de cada vehículo (#125), con dos consultas para toda la página: los
   * viajes aprobados que siguen en curso o que tocan lo que queda del día en Managua, y
   * los bloqueos vigentes. Las reglas están en `vehicle-occupancy.rules.ts`.
   */
  private async occupancyFor(
    resourceIds: string[],
    now: Date = new Date(),
  ): Promise<Map<string, Occupancy>> {
    const result = new Map<string, Occupancy>();
    if (!resourceIds.length) return result;
    const endOfToday = managuaDayOf(now).end;

    const trips = await this.dataSource.query<
      { resource_id: string; code: string; starts_at: Date; ends_at: Date; started: boolean }[]
    >(
      `SELECT a.resource_id, r.code, lower(a.period) AS starts_at, upper(a.period) AS ends_at,
              (t.id IS NOT NULL) AS started
         FROM reservation_assignment a
         JOIN reservation_request r ON r.id = a.request_id
         LEFT JOIN trip_log t ON t.assignment_id = a.id
        WHERE a.active
          AND r.status = $4
          AND a.resource_id = ANY($1::uuid[])
          AND ((t.id IS NOT NULL AND t.finished_at IS NULL)
               OR (t.id IS NULL AND upper(a.period) > $2 AND lower(a.period) < $3))
        ORDER BY lower(a.period)`,
      [resourceIds, now, endOfToday, RequestStatus.APPROVED],
    );
    const blackouts = await this.dataSource.query<{ resource_id: string; ends_at: Date }[]>(
      `SELECT resource_id, upper(period) AS ends_at
         FROM blackout
        WHERE resource_id = ANY($1::uuid[]) AND period @> $2::timestamptz
        ORDER BY upper(period) DESC`,
      [resourceIds, now],
    );

    for (const id of resourceIds) {
      const facts: TripFact[] = trips
        .filter((trip) => trip.resource_id === id)
        .map((trip) => ({
          code: trip.code,
          startsAt: new Date(trip.starts_at),
          endsAt: new Date(trip.ends_at),
          started: trip.started,
        }));
      const blackout = blackouts.find((row) => row.resource_id === id);
      result.set(
        id,
        occupancyOf(
          { trips: facts, blockedUntil: blackout ? new Date(blackout.ends_at) : null },
          now,
        ),
      );
    }
    return result;
  }

  /**
   * Vehículos en mantenimiento el día de Managua que contiene `on` (#126, ADR 0005): fuera
   * de servicio, o con un bloqueo de mantenimiento que toca ese día. Es la única fuente de
   * ese dato; el dashboard (HU-23) la usa. Si hay varios bloqueos, trae el que termina más
   * tarde.
   */
  async inMaintenance(on: Date = new Date()): Promise<VehicleMaintenance[]> {
    const { start, end } = managuaDayOf(on);
    const rows = await this.dataSource.query<MaintenanceRow[]>(
      `SELECT r.id, r.name, v.plate, r.status,
              b.starts_at, b.ends_at, b.description
         FROM resource r
         JOIN vehicle v ON v.resource_id = r.id
         LEFT JOIN LATERAL (
              SELECT lower(period) AS starts_at, upper(period) AS ends_at, description
                FROM blackout
               WHERE resource_id = r.id
                 AND reason = $3
                 AND period && tstzrange($1, $2, '[)')
               ORDER BY upper(period) DESC
               LIMIT 1) b ON true
        WHERE r.status = $4 OR (r.status = $5 AND b.ends_at IS NOT NULL)
        ORDER BY r.name`,
      [
        start,
        end,
        BlackoutReason.MAINTENANCE,
        ResourceStatus.MAINTENANCE,
        ResourceStatus.AVAILABLE,
      ],
    );
    return rows.map(toVehicleMaintenance);
  }

  async create(dto: CreateVehicleDto): Promise<VehicleView> {
    await this.assertPlateFree(dto.plate);
    const id = await this.dataSource.transaction(async (manager) => {
      const resource = await manager.save(
        manager.create(Resource, {
          type: ResourceType.VEHICLE,
          name: dto.name,
          status: ResourceStatus.AVAILABLE,
          notes: dto.notes || null,
        }),
      );
      await manager.save(
        manager.create(Vehicle, {
          resourceId: resource.id,
          plate: dto.plate,
          brand: dto.brand,
          model: dto.model,
          year: dto.year ?? null,
          passengerCapacity: dto.passengerCapacity,
          fuelType: dto.fuelType,
          currentOdometer: dto.currentOdometer ?? 0,
        }),
      );
      return resource.id;
    });
    return this.findOneOrFail(id);
  }

  async update(id: string, dto: UpdateVehicleDto): Promise<VehicleView> {
    const current = await this.findOneOrFail(id);
    if (dto.plate && dto.plate !== current.plate) await this.assertPlateFree(dto.plate, id);
    // El odómetro solo avanza: bajarlo falsearía los kilómetros de los reportes (RN-11).
    if (dto.currentOdometer !== undefined && dto.currentOdometer < current.currentOdometer) {
      throw new BadRequestException(
        `El kilometraje no puede bajar: el vehículo ya registra ${current.currentOdometer} km.`,
      );
    }

    await this.dataSource.transaction(async (manager) => {
      const resourcePatch: Partial<Resource> = {};
      if (dto.name !== undefined) resourcePatch.name = dto.name;
      if (dto.status !== undefined) resourcePatch.status = dto.status;
      if (dto.notes !== undefined) resourcePatch.notes = dto.notes || null;
      if (Object.keys(resourcePatch).length) await manager.update(Resource, id, resourcePatch);

      const vehiclePatch: Partial<Vehicle> = {};
      for (const key of [
        'plate',
        'brand',
        'model',
        'passengerCapacity',
        'fuelType',
        'currentOdometer',
      ] as const) {
        if (dto[key] !== undefined) Object.assign(vehiclePatch, { [key]: dto[key] });
      }
      if (dto.year !== undefined) vehiclePatch.year = dto.year;
      if (Object.keys(vehiclePatch).length)
        await manager.update(Vehicle, { resourceId: id }, vehiclePatch);
    });
    return this.findOneOrFail(id);
  }

  /** Baja lógica: deja de aparecer en la agenda y en la disponibilidad. */
  async deactivate(id: string): Promise<void> {
    await this.update(id, { status: ResourceStatus.INACTIVE });
  }

  private async assertPlateFree(plate: string, exceptId?: string): Promise<void> {
    const taken = await this.vehicles.existsBy(
      exceptId ? { plate, resourceId: Not(exceptId) } : { plate },
    );
    if (taken) throw new ConflictException(`Ya existe un vehículo con la placa ${plate}.`);
  }
}
