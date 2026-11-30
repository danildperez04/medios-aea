import { ApiProperty } from '@nestjs/swagger';
import { IsInt, Max, Min } from 'class-validator';

/** Cuerpo de registrar la salida (RF-22). */
export class StartTripDto {
  @ApiProperty({ example: 12500, description: 'Kilometraje del vehículo al salir' })
  @IsInt({ message: 'El kilometraje debe ser un número entero' })
  @Min(0, { message: 'El kilometraje no puede ser negativo' })
  @Max(9_999_999, { message: 'El kilometraje no es válido' })
  odometer: number;

  @ApiProperty({ example: 75, description: 'Combustible en el tanque, en porcentaje' })
  @IsInt({ message: 'Indica el nivel de combustible' })
  @Min(0, { message: 'El combustible va de 0 a 100 %' })
  @Max(100, { message: 'El combustible va de 0 a 100 %' })
  fuelLevel: number;
}
