import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsNumber, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { Trim } from '#common/transformers/string.transformers.js';
import { StartTripDto } from './start-trip.dto.js';

/** Cuerpo de registrar la llegada (RF-23): mismos datos que la salida y lo del camino. */
export class FinishTripDto extends StartTripDto {
  @ApiPropertyOptional({ example: 20.5, description: 'Litros cargados durante el viaje' })
  @IsOptional()
  @IsNumber(
    { maxDecimalPlaces: 2 },
    { message: 'Los litros deben ser un número con hasta 2 decimales' },
  )
  @Min(0, { message: 'Los litros no pueden ser negativos' })
  @Max(9_999.99, { message: 'Los litros no son válidos' })
  fuelAddedLiters?: number;

  @ApiPropertyOptional({ example: 'Camino de tierra en mal estado después de Totogalpa' })
  @IsOptional()
  @Trim()
  @IsString({ message: 'Las observaciones deben ser texto' })
  @MaxLength(1000, { message: 'Las observaciones no pueden pasar de 1000 caracteres' })
  observations?: string;
}
