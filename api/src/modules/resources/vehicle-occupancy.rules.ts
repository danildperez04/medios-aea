/**
 * Qué hace un vehículo ahora mismo (#125), para la columna "Ahora" de Vehículos. El
 * estado del vehículo (`AVAILABLE`, `MAINTENANCE`, `INACTIVE`) es administrativo; esto
 * es la ocupación, que depende del horario (RN-01, RN-07).
 *
 * - `IN_TRIP`: salió y no ha registrado la llegada (HU-21), aunque ya haya pasado su
 *   hora de regreso;
 * - `BLOCKED`: tiene un bloqueo vigente;
 * - `BOOKED_NOW`: un viaje aprobado cubre esta hora pero nadie registró la salida;
 * - `BOOKED_LATER`: está libre, pero tiene un viaje aprobado más tarde hoy;
 * - `FREE`: nada hoy desde ahora.
 */
export type OccupancyState = 'IN_TRIP' | 'BLOCKED' | 'BOOKED_NOW' | 'BOOKED_LATER' | 'FREE';

export interface Occupancy {
  state: OccupancyState;
  /** Desde cuándo: solo `BOOKED_LATER`. */
  from: Date | null;
  /** Hasta cuándo: regreso previsto del viaje o fin del bloqueo. */
  until: Date | null;
  /** Código de la solicitud, cuando la ocupación es un viaje. */
  code: string | null;
}

/** Un viaje aprobado del vehículo que toca el día de hoy desde ahora, o que sigue en curso. */
export interface TripFact {
  code: string;
  startsAt: Date;
  endsAt: Date;
  started: boolean;
}

export interface OccupancyFacts {
  trips: TripFact[];
  /** Fin del bloqueo vigente, si hay. */
  blockedUntil: Date | null;
}

export const FREE: Occupancy = { state: 'FREE', from: null, until: null, code: null };

/** La ocupación más importante ahora: en viaje, bloqueado, reservado ahora, más tarde, libre. */
export function occupancyOf({ trips, blockedUntil }: OccupancyFacts, now: Date): Occupancy {
  const inTrip = trips.find((trip) => trip.started);
  if (inTrip) return { state: 'IN_TRIP', from: null, until: inTrip.endsAt, code: inTrip.code };

  if (blockedUntil) return { state: 'BLOCKED', from: null, until: blockedUntil, code: null };

  const current = trips.find((trip) => trip.startsAt <= now && now < trip.endsAt);
  if (current)
    return { state: 'BOOKED_NOW', from: null, until: current.endsAt, code: current.code };

  const next = trips
    .filter((trip) => trip.startsAt > now)
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())[0];
  if (next) return { state: 'BOOKED_LATER', from: next.startsAt, until: null, code: next.code };

  return FREE;
}
