import { describe, expect, it } from 'vitest';
import {
  finishOdometerError,
  startableFrom,
  startOdometerError,
  startTimeError,
  TRIP_EARLY_START_HOURS,
} from './trip-log.rules.js';

describe('reglas de la bitácora (RF-22, RF-23)', () => {
  // Sale el 18/11 a las 8:00 de Managua.
  const startsAt = new Date('2026-11-18T14:00:00Z');

  it(`la salida se puede registrar desde ${TRIP_EARLY_START_HOURS} horas antes`, () => {
    expect(startableFrom(startsAt).toISOString()).toBe('2026-11-18T12:00:00.000Z');
    expect(startTimeError(startsAt, new Date('2026-11-18T12:00:00Z'))).toBeNull();
    expect(startTimeError(startsAt, new Date('2026-11-18T11:59:00Z'))).toBe(
      'Todavía es temprano: podrás registrar la salida desde el 18/11, 06:00.',
    );
  });

  it('una salida registrada tarde se acepta: queda la hora real', () => {
    expect(startTimeError(startsAt, new Date('2026-11-19T20:00:00Z'))).toBeNull();
  });

  it('el kilometraje de salida no baja del que ya registra el vehículo', () => {
    expect(startOdometerError(12_500, 12_500)).toBeNull();
    expect(startOdometerError(12_600, 12_500)).toBeNull();
    expect(startOdometerError(12_499, 12_500)).toBe(
      'El kilometraje de salida no puede ser menor que el último registrado del vehículo (12,500 km).',
    );
  });

  it('RN-11: el de llegada no baja del de salida', () => {
    expect(finishOdometerError(12_500, 12_500)).toBeNull();
    expect(finishOdometerError(12_480, 12_500)).toBe(
      'El kilometraje de llegada no puede ser menor que el de salida (12,500 km).',
    );
  });
});
