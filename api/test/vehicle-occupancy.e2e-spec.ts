import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import request from 'supertest';
import { UserRole } from '#common/enums/domain.enums.js';
import { SessionService } from '#modules/auth/session.service.js';
import type { Project } from '#modules/projects/entities/project.entity.js';
import type { User } from '#modules/users/entities/user.entity.js';
import { createE2eContext, destroyE2eContext, runMigrations } from './e2e-context.js';
import { createDriver, createProject, createUser, createVehicle, PASSWORD } from './fixtures.js';

/** Columna "Ahora" de Vehículos (#125): qué hace cada vehículo en este momento. */
describe('Ocupación actual de los vehículos (integracion)', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let project: Project;
  let adminToken: string;
  let requesterToken: string;
  let driverId: string;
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
    project = await createProject(dataSource);
    adminToken = await tokenOf(await createUser(dataSource, UserRole.ADMIN));
    const requester = await createUser(dataSource, UserRole.REQUESTER);
    requesterToken = await tokenOf(requester);
    driverId = (await createDriver(dataSource, '2035-12-31', requester)).id;
  }, 60_000);

  afterAll(async () => {
    if (app) await destroyE2eContext({ app, dataSource, moduleRef: null as never });
  });

  /**
   * Un viaje aprobado del vehículo, creado lejos en el futuro (para no chocar con otros) y
   * movido después al horario pedido, como si se hubiera aprobado antes.
   */
  async function tripOn(resourceId: string, startsAt: Date, endsAt: Date, days: number) {
    const placeholder = new Date(Date.now() + days * 86_400_000);
    const created = await request(app.getHttpServer())
      .post(`${api}/reservations`)
      .set(auth(requesterToken))
      .send({
        projectId: project.id,
        purpose: 'Taller de liderazgo',
        destination: 'El Rosario',
        passengers: 2,
        proposedDriverId: driverId,
        startsAt: placeholder.toISOString(),
        endsAt: new Date(placeholder.getTime() + 3_600_000).toISOString(),
      })
      .expect(201);
    await request(app.getHttpServer())
      .post(`${api}/reservations/${created.body.id}/approve`)
      .set(auth(adminToken))
      // Un conductor por viaje: dos viajes a la misma hora no pueden compartirlo (RN-02).
      .send({ resourceId, driverId: (await createDriver(dataSource, '2035-12-31')).id })
      .expect(200);
    await dataSource.query(
      `UPDATE reservation_request SET starts_at = $2, ends_at = $3 WHERE id = $1`,
      [created.body.id, startsAt, endsAt],
    );
    await dataSource.query(
      `UPDATE reservation_assignment SET period = tstzrange($2, $3, '[)')
        WHERE request_id = $1 AND active`,
      [created.body.id, startsAt, endsAt],
    );
    return created.body as { id: string; code: string };
  }

  const occupancyOf = async (resourceId: string) =>
    (
      await request(app.getHttpServer())
        .get(`${api}/vehicles/${resourceId}`)
        .set(auth(adminToken))
        .expect(200)
    ).body.occupancy;
  const minutes = (n: number) => new Date(Date.now() + n * 60_000);

  it('sin nada hoy, libre; un viaje de mañana no cambia eso', async () => {
    const vehicle = await createVehicle(dataSource);
    await tripOn(vehicle.id, minutes(26 * 60), minutes(27 * 60), 40);
    expect(await occupancyOf(vehicle.id)).toEqual({
      state: 'FREE',
      from: null,
      until: null,
      code: null,
    });
  });

  it('reservado ahora si un viaje aprobado cubre esta hora y nadie registró la salida', async () => {
    const vehicle = await createVehicle(dataSource);
    const until = minutes(60);
    const trip = await tripOn(vehicle.id, minutes(-60), until, 42);
    expect(await occupancyOf(vehicle.id)).toEqual({
      state: 'BOOKED_NOW',
      from: null,
      until: until.toISOString(),
      code: trip.code,
    });
  });

  it('reservado más tarde hoy, con la hora de salida', async () => {
    const vehicle = await createVehicle(dataSource);
    // Uno o dos minutos después: así sigue siendo "hoy" salvo en los últimos minutos del día.
    const from = minutes(1);
    const trip = await tripOn(vehicle.id, from, minutes(2), 44);
    expect(await occupancyOf(vehicle.id)).toEqual({
      state: 'BOOKED_LATER',
      from: from.toISOString(),
      until: null,
      code: trip.code,
    });
  });

  it('en viaje mientras no registren la llegada, aunque ya pasó su hora de regreso', async () => {
    const vehicle = await createVehicle(dataSource);
    const until = minutes(-3 * 60);
    const trip = await tripOn(vehicle.id, minutes(-6 * 60), until, 46);
    await dataSource.query(
      `INSERT INTO trip_log (assignment_id, started_at, start_odometer, start_fuel_level)
       SELECT id, $2, 10000, 80 FROM reservation_assignment WHERE request_id = $1 AND active`,
      [trip.id, minutes(-6 * 60)],
    );
    expect(await occupancyOf(vehicle.id)).toEqual({
      state: 'IN_TRIP',
      from: null,
      until: until.toISOString(),
      code: trip.code,
    });

    // Al registrar la llegada queda libre otra vez.
    await dataSource.query(
      `UPDATE trip_log SET finished_at = now(), end_odometer = 10100, end_fuel_level = 50
        WHERE assignment_id = (SELECT id FROM reservation_assignment WHERE request_id = $1)`,
      [trip.id],
    );
    await dataSource.query(`UPDATE reservation_request SET status = 'COMPLETED' WHERE id = $1`, [
      trip.id,
    ]);
    expect((await occupancyOf(vehicle.id)).state).toBe('FREE');
  });

  it('bloqueado mientras dure un bloqueo vigente', async () => {
    const vehicle = await createVehicle(dataSource);
    const until = minutes(120);
    await dataSource.query(
      `INSERT INTO blackout (resource_id, period, reason, description)
       VALUES ($1, tstzrange($2, $3, '[)'), 'MAINTENANCE', 'Cambio de aceite')`,
      [vehicle.id, minutes(-30), until],
    );
    expect(await occupancyOf(vehicle.id)).toMatchObject({
      state: 'BLOCKED',
      until: until.toISOString(),
    });
  });

  it('una solicitud cancelada no ocupa', async () => {
    const vehicle = await createVehicle(dataSource);
    const trip = await tripOn(vehicle.id, minutes(-30), minutes(30), 48);
    await request(app.getHttpServer())
      .post(`${api}/reservations/${trip.id}/cancel`)
      .set(auth(adminToken))
      .expect(200);
    expect((await occupancyOf(vehicle.id)).state).toBe('FREE');
  });

  it('la lista de vehículos trae la ocupación de cada uno', async () => {
    const busy = await createVehicle(dataSource);
    const free = await createVehicle(dataSource);
    await tripOn(busy.id, minutes(-30), minutes(30), 50);
    const list = await request(app.getHttpServer())
      .get(`${api}/vehicles?limit=100`)
      .set(auth(adminToken))
      .expect(200);
    const state = (id: string) =>
      list.body.data.find((v: { id: string }) => v.id === id)?.occupancy.state;
    expect(state(busy.id)).toBe('BOOKED_NOW');
    expect(state(free.id)).toBe('FREE');
  });
});
