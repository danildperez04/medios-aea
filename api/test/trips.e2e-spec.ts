import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import request from 'supertest';
import { UserRole } from '#common/enums/domain.enums.js';
import { SessionService } from '#modules/auth/session.service.js';
import type { Driver } from '#modules/drivers/entities/driver.entity.js';
import { Notification } from '#modules/notifications/entities/notification.entity.js';
import type { Project } from '#modules/projects/entities/project.entity.js';
import type { User } from '#modules/users/entities/user.entity.js';
import { createE2eContext, destroyE2eContext, runMigrations } from './e2e-context.js';
import { createDriver, createProject, createUser, createVehicle, PASSWORD } from './fixtures.js';

/**
 * "Mis viajes" (HU-20, RF-21): los viajes son de quien está asignado como conductor,
 * tenga el rol que tenga (RN-16, ADR 0004).
 */
describe('Mis viajes (integracion)', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let project: Project;
  let admin: User;
  let adminToken: string;
  const api = '/api/v1';
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    const context = await createE2eContext();
    app = context.app;
    dataSource = context.dataSource;
    await runMigrations(dataSource);
    project = await createProject(dataSource);
    admin = await createUser(dataSource, UserRole.ADMIN);
    adminToken = await tokenOf(admin);
  }, 60_000);

  afterAll(async () => {
    if (app) await destroyE2eContext({ app, dataSource, moduleRef: null as never });
  });

  /** Con el servicio y no por HTTP: el login tiene un límite de 10 por minuto. */
  async function tokenOf(user: User): Promise<string> {
    const session = await app
      .get(SessionService)
      .start({ email: user.email, password: PASSWORD }, 'mobile');
    return session.accessToken;
  }

  /** Una persona con licencia, del rol pedido, y su token. */
  async function driverOf(role: UserRole, overrides: Partial<User> = {}) {
    const user = await createUser(dataSource, role, overrides);
    const driver = await createDriver(dataSource, '2035-12-31', user);
    return { user, driver, token: await tokenOf(user) };
  }

  /** Horario a `days` días de hoy, desde `hour` (hora de Managua) por 4 horas. */
  const window = (days: number, hour = 8) => {
    const start = new Date(Date.now() + days * 86_400_000);
    start.setUTCHours(hour + 6, 0, 0, 0);
    return {
      startsAt: start.toISOString(),
      endsAt: new Date(start.getTime() + 4 * 3_600_000).toISOString(),
    };
  };

  /** Solicitud de `requester` aprobada con un vehículo nuevo y `driver` al volante. */
  async function approvedTrip(requester: User, driver: Driver, days = 3, hour = 8) {
    const requesterToken = await tokenOf(requester);
    const created = await request(app.getHttpServer())
      .post(`${api}/reservations`)
      .set(auth(requesterToken))
      .send({
        projectId: project.id,
        purpose: 'Taller de liderazgo juvenil',
        destination: 'Comunidad El Rosario',
        passengers: 3,
        proposedDriverId: driver.id,
        ...window(days, hour),
      })
      .expect(201);
    const vehicle = await createVehicle(dataSource);
    await request(app.getHttpServer())
      .post(`${api}/reservations/${created.body.id}/approve`)
      .set(auth(adminToken))
      .send({ resourceId: vehicle.id })
      .expect(200);
    return { ...(created.body as { id: string; code: string }), resourceId: vehicle.id };
  }

  /** Mueve un viaje ya aprobado a otro horario, como si se hubiera pedido antes. */
  async function moveTo(reservationId: string, startsAt: Date, endsAt: Date) {
    await dataSource.query(
      `UPDATE reservation_request SET starts_at = $2, ends_at = $3 WHERE id = $1`,
      [reservationId, startsAt, endsAt],
    );
    await dataSource.query(
      `UPDATE reservation_assignment SET period = tstzrange($2, $3, '[)')
        WHERE request_id = $1 AND active`,
      [reservationId, startsAt, endsAt],
    );
  }

  const mine = (token: string) =>
    request(app.getHttpServer()).get(`${api}/trips/mine`).set(auth(token)).expect(200);
  const codes = (response: request.Response) =>
    response.body.map((trip: { code: string }) => trip.code);

  it('un técnico que conduce ve el viaje; quien lo pidió y no conduce, no', async () => {
    const ana = await driverOf(UserRole.REQUESTER, { phone: '8888-0001' });
    const luis = await driverOf(UserRole.REQUESTER);
    const trip = await approvedTrip(ana.user, luis.driver);

    const luisTrips = await mine(luis.token);
    expect(codes(luisTrips)).toEqual([trip.code]);
    expect(luisTrips.body[0]).toMatchObject({
      reservationId: trip.id,
      state: 'UPCOMING',
      destination: 'Comunidad El Rosario',
      passengers: 3,
      requester: { fullName: ana.user.fullName, phone: '8888-0001' },
      project: { code: project.code },
      log: null,
    });
    expect(luisTrips.body[0].vehicle.identifier).toEqual(expect.any(String));

    expect(codes(await mine(ana.token))).toEqual([]);
  });

  it.each([UserRole.ADMIN, UserRole.DRIVER])(
    'también ve sus viajes quien tiene rol %s',
    async (role) => {
      const requester = (await driverOf(UserRole.REQUESTER)).user;
      const person = await driverOf(role);
      const trip = await approvedTrip(requester, person.driver);
      expect(codes(await mine(person.token))).toEqual([trip.code]);
    },
  );

  it('los de hoy y los próximos, del más cercano al más lejano; los de ayer no', async () => {
    const luis = await driverOf(UserRole.REQUESTER);
    const requester = (await driverOf(UserRole.REQUESTER)).user;
    const later = await approvedTrip(requester, luis.driver, 5);
    const sooner = await approvedTrip(requester, luis.driver, 2);
    const earlierToday = await approvedTrip(requester, luis.driver, 7);
    const yesterday = await approvedTrip(requester, luis.driver, 9);

    // Uno de hoy que ya terminó su horario sigue en la lista: es de hoy.
    const startOfToday = new Date(
      `${new Date(Date.now() - 6 * 3_600_000).toISOString().slice(0, 10)}T00:00:00-06:00`,
    );
    await moveTo(
      earlierToday.id,
      new Date(startOfToday.getTime() + 60_000),
      new Date(startOfToday.getTime() + 120_000),
    );
    await moveTo(
      yesterday.id,
      new Date(startOfToday.getTime() - 5 * 3_600_000),
      new Date(startOfToday.getTime() - 3_600_000),
    );

    expect(codes(await mine(luis.token))).toEqual([earlierToday.code, sooner.code, later.code]);
  });

  it('un viaje en curso aparece aunque haya pasado su hora de regreso', async () => {
    const luis = await driverOf(UserRole.REQUESTER);
    const requester = (await driverOf(UserRole.REQUESTER)).user;
    const trip = await approvedTrip(requester, luis.driver, 11);
    const twoDaysAgo = Date.now() - 2 * 86_400_000;
    await moveTo(trip.id, new Date(twoDaysAgo), new Date(twoDaysAgo + 3_600_000));
    await dataSource.query(
      `INSERT INTO trip_log (assignment_id, started_at, start_odometer, start_fuel_level)
       SELECT id, $2, 1000, 80 FROM reservation_assignment WHERE request_id = $1 AND active`,
      [trip.id, new Date(twoDaysAgo)],
    );

    const trips = await mine(luis.token);
    expect(codes(trips)).toEqual([trip.code]);
    expect(trips.body[0]).toMatchObject({ state: 'IN_PROGRESS', log: { finishedAt: null } });
  });

  it('una solicitud cancelada o un viaje reasignado a otra persona sale de la lista', async () => {
    const luis = await driverOf(UserRole.REQUESTER);
    const marta = await driverOf(UserRole.REQUESTER);
    const requester = (await driverOf(UserRole.REQUESTER)).user;
    const cancelled = await approvedTrip(requester, luis.driver, 13);
    const reassigned = await approvedTrip(requester, luis.driver, 15);

    await request(app.getHttpServer())
      .post(`${api}/reservations/${cancelled.id}/cancel`)
      .set(auth(adminToken))
      .expect(200);
    await request(app.getHttpServer())
      .post(`${api}/reservations/${reassigned.id}/reassign`)
      .set(auth(adminToken))
      .send({ driverId: marta.driver.id })
      .expect(200);

    expect(codes(await mine(luis.token))).toEqual([]);
    expect(codes(await mine(marta.token))).toEqual([reassigned.code]);
  });

  it('el viaje se sigue viendo aunque la licencia venza después de asignarlo', async () => {
    const luis = await driverOf(UserRole.REQUESTER);
    const requester = (await driverOf(UserRole.REQUESTER)).user;
    const trip = await approvedTrip(requester, luis.driver, 17);
    await dataSource.query(`UPDATE driver SET license_expiry = '2020-01-01' WHERE id = $1`, [
      luis.driver.id,
    ]);
    expect(codes(await mine(luis.token))).toEqual([trip.code]);
  });

  describe('un viaje por su solicitud', () => {
    it('quien conduce lo abre; quien no, recibe 404 aunque lo haya pedido', async () => {
      const ana = await driverOf(UserRole.REQUESTER);
      const luis = await driverOf(UserRole.REQUESTER);
      const trip = await approvedTrip(ana.user, luis.driver, 19);

      const own = await request(app.getHttpServer())
        .get(`${api}/trips/mine/${trip.id}`)
        .set(auth(luis.token))
        .expect(200);
      expect(own.body.code).toBe(trip.code);

      const notMine = await request(app.getHttpServer())
        .get(`${api}/trips/mine/${trip.id}`)
        .set(auth(ana.token))
        .expect(404);
      expect(notMine.body.message).toBe('No tienes asignado ese viaje.');
    });

    it('sin sesión responde 401 y con un id que no es uuid, 400', async () => {
      await request(app.getHttpServer()).get(`${api}/trips/mine`).expect(401);
      const luis = await driverOf(UserRole.REQUESTER);
      await request(app.getHttpServer())
        .get(`${api}/trips/mine/no-es-un-uuid`)
        .set(auth(luis.token))
        .expect(400);
    });
  });

  describe('avisos para quien conduce', () => {
    const noticesAbout = async (userId: string, reservationId: string) =>
      (await dataSource.getRepository(Notification).findBy({ userId }))
        .filter((n) => n.data?.reservationId === reservationId)
        .map((n) => ({ title: n.title, audience: n.data?.audience ?? null }));

    it('el aviso de asignación lleva al viaje y el de quien deja de conducir, a la bandeja', async () => {
      const ana = await driverOf(UserRole.REQUESTER);
      const luis = await driverOf(UserRole.REQUESTER);
      const marta = await driverOf(UserRole.REQUESTER);
      const trip = await approvedTrip(ana.user, luis.driver, 21);
      await request(app.getHttpServer())
        .post(`${api}/reservations/${trip.id}/reassign`)
        .set(auth(adminToken))
        .send({ driverId: marta.driver.id })
        .expect(200);

      expect(await noticesAbout(luis.user.id, trip.id)).toEqual(
        expect.arrayContaining([
          { title: `Tienes un viaje asignado: ${trip.code}`, audience: 'DRIVER' },
          { title: `Ya no conduces el viaje ${trip.code}`, audience: 'FORMER_DRIVER' },
        ]),
      );
      expect(await noticesAbout(marta.user.id, trip.id)).toEqual([
        { title: `Tienes un viaje asignado: ${trip.code}`, audience: 'DRIVER' },
      ]);
      // A quien pidió no se le marca: abre su solicitud.
      expect((await noticesAbout(ana.user.id, trip.id)).every((n) => n.audience === null)).toBe(
        true,
      );
    });
  });

  describe('bitácora de salida y llegada (HU-21)', () => {
    /** Viaje aprobado que sale en una hora: ya se puede registrar la salida. */
    async function tripLeavingSoon(requester: User, driver: Driver) {
      const trip = await approvedTrip(requester, driver, 23);
      const startsAt = new Date(Date.now() + 3_600_000);
      await moveTo(trip.id, startsAt, new Date(startsAt.getTime() + 4 * 3_600_000));
      return trip;
    }
    const start = (token: string, id: string, body: object) =>
      request(app.getHttpServer())
        .post(`${api}/trips/mine/${id}/start`)
        .set(auth(token))
        .send(body);
    const finish = (token: string, id: string, body: object) =>
      request(app.getHttpServer())
        .post(`${api}/trips/mine/${id}/finish`)
        .set(auth(token))
        .send(body);
    const odometerOf = async (resourceId: string) =>
      Number(
        (
          await dataSource.query<{ current_odometer: number }[]>(
            `SELECT current_odometer FROM vehicle WHERE resource_id = $1`,
            [resourceId],
          )
        )[0].current_odometer,
      );
    const setOdometer = (resourceId: string, km: number) =>
      dataSource.query(`UPDATE vehicle SET current_odometer = $2 WHERE resource_id = $1`, [
        resourceId,
        km,
      ]);
    const statusOf = async (id: string) =>
      (
        await dataSource.query<{ status: string }[]>(
          `SELECT status FROM reservation_request WHERE id = $1`,
          [id],
        )
      )[0].status;

    it('PT-20: sale, llega, la solicitud queda COMPLETED y el vehículo con el km nuevo', async () => {
      const ana = await driverOf(UserRole.REQUESTER);
      const luis = await driverOf(UserRole.REQUESTER);
      const trip = await tripLeavingSoon(ana.user, luis.driver);
      await setOdometer(trip.resourceId, 12_500);

      const started = await start(luis.token, trip.id, { odometer: 12_500, fuelLevel: 75 }).expect(
        200,
      );
      expect(started.body).toMatchObject({
        state: 'IN_PROGRESS',
        log: { startOdometer: 12_500, startFuelLevel: 75, finishedAt: null, distance: null },
      });
      // Una vez en curso, ya no se cancela ni se reasigna (RN-13).
      await request(app.getHttpServer())
        .post(`${api}/reservations/${trip.id}/cancel`)
        .set(auth(adminToken))
        .expect(409);

      const finished = await finish(luis.token, trip.id, {
        odometer: 12_642,
        fuelLevel: 50,
        fuelAddedLiters: 20.5,
        observations: '  Camino de tierra en mal estado  ',
      }).expect(200);
      expect(finished.body).toMatchObject({
        state: 'FINISHED',
        log: {
          endOdometer: 12_642,
          endFuelLevel: 50,
          fuelAddedLiters: 20.5,
          observations: 'Camino de tierra en mal estado',
          distance: 142,
        },
      });

      expect(await statusOf(trip.id)).toBe('COMPLETED');
      expect(await odometerOf(trip.resourceId)).toBe(12_642);
      // Ya no está entre los viajes de hoy y próximos.
      expect(codes(await mine(luis.token))).not.toContain(trip.code);

      const [audit] = await dataSource.query<
        { action: string; actor_id: string; payload: object }[]
      >(
        `SELECT action, actor_id, payload FROM audit_log WHERE entity_id = $1 AND action = 'COMPLETE'`,
        [trip.id],
      );
      expect(audit).toMatchObject({ actor_id: luis.user.id, payload: { distance: 142 } });
      const notices = await dataSource.getRepository(Notification).findBy({ userId: ana.user.id });
      expect(notices.map((n) => n.title)).toContain(`Viaje ${trip.code} completado`);

      // El historial del panel lo cuenta (HU-15).
      const history = await request(app.getHttpServer())
        .get(`${api}/reservations/${trip.id}/history`)
        .set(auth(adminToken))
        .expect(200);
      expect(history.body.at(-1)).toMatchObject({
        action: 'COMPLETE',
        detail: 'Registró la llegada: 142 km recorridos (de 12,500 a 12,642).',
      });
    });

    it('la salida no se registra antes de tiempo', async () => {
      const luis = await driverOf(UserRole.REQUESTER);
      const requester = (await driverOf(UserRole.REQUESTER)).user;
      const trip = await approvedTrip(requester, luis.driver, 25);
      const response = await start(luis.token, trip.id, { odometer: 0, fuelLevel: 50 }).expect(409);
      expect(response.body.message).toMatch(
        /^Todavía es temprano: podrás registrar la salida desde el/,
      );
    });

    it('el km de salida no baja del que registra el vehículo; el de llegada, del de salida', async () => {
      const luis = await driverOf(UserRole.REQUESTER);
      const requester = (await driverOf(UserRole.REQUESTER)).user;
      const trip = await tripLeavingSoon(requester, luis.driver);
      await setOdometer(trip.resourceId, 8_000);

      const low = await start(luis.token, trip.id, { odometer: 7_999, fuelLevel: 50 }).expect(400);
      expect(low.body.message).toMatch(/último registrado del vehículo \(8,000 km\)/);
      await start(luis.token, trip.id, { odometer: 8_010, fuelLevel: 50 }).expect(200);

      const back = await finish(luis.token, trip.id, { odometer: 8_005, fuelLevel: 40 }).expect(
        400,
      );
      expect(back.body.message).toMatch(/menor que el de salida \(8,010 km\)/);
      expect(await statusOf(trip.id)).toBe('APPROVED');
      expect(await odometerOf(trip.resourceId)).toBe(8_000);
    });

    it('el kilometraje del vehículo nunca retrocede', async () => {
      const luis = await driverOf(UserRole.REQUESTER);
      const requester = (await driverOf(UserRole.REQUESTER)).user;
      const trip = await tripLeavingSoon(requester, luis.driver);
      await setOdometer(trip.resourceId, 1_000);
      await start(luis.token, trip.id, { odometer: 1_000, fuelLevel: 50 }).expect(200);
      // Mientras tanto, otro registro subió el vehículo más allá de esta llegada.
      await setOdometer(trip.resourceId, 5_000);
      await finish(luis.token, trip.id, { odometer: 1_200, fuelLevel: 40 }).expect(200);
      expect(await odometerOf(trip.resourceId)).toBe(5_000);
    });

    it('cada paso se registra una sola vez y en orden', async () => {
      const luis = await driverOf(UserRole.REQUESTER);
      const requester = (await driverOf(UserRole.REQUESTER)).user;
      const trip = await tripLeavingSoon(requester, luis.driver);

      const early = await finish(luis.token, trip.id, { odometer: 10_010, fuelLevel: 50 }).expect(
        409,
      );
      expect(early.body.message).toBe('Primero registra la salida del viaje.');
      await start(luis.token, trip.id, { odometer: 10_000, fuelLevel: 50 }).expect(200);
      const twice = await start(luis.token, trip.id, { odometer: 10_000, fuelLevel: 50 }).expect(
        409,
      );
      expect(twice.body.message).toBe('La salida de este viaje ya está registrada.');
      await finish(luis.token, trip.id, { odometer: 10_010, fuelLevel: 50 }).expect(200);
      const again = await finish(luis.token, trip.id, { odometer: 10_020, fuelLevel: 50 }).expect(
        409,
      );
      expect(again.body.message).toBe('Este viaje ya terminó.');
    });

    it('solo quien conduce registra: quien pidió el viaje o la coordinación reciben 404', async () => {
      const ana = await driverOf(UserRole.REQUESTER);
      const luis = await driverOf(UserRole.REQUESTER);
      const trip = await tripLeavingSoon(ana.user, luis.driver);
      await start(ana.token, trip.id, { odometer: 0, fuelLevel: 50 }).expect(404);
      await start(adminToken, trip.id, { odometer: 0, fuelLevel: 50 }).expect(404);
      expect(await statusOf(trip.id)).toBe('APPROVED');
    });

    it('rechaza datos fuera de rango (400)', async () => {
      const luis = await driverOf(UserRole.REQUESTER);
      const requester = (await driverOf(UserRole.REQUESTER)).user;
      const trip = await tripLeavingSoon(requester, luis.driver);
      await start(luis.token, trip.id, { odometer: -1, fuelLevel: 50 }).expect(400);
      await start(luis.token, trip.id, { odometer: 10_010, fuelLevel: 101 }).expect(400);
      await start(luis.token, trip.id, { odometer: 10_010.5, fuelLevel: 50 }).expect(400);
      await start(luis.token, trip.id, { odometer: 10_010, fuelLevel: 50 }).expect(200);
      await finish(luis.token, trip.id, {
        odometer: 10_020,
        fuelLevel: 50,
        fuelAddedLiters: 1.234,
      }).expect(400);
      await finish(luis.token, trip.id, {
        odometer: 10_020,
        fuelLevel: 50,
        observations: 'x'.repeat(1001),
      }).expect(400);
    });

    it('si cancelan mientras sale, solo una de las dos cosas ocurre', async () => {
      const luis = await driverOf(UserRole.REQUESTER);
      const requester = (await driverOf(UserRole.REQUESTER)).user;
      const trip = await tripLeavingSoon(requester, luis.driver);
      const [started, cancelled] = await Promise.all([
        start(luis.token, trip.id, { odometer: 10_000, fuelLevel: 50 }),
        request(app.getHttpServer())
          .post(`${api}/reservations/${trip.id}/cancel`)
          .set(auth(adminToken)),
      ]);
      const statuses = [started.status, cancelled.status].sort();
      // O salió y la cancelación llega tarde (409), o se canceló y ya no hay viaje (404).
      expect([
        [200, 409],
        [200, 404],
      ]).toContainEqual(statuses);
      const final = await statusOf(trip.id);
      expect(final).toBe(started.status === 200 ? 'APPROVED' : 'CANCELLED');
    });
  });
});
