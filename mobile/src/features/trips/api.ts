import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '@/lib/api';

export type TripState = 'UPCOMING' | 'IN_PROGRESS' | 'FINISHED';

/** Un viaje que la persona conduce (`TripView` de la API, HU-20). */
export interface Trip {
  reservationId: string;
  code: string;
  state: TripState;
  purpose: string;
  destination: string;
  passengers: number;
  startsAt: string;
  endsAt: string;
  project: { code: string; name: string };
  requester: { fullName: string; phone: string | null };
  vehicle: {
    name: string;
    identifier: string;
    passengerCapacity: number | null;
    /** Último kilometraje registrado: la salida no puede marcar menos. */
    currentOdometer: number | null;
  };
  /** Desde cuándo se puede registrar la salida (HU-21). */
  startableFrom: string;
  log: TripLog | null;
}

/** Lo registrado en la bitácora (RF-22, RF-23). */
export interface TripLog {
  startedAt: string;
  startOdometer: number;
  startFuelLevel: number;
  finishedAt: string | null;
  endOdometer: number | null;
  endFuelLevel: number | null;
  fuelAddedLiters: number | null;
  observations: string | null;
  distance: number | null;
}

export interface StartTripInput {
  odometer: number;
  fuelLevel: number;
}

export interface FinishTripInput extends StartTripInput {
  fuelAddedLiters?: number;
  observations?: string;
}

/** Los viajes de hoy y próximos donde la persona está asignada como conductor (RN-16). */
export function useMyTrips() {
  return useQuery({
    queryKey: ['trips', 'mine'],
    queryFn: () => apiRequest<Trip[]>('/trips/mine'),
  });
}

/** Un viaje propio, por el id de su solicitud. */
export function useMyTrip(reservationId: string) {
  return useQuery({
    queryKey: ['trips', 'detail', reservationId],
    queryFn: () => apiRequest<Trip>(`/trips/mine/${reservationId}`),
  });
}

/**
 * Registra la salida o la llegada (HU-21). Al terminar actualiza el detalle con lo que
 * devuelve la API y refresca la lista de viajes y las solicitudes.
 */
function useTripStep<T>(reservationId: string, step: 'start' | 'finish') {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: T) =>
      apiRequest<Trip>(`/trips/mine/${reservationId}/${step}`, { method: 'POST', body: input }),
    onSuccess: (trip) => {
      queryClient.setQueryData(['trips', 'detail', reservationId], trip);
      void queryClient.invalidateQueries({ queryKey: ['trips', 'mine'] });
      void queryClient.invalidateQueries({ queryKey: ['reservations'] });
    },
  });
}

export const useStartTrip = (reservationId: string) =>
  useTripStep<StartTripInput>(reservationId, 'start');
export const useFinishTrip = (reservationId: string) =>
  useTripStep<FinishTripInput>(reservationId, 'finish');
