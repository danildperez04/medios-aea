import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import request from 'supertest';
import { BlackoutReason, ResourceStatus, UserRole } from '#common/enums/domain.enums.js';
import { managuaDayOf } from '#common/utils/calendar.js';
import { SessionService } from '#modules/auth/session.service.js';
import type { User } from '#modules/users/entities/user.entity.js';
import { createE2eContext, destroyE2eContext, runMigrations } from './e2e-context.js';
import { createUser, createVehicle, PASSWORD } from './fixtures.js';

const HOUR = 3_600_000;

/** Una sola respuesta a "qué vehículos están en mantenimiento hoy" (#126, ADR 0005). */
describe('Vehículos en mantenimiento hoy (integracion)', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let adminToken: string;
  let requesterToken: string;
  const api = '/api/v1';
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
  const tokenOf = async (user: User) =>
    (await app.get(SessionService).start({ email: user.email, password: PASSWORD }, 'mobile'))
      .accessToken;

  beforeAll(async () => {
    const context = await createE2eContext();
    app = context.app;
    dataSource = context.dataSource;
    await runMigrations(dataSource);
    adminToken = await tokenOf(await createUser(dataSource, UserRole.ADMIN));
    requesterToken = await tokenOf(await createUser(dataSource, UserRole.REQUESTER));
  }, 60_000);

  afterAll(async () => {
    if (app) await destroyE2eContext({ app, dataSource, moduleRef: null as never });
  });

  /** Vehículo con el estado pedido (los fixtures nacen `AVAILABLE`). */
  async function vehicle(status: ResourceStatus = ResourceStatus.AVAILABLE) {
    const resource = await createVehicle(dataSource);
    if (status !== ResourceStatus.AVAILABLE) {
      await dataSource.query(`UPDATE resource SET status = $2 WHERE id = $1`, [
        resource.id,
        status,
      ]);
    }
    return resource;
  }

  /** Bloqueo directo en la base: la API no deja crearlos en el pasado. */
  async function blackout(resourceId: string, from: Date, until: Date, reason: BlackoutReason) {
    await dataSource.query(
      `INSERT INTO blackout (resource_id, period, reason, description)
       VALUES ($1, tstzrange($2, $3, '[)'), $4, $5)`,
      [resourceId, from, until, reason, 'Cambio de frenos'],
    );
  }

  const inMaintenance = async () =>
    (
      await request(app.getHttpServer())
        .get(`${api}/vehicles/maintenance`)
        .set(auth(adminToken))
        .expect(200)
    ).body as {
      id: string;
      source: string;
      from: string | null;
      until: string | null;
      description: string | null;
    }[];

  it('cuenta los fuera de servicio y los bloqueos de mantenimiento de hoy, nada más', async () => {
    const today = managuaDayOf(new Date());
    const outOfService = await vehicle(ResourceStatus.MAINTENANCE);
    const blockedToday = await vehicle();
    const blockedLaterToday = await vehicle();
    const administrative = await vehicle();
    const blockedTomorrow = await vehicle();
    const blockedYesterday = await vehicle();
    const inactive = await vehicle(ResourceStatus.INACTIVE);
    const free = await vehicle();

    await blackout(
      blockedToday.id,
      new Date(today.start.getTime() - 24 * HOUR),
      new Date(today.start.getTime() + 12 * HOUR),
      BlackoutReason.MAINTENANCE,
    );
    // Empieza en la última hora del día: también cuenta para hoy.
    await blackout(
      blockedLaterToday.id,
      new Date(today.end.getTime() - HOUR),
      new Date(today.end.getTime() + 48 * HOUR),
      BlackoutReason.MAINTENANCE,
    );
    await blackout(administrative.id, today.start, today.end, BlackoutReason.ADMINISTRATIVE);
    // Periodos semiabiertos: el de mañana empieza justo cuando termina hoy, y el de ayer
    // termina justo cuando hoy empieza. Ninguno toca el día.
    await blackout(
      blockedTomorrow.id,
      today.end,
      new Date(today.end.getTime() + 24 * HOUR),
      BlackoutReason.MAINTENANCE,
    );
    await blackout(
      blockedYesterday.id,
      new Date(today.start.getTime() - 24 * HOUR),
      today.start,
      BlackoutReason.MAINTENANCE,
    );
    await blackout(inactive.id, today.start, today.end, BlackoutReason.MAINTENANCE);

    // Otras pruebas crean vehículos en la misma base: solo se miran los de esta.
    const mine = new Set([
      outOfService.id,
      blockedToday.id,
      blockedLaterToday.id,
      administrative.id,
      blockedTomorrow.id,
      blockedYesterday.id,
      inactive.id,
      free.id,
    ]);
    const list = (await inMaintenance()).filter((entry) => mine.has(entry.id));

    expect(list.map((entry) => entry.id).sort()).toEqual(
      [outOfService.id, blockedToday.id, blockedLaterToday.id].sort(),
    );
    expect(list.find((entry) => entry.id === outOfService.id)).toMatchObject({
      source: 'OUT_OF_SERVICE',
      from: null,
      until: null,
      description: null,
    });
    expect(list.find((entry) => entry.id === blockedToday.id)).toMatchObject({
      source: 'BLACKOUT',
      until: new Date(today.start.getTime() + 12 * HOUR).toISOString(),
      description: 'Cambio de frenos',
    });
  });

  it('un vehículo fuera de servicio y además bloqueado aparece una sola vez', async () => {
    const today = managuaDayOf(new Date());
    const both = await vehicle(ResourceStatus.MAINTENANCE);
    await blackout(both.id, today.start, today.end, BlackoutReason.MAINTENANCE);

    const entries = (await inMaintenance()).filter((entry) => entry.id === both.id);
    expect(entries).toHaveLength(1);
    expect(entries[0]?.source).toBe('OUT_OF_SERVICE');
  });

  it('solo la coordinación lo consulta', async () => {
    await request(app.getHttpServer())
      .get(`${api}/vehicles/maintenance`)
      .set(auth(requesterToken))
      .expect(403);
  });
});
