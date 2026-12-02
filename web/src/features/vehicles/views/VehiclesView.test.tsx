import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Occupancy, Vehicle } from '../services/vehicles.service';

const get = vi.fn();
vi.mock('@/app/services/api', () => ({
  api: { get: (...args: unknown[]) => get(...args), patch: vi.fn(), post: vi.fn() },
  ApiError: class ApiError extends Error {
    constructor(
      readonly status: number,
      message: string,
    ) {
      super(message);
    }
  },
}));

const { VehiclesView } = await import('./VehiclesView');

const vehicle = (id: string, name: string, occupancy: Partial<Occupancy>): Vehicle => ({
  id,
  name,
  status: 'AVAILABLE',
  notes: null,
  plate: `M ${id}`,
  brand: 'Toyota',
  model: 'Hilux',
  year: 2022,
  passengerCapacity: 4,
  fuelType: 'DIESEL',
  currentOdometer: 12_500,
  occupancy: { state: 'FREE', from: null, until: null, code: null, ...occupancy },
});

function renderView(rows: Vehicle[]) {
  get.mockResolvedValue({
    data: { data: rows, total: rows.length, page: 1, limit: 20, totalPages: 1 },
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <VehiclesView />
    </QueryClientProvider>,
  );
}

describe('VehiclesView: columna "Ahora" (#125)', () => {
  beforeEach(() => get.mockReset());

  it('muestra qué hace cada vehículo ahora, aparte de su estado administrativo', async () => {
    renderView([
      vehicle('1', 'Hilux blanca', {
        state: 'IN_TRIP',
        until: new Date(Date.now() + 3_600_000).toISOString(),
        code: 'SOL-2026-00042',
      }),
      vehicle('2', 'Prado', {}),
    ]);

    const hilux = (await screen.findByText('Hilux blanca')).closest('tr') as HTMLElement;
    expect(within(hilux).getByText(/^En viaje hasta .* \(SOL-2026-00042\)$/)).toBeVisible();
    // El estado sigue siendo administrativo, con el nombre nuevo.
    expect(within(hilux).getByText('En servicio')).toBeVisible();

    const prado = screen.getByText('Prado').closest('tr') as HTMLElement;
    expect(within(prado).getByText('Libre')).toBeVisible();
    expect(screen.getByRole('columnheader', { name: 'Ahora' })).toBeVisible();
  });
});

describe('VehiclesView: fuera de servicio y bloqueos (#126)', () => {
  beforeEach(() => get.mockReset());

  it('un vehículo sin fecha de regreso se ve "Fuera de servicio" y se puede volver a poner', async () => {
    renderView([{ ...vehicle('1', 'Hilux blanca', {}), status: 'MAINTENANCE' }]);

    const hilux = (await screen.findByText('Hilux blanca')).closest('tr') as HTMLElement;
    expect(within(hilux).getByText('Fuera de servicio')).toBeVisible();
    expect(
      within(hilux).getByRole('button', { name: 'Volver a poner en servicio Hilux blanca' }),
    ).toHaveAttribute('aria-pressed', 'true');
  });

  it('el botón explica cuándo usar un bloqueo en vez de sacarlo de servicio', async () => {
    renderView([vehicle('2', 'Prado', {})]);

    const button = await screen.findByRole('button', { name: 'Poner fuera de servicio Prado' });
    expect(button).toHaveAttribute('aria-pressed', 'false');

    await userEvent.hover(button);
    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      'Poner fuera de servicio, sin fecha de regreso. Si sabes cuándo vuelve, usa Bloqueos.',
    );
  });
});
