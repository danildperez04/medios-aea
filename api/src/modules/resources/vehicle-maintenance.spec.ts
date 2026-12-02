import { describe, expect, it } from 'vitest';
import { ResourceStatus } from '#common/enums/domain.enums.js';
import { toVehicleMaintenance, type MaintenanceRow } from './vehicle-maintenance.js';

const row = (overrides: Partial<MaintenanceRow> = {}): MaintenanceRow => ({
  id: 'r-1',
  name: 'Hilux 1',
  plate: 'M 123456',
  status: ResourceStatus.AVAILABLE,
  starts_at: new Date('2026-12-02T14:00:00Z'),
  ends_at: new Date('2026-12-03T22:00:00Z'),
  description: 'Cambio de frenos',
  ...overrides,
});

describe('toVehicleMaintenance', () => {
  it('un bloqueo de mantenimiento trae sus fechas y su descripción', () => {
    expect(toVehicleMaintenance(row())).toEqual({
      id: 'r-1',
      name: 'Hilux 1',
      plate: 'M 123456',
      source: 'BLACKOUT',
      from: new Date('2026-12-02T14:00:00Z'),
      until: new Date('2026-12-03T22:00:00Z'),
      description: 'Cambio de frenos',
    });
  });

  it('fuera de servicio manda sobre el bloqueo y no tiene fecha de regreso', () => {
    expect(toVehicleMaintenance(row({ status: ResourceStatus.MAINTENANCE }))).toMatchObject({
      source: 'OUT_OF_SERVICE',
      from: null,
      until: null,
      description: null,
    });
  });

  it('fuera de servicio sin bloqueo', () => {
    expect(
      toVehicleMaintenance(
        row({
          status: ResourceStatus.MAINTENANCE,
          starts_at: null,
          ends_at: null,
          description: null,
        }),
      ),
    ).toMatchObject({ source: 'OUT_OF_SERVICE', until: null });
  });
});
