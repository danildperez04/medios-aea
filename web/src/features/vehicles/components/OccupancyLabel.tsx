import { Box } from '@mui/material';
import { brand } from '@/design-system/theme/theme';
import { occupancyText } from '../schemas/occupancy';
import type { Occupancy, OccupancyState } from '../services/vehicles.service';

/** Mismos colores que la agenda: en curso naranja, asignado verde, no disponible gris. */
const DOT: Record<OccupancyState, { fill: string; border: string }> = {
  IN_TRIP: { fill: brand.naranja, border: brand.naranjaFuerte },
  BOOKED_NOW: { fill: brand.verde, border: brand.verde },
  BOOKED_LATER: { fill: 'transparent', border: brand.verde },
  BLOCKED: { fill: brand.linea, border: brand.tintaSuave },
  FREE: { fill: 'transparent', border: brand.linea },
};

/** Qué hace el vehículo ahora mismo, con texto y no solo color. */
export function OccupancyLabel({ occupancy, now }: { occupancy: Occupancy; now?: Date }) {
  return (
    <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75 }}>
      <Box
        component="span"
        aria-hidden
        sx={{
          flexShrink: 0,
          width: 9,
          height: 9,
          borderRadius: '50%',
          bgcolor: DOT[occupancy.state].fill,
          border: `1.5px solid ${DOT[occupancy.state].border}`,
        }}
      />
      {occupancyText(occupancy, now)}
    </Box>
  );
}
