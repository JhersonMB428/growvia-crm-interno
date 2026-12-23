import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsDateString, IsInt, IsOptional, Max, Min, ValidateIf, ValidateNested } from 'class-validator';

/** Un operador con el que la empresa tiene líneas hoy */
export class OperadorLineasDto {
  @Type(() => Number)
  @IsInt({ message: 'Operador no válido' })
  @Min(1, { message: 'Operador no válido' })
  operadorId: number;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @Type(() => Number)
  @IsInt({ message: 'La cantidad de líneas debe ser un número entero' })
  @Min(0, { message: 'La cantidad de líneas no puede ser negativa' })
  @Max(10000, { message: 'La cantidad de líneas no puede pasar de 10 000' })
  lineas?: number | null;
}

/**
 * Contrato del prospecto con sus operadores actuales (puede tener varios: Claro 10 y Movistar 5).
 * Lista vacía = no se sabe. Se acepta aún el formato anterior (un solo operadorId).
 */
export class ContratoActualDto {
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10, { message: 'Máximo 10 operadores' })
  @ValidateNested({ each: true })
  @Type(() => OperadorLineasDto)
  operadores?: OperadorLineasDto[];

  /** Formato anterior: un solo operador */
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @Type(() => Number)
  @IsInt({ message: 'Operador no válido' })
  operadorId?: number | null;

  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @IsDateString({ strict: true }, { message: 'Escribe la fecha de fin de contrato' })
  finContrato: string | null;

  /** Total de líneas (se usa si ningún operador tiene su cantidad) */
  @IsOptional()
  @ValidateIf((_, v) => v !== null)
  @Type(() => Number)
  @IsInt({ message: 'La cantidad de líneas debe ser un número entero' })
  @Min(0, { message: 'La cantidad de líneas no puede ser negativa' })
  @Max(10000, { message: 'La cantidad de líneas no puede pasar de 10 000' })
  lineas?: number | null;
}
