import { Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, fonts, spacing, touchTarget, type } from '@/lib/theme';

/** Como se lee el indicador del tablero: en cuartos, no en porcentajes. */
export const FUEL_LEVELS = [
  { value: 0, label: 'Vacío' },
  { value: 25, label: '1/4' },
  { value: 50, label: '1/2' },
  { value: 75, label: '3/4' },
  { value: 100, label: 'Lleno' },
] as const;

export function fuelLabel(level: number): string {
  return FUEL_LEVELS.find((option) => option.value === level)?.label ?? `${level} %`;
}

interface Props {
  label: string;
  value: number | null;
  onChange: (value: number) => void;
  error?: string;
}

/** Nivel de combustible con cinco botones grandes, para elegir de un toque en el vehículo. */
export function FuelLevelPicker({ label, value, onChange, error }: Props) {
  return (
    <View>
      <Text style={styles.label}>{label}</Text>
      <View style={styles.row} accessibilityRole="radiogroup" accessibilityLabel={label}>
        {FUEL_LEVELS.map((option) => {
          const selected = option.value === value;
          return (
            <Pressable
              key={option.value}
              onPress={() => onChange(option.value)}
              style={[styles.option, selected ? styles.selected : null]}
              accessibilityRole="radio"
              accessibilityState={{ checked: selected }}
              accessibilityLabel={`Combustible: ${option.label}`}
            >
              <Text style={[styles.text, selected ? styles.selectedText : null]}>
                {option.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  label: {
    fontFamily: fonts.semibold,
    fontSize: type.small,
    color: colors.negroLavado,
    marginTop: spacing.md,
  },
  row: { flexDirection: 'row', gap: spacing.xs, marginTop: spacing.xs },
  option: {
    flex: 1,
    minHeight: touchTarget,
    borderWidth: 1.5,
    borderColor: '#CFC5BB',
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  selected: { backgroundColor: colors.negroLavado, borderColor: colors.negroLavado },
  text: { fontFamily: fonts.semibold, fontSize: type.small, color: colors.negroLavado },
  selectedText: { color: colors.blanco },
  error: {
    fontFamily: fonts.regular,
    color: colors.negroLavado,
    fontSize: type.small,
    marginTop: spacing.xs,
  },
});
