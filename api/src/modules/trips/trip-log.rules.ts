/**
 * Reglas de la bitácora de un viaje (RF-22, RF-23, RN-11, RN-12). Funciones puras: el
 * servicio las aplica dentro de su transacción.
 */

/** Horas antes de la salida prevista desde las que se puede registrar la salida. */
export const TRIP_EARLY_START_HOURS = 2;

/** Desde cuándo se puede registrar la salida de un viaje que sale a `startsAt`. */
export function startableFrom(startsAt: Date): Date {
  return new Date(startsAt.getTime() - TRIP_EARLY_START_HOURS * 3_600_000);
}

const KM = new Intl.NumberFormat('es-NI');
const at = new Intl.DateTimeFormat('es-NI', {
  timeZone: 'America/Managua',
  day: '2-digit',
  month: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/**
 * Por qué no se puede registrar la salida todavía, o null si se puede. No hay límite
 * por detrás: una salida que se registra tarde queda con la hora real, y eso también es
 * información para la coordinación.
 */
export function startTimeError(startsAt: Date, now: Date = new Date()): string | null {
  const from = startableFrom(startsAt);
  return now < from
    ? `Todavía es temprano: podrás registrar la salida desde el ${at.format(from)}.`
    : null;
}

/** El odómetro no retrocede: la salida no puede marcar menos de lo que ya registra el vehículo. */
export function startOdometerError(odometer: number, vehicleOdometer: number): string | null {
  return odometer < vehicleOdometer
    ? `El kilometraje de salida no puede ser menor que el último registrado del vehículo (${KM.format(vehicleOdometer)} km).`
    : null;
}

/** RN-11: la llegada no puede marcar menos que la salida. */
export function finishOdometerError(odometer: number, startOdometer: number): string | null {
  return odometer < startOdometer
    ? `El kilometraje de llegada no puede ser menor que el de salida (${KM.format(startOdometer)} km).`
    : null;
}
