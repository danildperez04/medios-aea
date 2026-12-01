import { describe, expect, it } from 'vitest';
import { occupancyOf, type TripFact } from './vehicle-occupancy.rules.js';

// Martes 18/11/2026, 10:00 en Managua.
const now = new Date('2026-11-18T16:00:00Z');
const at = (hour: number) => new Date(Date.UTC(2026, 10, 18, hour + 6));
const trip = (overrides: Partial<TripFact>): TripFact => ({
  code: 'SOL-2026-00001',
  startsAt: at(8),
  endsAt: at(12),
  started: false,
  ...overrides,
});

describe('ocupación de un vehículo ahora (#125)', () => {
  it('sin viajes ni bloqueos está libre', () => {
    expect(occupancyOf({ trips: [], blockedUntil: null }, now).state).toBe('FREE');
  });

  it('en viaje mientras no registren la llegada, aunque ya pasó su hora de regreso', () => {
    const late = trip({ code: 'SOL-A', startsAt: at(5), endsAt: at(9), started: true });
    expect(occupancyOf({ trips: [late], blockedUntil: null }, now)).toEqual({
      state: 'IN_TRIP',
      from: null,
      until: at(9),
      code: 'SOL-A',
    });
  });

  it('reservado ahora si el horario lo cubre y nadie registró la salida', () => {
    expect(occupancyOf({ trips: [trip({ code: 'SOL-B' })], blockedUntil: null }, now)).toEqual({
      state: 'BOOKED_NOW',
      from: null,
      until: at(12),
      code: 'SOL-B',
    });
  });

  it('reservado más tarde: el viaje más próximo de hoy', () => {
    const facts = {
      trips: [
        trip({ code: 'SOL-TARDE', startsAt: at(17), endsAt: at(19) }),
        trip({ code: 'SOL-MEDIODIA', startsAt: at(14), endsAt: at(16) }),
      ],
      blockedUntil: null,
    };
    expect(occupancyOf(facts, now)).toEqual({
      state: 'BOOKED_LATER',
      from: at(14),
      until: null,
      code: 'SOL-MEDIODIA',
    });
  });

  it('un bloqueo vigente pesa más que una reserva, y un viaje en curso más que todo', () => {
    const blocked = { trips: [trip({})], blockedUntil: at(18) };
    expect(occupancyOf(blocked, now)).toMatchObject({ state: 'BLOCKED', until: at(18) });
    const both = { trips: [trip({ started: true })], blockedUntil: at(18) };
    expect(occupancyOf(both, now).state).toBe('IN_TRIP');
  });

  it('un viaje que termina justo ahora ya no ocupa (periodos semiabiertos, RN-03)', () => {
    const ended = trip({ startsAt: at(6), endsAt: now });
    expect(occupancyOf({ trips: [ended], blockedUntil: null }, now).state).toBe('FREE');
  });
});
