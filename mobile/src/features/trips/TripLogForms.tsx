import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { formatKm, formatMoment } from '@/lib/managua';
import { colors, fonts, spacing, touchTarget, type } from '@/lib/theme';
import { useFinishTrip, useStartTrip, type Trip, type TripLog } from './api';
import { fuelLabel, FuelLevelPicker } from './FuelLevelPicker';

/** Kilómetros escritos en el teclado numérico; acepta "12,642" y "12642". */
function parseKm(raw: string): number | null {
  const digits = raw.replace(/[\s,.]/g, '');
  return /^\d{1,7}$/.test(digits) ? Number(digits) : null;
}

/** Litros con coma o punto decimal, hasta dos decimales. */
function parseLiters(raw: string): number | null | undefined {
  const value = raw.trim().replace(',', '.');
  if (!value) return undefined;
  return /^\d{1,4}(\.\d{1,2})?$/.test(value) ? Number(value) : null;
}

/** Registrar la salida (RF-22): kilometraje y combustible. */
export function StartTripForm({ trip }: { trip: Trip }) {
  const start = useStartTrip(trip.reservationId);
  const minimum = trip.vehicle.currentOdometer ?? 0;
  const [km, setKm] = useState(trip.vehicle.currentOdometer === null ? '' : String(minimum));
  const [fuel, setFuel] = useState<number | null>(null);
  const [errors, setErrors] = useState<{ km?: string; fuel?: string }>({});

  const submit = () => {
    const odometer = parseKm(km);
    const next = {
      km:
        odometer === null
          ? 'Escribe el kilometraje que marca el tablero'
          : odometer < minimum
            ? `No puede ser menor que el último registrado (${formatKm(minimum)} km)`
            : undefined,
      fuel: fuel === null ? 'Elige cuánto combustible tiene' : undefined,
    };
    setErrors(next);
    if (next.km || next.fuel || odometer === null || fuel === null) return;
    start.mutate({ odometer, fuelLevel: fuel });
  };

  return (
    <View style={styles.box}>
      <Text style={styles.title} accessibilityRole="header">
        Registrar salida
      </Text>
      <KmField label="Kilometraje al salir" value={km} onChange={setKm} error={errors.km} />
      <FuelLevelPicker
        label="Combustible al salir"
        value={fuel}
        onChange={setFuel}
        error={errors.fuel}
      />
      <ApiError message={start.error?.message} />
      <Submit label="Registrar salida" pending={start.isPending} onPress={submit} />
    </View>
  );
}

/** Registrar la llegada (RF-23): kilometraje, combustible, litros cargados y observaciones. */
export function FinishTripForm({ trip, log }: { trip: Trip; log: TripLog }) {
  const finish = useFinishTrip(trip.reservationId);
  const [km, setKm] = useState('');
  const [fuel, setFuel] = useState<number | null>(null);
  const [liters, setLiters] = useState('');
  const [observations, setObservations] = useState('');
  const [errors, setErrors] = useState<{ km?: string; fuel?: string; liters?: string }>({});
  const [confirming, setConfirming] = useState<{
    odometer: number;
    fuel: number;
    liters?: number;
  } | null>(null);

  const review = () => {
    const odometer = parseKm(km);
    const added = parseLiters(liters);
    const next = {
      km:
        odometer === null
          ? 'Escribe el kilometraje que marca el tablero'
          : odometer < log.startOdometer
            ? `No puede ser menor que el de salida (${formatKm(log.startOdometer)} km)`
            : undefined,
      fuel: fuel === null ? 'Elige cuánto combustible tiene' : undefined,
      liters: added === null ? 'Escribe los litros con hasta dos decimales, como 20,5' : undefined,
    };
    setErrors(next);
    if (next.km || next.fuel || next.liters || odometer === null || fuel === null) return;
    finish.reset();
    setConfirming({ odometer, fuel, liters: added ?? undefined });
  };

  const send = () => {
    if (!confirming) return;
    finish.mutate({
      odometer: confirming.odometer,
      fuelLevel: confirming.fuel,
      fuelAddedLiters: confirming.liters,
      observations: observations.trim() || undefined,
    });
  };

  return (
    <View style={styles.box}>
      <Text style={styles.title} accessibilityRole="header">
        Registrar llegada
      </Text>
      <KmField label="Kilometraje al llegar" value={km} onChange={setKm} error={errors.km} />
      <FuelLevelPicker
        label="Combustible al llegar"
        value={fuel}
        onChange={setFuel}
        error={errors.fuel}
      />
      <Text style={styles.label}>Litros cargados en el camino (si cargaste)</Text>
      <TextInput
        style={[styles.input, errors.liters && styles.inputError]}
        value={liters}
        onChangeText={setLiters}
        keyboardType="decimal-pad"
        placeholder="0"
        placeholderTextColor={colors.tintaSuave}
        accessibilityLabel="Litros cargados"
      />
      {errors.liters ? <Text style={styles.error}>{errors.liters}</Text> : null}
      <Text style={styles.label}>Observaciones</Text>
      <TextInput
        style={[styles.input, styles.multiline]}
        value={observations}
        onChangeText={setObservations}
        multiline
        maxLength={1000}
        placeholder="Estado del camino, del vehículo, algo que la coordinación deba saber"
        placeholderTextColor={colors.tintaSuave}
        accessibilityLabel="Observaciones"
      />

      {confirming ? (
        <View style={styles.confirm}>
          <Text style={styles.body}>
            ¿Confirmas la llegada con {formatKm(confirming.odometer)} km? Son{' '}
            {formatKm(confirming.odometer - log.startOdometer)} km recorridos. Después no se puede
            cambiar.
          </Text>
          <ApiError message={finish.error?.message} />
          <Submit label="Sí, registrar llegada" pending={finish.isPending} onPress={send} />
          <Pressable
            style={styles.secondary}
            onPress={() => setConfirming(null)}
            disabled={finish.isPending}
            accessibilityRole="button"
          >
            <Text style={styles.secondaryText}>Corregir</Text>
          </Pressable>
        </View>
      ) : (
        <Submit label="Registrar llegada" pending={false} onPress={review} />
      )}
    </View>
  );
}

/** Lo registrado: salida y, si ya llegó, llegada y kilómetros recorridos. */
export function TripLogSummary({ log }: { log: TripLog }) {
  return (
    <View style={styles.summary}>
      <Text style={styles.summaryTitle}>Salida</Text>
      <Text style={styles.body}>
        {formatMoment(log.startedAt)} · {formatKm(log.startOdometer)} km · combustible{' '}
        {fuelLabel(log.startFuelLevel)}
      </Text>
      {log.finishedAt && log.endOdometer !== null && log.endFuelLevel !== null ? (
        <>
          <Text style={styles.summaryTitle}>Llegada</Text>
          <Text style={styles.body}>
            {formatMoment(log.finishedAt)} · {formatKm(log.endOdometer)} km · combustible{' '}
            {fuelLabel(log.endFuelLevel)}
          </Text>
          <Text style={styles.distance}>{formatKm(log.distance ?? 0)} km recorridos</Text>
          {log.fuelAddedLiters ? (
            <Text style={styles.body}>
              Cargaste {String(log.fuelAddedLiters).replace('.', ',')} litros.
            </Text>
          ) : null}
          {log.observations ? <Text style={styles.body}>{log.observations}</Text> : null}
        </>
      ) : null}
    </View>
  );
}

function KmField(props: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  error?: string;
}) {
  return (
    <View>
      <Text style={styles.label}>{props.label}</Text>
      <TextInput
        style={[styles.input, props.error && styles.inputError]}
        value={props.value}
        onChangeText={props.onChange}
        keyboardType="number-pad"
        accessibilityLabel={props.label}
      />
      {props.error ? <Text style={styles.error}>{props.error}</Text> : null}
    </View>
  );
}

function ApiError({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <View style={styles.alert} accessibilityRole="alert">
      <Text style={styles.alertText}>{message}</Text>
    </View>
  );
}

function Submit({
  label,
  pending,
  onPress,
}: {
  label: string;
  pending: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      style={({ pressed }) => [styles.button, pressed && styles.buttonPressed]}
      onPress={onPress}
      disabled={pending}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      {pending ? (
        <ActivityIndicator color={colors.negroLavado} />
      ) : (
        <Text style={styles.buttonText}>{label}</Text>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  box: {
    marginTop: spacing.lg,
    paddingTop: spacing.md,
    borderTopWidth: 1,
    borderTopColor: colors.negroLavado,
  },
  title: { fontFamily: fonts.semibold, fontSize: 20, color: colors.negroLavado },
  label: {
    fontFamily: fonts.semibold,
    fontSize: type.small,
    color: colors.negroLavado,
    marginTop: spacing.md,
  },
  input: {
    minHeight: touchTarget,
    borderWidth: 1.5,
    borderColor: '#CFC5BB',
    borderRadius: 6,
    paddingHorizontal: spacing.md,
    fontFamily: fonts.regular,
    fontSize: type.body,
    color: colors.negroLavado,
    marginTop: spacing.xs,
  },
  multiline: { minHeight: 88, paddingTop: spacing.sm, textAlignVertical: 'top' },
  inputError: { borderColor: colors.naranjaFuerte },
  error: {
    fontFamily: fonts.regular,
    color: colors.negroLavado,
    fontSize: type.small,
    marginTop: spacing.xs,
  },
  alert: {
    marginTop: spacing.md,
    padding: spacing.md,
    borderWidth: 1.5,
    borderColor: colors.naranjaFuerte,
    backgroundColor: '#FDECEB',
    borderRadius: 6,
  },
  alertText: { fontFamily: fonts.regular, fontSize: type.small, color: colors.negroLavado },
  button: {
    minHeight: touchTarget + 4,
    backgroundColor: colors.naranja,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: spacing.lg,
  },
  buttonPressed: { backgroundColor: '#EF6E46' },
  buttonText: { fontFamily: fonts.semibold, fontSize: type.body, color: colors.negroLavado },
  confirm: {
    marginTop: spacing.lg,
    padding: spacing.md,
    borderWidth: 1.5,
    borderColor: colors.naranjaFuerte,
    borderRadius: 6,
  },
  secondary: {
    minHeight: touchTarget,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: spacing.sm,
  },
  secondaryText: { fontFamily: fonts.semibold, fontSize: type.body, color: colors.turquesaFuerte },
  summary: {
    marginTop: spacing.lg,
    padding: spacing.md,
    borderRadius: 6,
    backgroundColor: colors.crema,
    gap: spacing.xs,
  },
  summaryTitle: { fontFamily: fonts.semibold, fontSize: type.small, color: colors.negroLavado },
  body: {
    fontFamily: fonts.regular,
    fontSize: type.body,
    lineHeight: 25,
    color: colors.negroLavado,
  },
  distance: { fontFamily: fonts.semibold, fontSize: type.body, color: colors.negroLavado },
});
