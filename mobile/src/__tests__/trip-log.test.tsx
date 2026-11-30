import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { Trip, TripLog } from '@/features/trips/api';
import { TripDetailScreen } from '@/features/trips/TripDetailScreen';
import { useSession } from '@/store/session';

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => undefined),
  deleteItemAsync: jest.fn(async () => undefined),
}));
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => true },
}));

// El viaje sale el 19/11 a las 8:00; la salida se registra desde las 6:00 (12:00 UTC).
const BEFORE = () => new Date('2026-11-19T11:00:00Z');
const READY = () => new Date('2026-11-19T13:00:00Z');

const startedLog: TripLog = {
  startedAt: '2026-11-19T13:05:00.000Z',
  startOdometer: 12_500,
  startFuelLevel: 75,
  finishedAt: null,
  endOdometer: null,
  endFuelLevel: null,
  fuelAddedLiters: null,
  observations: null,
  distance: null,
};

const trip = (overrides: Partial<Trip> = {}): Trip => ({
  reservationId: 'r1',
  code: 'SOL-2026-00042',
  state: 'UPCOMING',
  purpose: 'Taller de liderazgo',
  destination: 'El Rosario',
  passengers: 3,
  startsAt: '2026-11-19T14:00:00.000Z',
  endsAt: '2026-11-19T18:00:00.000Z',
  project: { code: 'PRY-AGUA', name: 'Agua segura' },
  requester: { fullName: 'Ana Martínez', phone: null },
  vehicle: {
    name: 'Hilux blanca',
    identifier: 'M 123-456',
    passengerCapacity: 4,
    currentOdometer: 12_500,
  },
  startableFrom: '2026-11-19T12:00:00.000Z',
  log: null,
  ...overrides,
});

type Reply = { status: number; body?: unknown };
/** API de mentira: el detalle responde `detail`; salida y llegada, lo que se indique. */
function fakeApi(
  detail: Trip,
  step: (path: string, body: unknown) => Reply = () => ({ status: 500 }),
) {
  globalThis.fetch = jest.fn((url: string, init: { method: string; body?: string }) => {
    const path = url.replace(/^.*\/api\/v1/, '');
    const reply =
      init.method === 'POST'
        ? step(path, init.body ? JSON.parse(init.body) : undefined)
        : { status: 200, body: detail };
    return Promise.resolve({
      ok: reply.status < 300,
      status: reply.status,
      text: () => Promise.resolve(reply.body === undefined ? '' : JSON.stringify(reply.body)),
    });
  }) as unknown as typeof fetch;
}
const posts = () =>
  (globalThis.fetch as jest.Mock).mock.calls
    .filter(([, init]: [string, { method: string }]) => init.method === 'POST')
    .map(([url, init]: [string, { body: string }]) => ({
      path: url.replace(/^.*\/api\/v1/, ''),
      body: JSON.parse(init.body),
    }));

async function renderAt(detail: Trip, now: () => Date) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await render(
    <QueryClientProvider client={client}>
      <TripDetailScreen reservationId="r1" now={now} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  useSession.setState({ token: 't', refreshToken: 'r', user: null, ready: true });
});

describe('registrar la salida (HU-21, RF-22)', () => {
  it('antes de tiempo dice desde cuándo se podrá', async () => {
    fakeApi(trip());
    await renderAt(trip(), BEFORE);
    expect(
      await screen.findByText(
        'Podrás registrar la salida desde el jueves 19 de noviembre, 6:00 a. m..',
      ),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Registrar salida' })).toBeNull();
  });

  it('propone el último kilometraje del vehículo y envía km y combustible', async () => {
    const started = trip({ state: 'IN_PROGRESS', log: startedLog });
    fakeApi(trip(), () => ({ status: 200, body: started }));
    await renderAt(trip(), READY);

    const km = await screen.findByLabelText('Kilometraje al salir');
    expect(km.props.value).toBe('12500');
    await fireEvent.press(screen.getByRole('radio', { name: 'Combustible: 3/4' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Registrar salida' }));

    await waitFor(() =>
      expect(posts()).toEqual([
        { path: '/trips/mine/r1/start', body: { odometer: 12_500, fuelLevel: 75 } },
      ]),
    );
    // Con la salida registrada aparece la llegada.
    expect(await screen.findByRole('button', { name: 'Registrar llegada' })).toBeTruthy();
    expect(screen.getByText(/12,500 km · combustible 3\/4/)).toBeTruthy();
  });

  it('no envía sin combustible ni con un km menor al del vehículo', async () => {
    fakeApi(trip());
    await renderAt(trip(), READY);
    await fireEvent.changeText(await screen.findByLabelText('Kilometraje al salir'), '12,400');
    await fireEvent.press(screen.getByRole('button', { name: 'Registrar salida' }));
    expect(
      screen.getByText('No puede ser menor que el último registrado (12,500 km)'),
    ).toBeTruthy();
    expect(screen.getByText('Elige cuánto combustible tiene')).toBeTruthy();
    expect(posts()).toHaveLength(0);
  });

  it('muestra el mensaje de la API', async () => {
    fakeApi(trip(), () => ({
      status: 409,
      body: { message: 'La salida de este viaje ya está registrada.' },
    }));
    await renderAt(trip(), READY);
    await fireEvent.press(await screen.findByRole('radio', { name: 'Combustible: Lleno' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Registrar salida' }));
    expect(await screen.findByText('La salida de este viaje ya está registrada.')).toBeTruthy();
  });
});

describe('registrar la llegada (HU-21, RF-23)', () => {
  const inProgress = trip({ state: 'IN_PROGRESS', log: startedLog });

  async function fillArrival(km: string) {
    await fireEvent.changeText(await screen.findByLabelText('Kilometraje al llegar'), km);
    await fireEvent.press(screen.getByRole('radio', { name: 'Combustible: 1/2' }));
    await fireEvent.changeText(screen.getByLabelText('Litros cargados'), '20,5');
    await fireEvent.changeText(screen.getByLabelText('Observaciones'), '  Camino en mal estado ');
    await fireEvent.press(screen.getByRole('button', { name: 'Registrar llegada' }));
  }

  it('pide confirmar con los km recorridos y después envía todo', async () => {
    const finished = trip({
      state: 'FINISHED',
      log: {
        ...startedLog,
        finishedAt: '2026-11-19T18:30:00.000Z',
        endOdometer: 12_642,
        endFuelLevel: 50,
        fuelAddedLiters: 20.5,
        observations: 'Camino en mal estado',
        distance: 142,
      },
    });
    fakeApi(inProgress, () => ({ status: 200, body: finished }));
    await renderAt(inProgress, READY);

    await fillArrival('12642');
    expect(
      screen.getByText(/¿Confirmas la llegada con 12,642 km\? Son 142 km recorridos/),
    ).toBeTruthy();
    expect(posts()).toHaveLength(0);

    await fireEvent.press(screen.getByRole('button', { name: 'Sí, registrar llegada' }));
    await waitFor(() =>
      expect(posts()).toEqual([
        {
          path: '/trips/mine/r1/finish',
          body: {
            odometer: 12_642,
            fuelLevel: 50,
            fuelAddedLiters: 20.5,
            observations: 'Camino en mal estado',
          },
        },
      ]),
    );
    expect(await screen.findByText('142 km recorridos')).toBeTruthy();
    expect(screen.getByText('Cargaste 20,5 litros.')).toBeTruthy();
    expect(screen.getByText('Viaje terminado.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Registrar llegada' })).toBeNull();
  });

  it('RN-11: no deja confirmar un km de llegada menor al de salida', async () => {
    fakeApi(inProgress);
    await renderAt(inProgress, READY);
    await fillArrival('12400');
    expect(screen.getByText('No puede ser menor que el de salida (12,500 km)')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Sí, registrar llegada' })).toBeNull();
  });

  it('se puede corregir antes de confirmar', async () => {
    fakeApi(inProgress);
    await renderAt(inProgress, READY);
    await fillArrival('12642');
    await fireEvent.press(screen.getByRole('button', { name: 'Corregir' }));
    expect(screen.getByRole('button', { name: 'Registrar llegada' })).toBeTruthy();
    expect(posts()).toHaveLength(0);
  });
});
