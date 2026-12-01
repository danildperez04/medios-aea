import { formatDateTime, formatTime, managuaDateKey } from '@/shared/lib/format';
import type { Occupancy } from '../services/vehicles.service';

/** "14:00" si es hoy; si es otro día, con la fecha. */
function when(value: string, now: Date): string {
  return managuaDateKey(value) === managuaDateKey(now) ? formatTime(value) : formatDateTime(value);
}

/** La frase de la columna "Ahora" (#125). */
export function occupancyText(occupancy: Occupancy, now: Date = new Date()): string {
  const { state, from, until, code } = occupancy;
  const trip = code ? ` (${code})` : '';
  switch (state) {
    case 'IN_TRIP':
      if (!until) return `En viaje${trip}`;
      return new Date(until) > now
        ? `En viaje hasta ${when(until, now)}${trip}`
        : `En viaje, debía volver ${when(until, now)}${trip}`;
    case 'BLOCKED':
      return until ? `Bloqueado hasta ${when(until, now)}` : 'Bloqueado';
    case 'BOOKED_NOW':
      return until
        ? `Reservado hasta ${when(until, now)}, sin salida registrada${trip}`
        : `Reservado, sin salida registrada${trip}`;
    case 'BOOKED_LATER':
      return from ? `Reservado desde ${when(from, now)}${trip}` : `Reservado más tarde${trip}`;
    case 'FREE':
      return 'Libre';
  }
}
