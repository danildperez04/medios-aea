import { describe, expect, it } from 'vitest';
import type { Occupancy } from '../services/vehicles.service';
import { occupancyText } from './occupancy';

// Martes 18/11/2026, 10:00 en Managua.
const now = new Date('2026-11-18T16:00:00Z');
const occupancy = (overrides: Partial<Occupancy>): Occupancy => ({
  state: 'FREE',
  from: null,
  until: null,
  code: null,
  ...overrides,
});

describe('columna "Ahora" (#125)', () => {
  it('dice cada situación con la hora de Managua', () => {
    expect(occupancyText(occupancy({}), now)).toBe('Libre');
    expect(
      occupancyText(
        occupancy({ state: 'IN_TRIP', until: '2026-11-18T18:00:00Z', code: 'SOL-2026-00042' }),
        now,
      ),
    ).toBe('En viaje hasta 12:00 (SOL-2026-00042)');
    expect(
      occupancyText(
        occupancy({ state: 'BOOKED_LATER', from: '2026-11-18T20:00:00Z', code: 'SOL-2026-00043' }),
        now,
      ),
    ).toBe('Reservado desde 14:00 (SOL-2026-00043)');
    expect(
      occupancyText(occupancy({ state: 'BOOKED_NOW', until: '2026-11-18T17:00:00Z' }), now),
    ).toBe('Reservado hasta 11:00, sin salida registrada');
    expect(occupancyText(occupancy({ state: 'BLOCKED', until: '2026-11-18T22:00:00Z' }), now)).toBe(
      'Bloqueado hasta 16:00',
    );
  });

  it('un viaje que no ha vuelto a su hora lo dice', () => {
    expect(occupancyText(occupancy({ state: 'IN_TRIP', until: '2026-11-18T14:00:00Z' }), now)).toBe(
      'En viaje, debía volver 08:00',
    );
  });

  it('si el regreso o el fin es otro día, incluye la fecha', () => {
    expect(occupancyText(occupancy({ state: 'BLOCKED', until: '2026-11-20T22:00:00Z' }), now)).toBe(
      'Bloqueado hasta 20/11/2026 16:00',
    );
  });
});
