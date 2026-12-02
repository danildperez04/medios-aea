import { ResourceStatus } from '#common/enums/domain.enums.js';

/**
 * Vehículos en mantenimiento en un día (#126, ADR 0005). Hay dos formas de sacar un
 * vehículo de servicio y el dashboard (HU-23) cuenta las dos:
 *
 * - `OUT_OF_SERVICE`: el estado del vehículo es `MAINTENANCE` ("Fuera de servicio"), sin
 *   fecha de regreso. Manda sobre cualquier bloqueo.
 * - `BLACKOUT`: un bloqueo con motivo `MAINTENANCE` que toca ese día. Los bloqueos
 *   administrativos u "otro" no son mantenimiento.
 *
 * Los vehículos dados de baja (`INACTIVE`) ya no son parte de la flota y no cuentan.
 */
export type MaintenanceSource = 'OUT_OF_SERVICE' | 'BLACKOUT';

export interface VehicleMaintenance {
  id: string;
  name: string;
  plate: string;
  source: MaintenanceSource;
  /** Inicio y fin del bloqueo; `null` si está fuera de servicio sin fecha. */
  from: Date | null;
  until: Date | null;
  /** Descripción del bloqueo, si la tiene. */
  description: string | null;
}

/** Fila de la consulta: el vehículo y, si lo hay, el bloqueo de mantenimiento del día. */
export interface MaintenanceRow {
  id: string;
  name: string;
  plate: string;
  status: ResourceStatus;
  starts_at: Date | null;
  ends_at: Date | null;
  description: string | null;
}

export function toVehicleMaintenance(row: MaintenanceRow): VehicleMaintenance {
  const outOfService = row.status === ResourceStatus.MAINTENANCE;
  return {
    id: row.id,
    name: row.name,
    plate: row.plate,
    source: outOfService ? 'OUT_OF_SERVICE' : 'BLACKOUT',
    from: outOfService || !row.starts_at ? null : new Date(row.starts_at),
    until: outOfService || !row.ends_at ? null : new Date(row.ends_at),
    description: outOfService ? null : row.description,
  };
}
