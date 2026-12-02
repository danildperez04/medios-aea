import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const get = vi.fn();
vi.mock('@/app/services/api', () => ({
  api: { get: (...args: unknown[]) => get(...args) },
  ApiError: class ApiError extends Error {},
}));

const { DashboardView } = await import('./DashboardView');

const day = (hours: number) => {
  const start = new Date();
  start.setHours(hours, 0, 0, 0);
  return start.toISOString();
};

/** Dos medios en la agenda; ninguno con el estado en mantenimiento. */
const agenda = {
  from: day(0),
  to: day(24),
  rows: [
    {
      id: 'r-1',
      type: 'VEHICLE',
      name: 'Hilux blanca',
      status: 'AVAILABLE',
      identifier: 'M 1',
      blocks: [],
    },
    {
      id: 'r-2',
      type: 'VEHICLE',
      name: 'Prado',
      status: 'AVAILABLE',
      identifier: 'M 2',
      blocks: [
        { id: 'b-1', start: day(0), end: day(23), state: 'UNAVAILABLE', label: 'Mantenimiento' },
      ],
    },
  ],
};

function renderView(maintenance: unknown[]) {
  get.mockImplementation((url: string) => {
    if (url === '/vehicles/maintenance') return Promise.resolve({ data: maintenance });
    if (url === '/drivers') {
      return Promise.resolve({ data: { data: [], total: 0, page: 1, limit: 5, totalPages: 0 } });
    }
    return Promise.resolve({ data: agenda });
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <DashboardView />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('DashboardView: vehículos en mantenimiento (#126)', () => {
  beforeEach(() => get.mockReset());

  it('cuenta lo que dice la API, también los bloqueados por mantenimiento', async () => {
    renderView([
      {
        id: 'r-2',
        name: 'Prado',
        plate: 'M 2',
        source: 'BLACKOUT',
        from: day(0),
        until: day(23),
        description: 'Frenos',
      },
    ]);

    expect(await screen.findByText('2 medios en servicio, 1 en mantenimiento.')).toBeVisible();
    expect(get).toHaveBeenCalledWith('/vehicles/maintenance');
  });

  it('sin vehículos en mantenimiento no lo menciona', async () => {
    renderView([]);
    expect(await screen.findByText('2 medios en servicio.')).toBeVisible();
  });
});
