import { Column, Entity, Index, ManyToOne } from 'typeorm';
import { BaseEntity } from '../../../../core/entities/base.entity';
import { decimalTransformer } from '../../../../core/transformers/decimal.transformer';
import { Currency } from './currency.entity';

/**
 * Historial de tasas: cada vez que una moneda se crea o cambia de tasa se
 * guarda aquí la nueva con el momento desde el que vale (hora del servidor,
 * como el resto de fechas). La tasa de un día es la última fijada antes de
 * que terminara.
 */
@Entity('py_currency_rates')
@Index('IDX_py_currency_rates_code_valid_from', ['code', 'validFrom'])
export class CurrencyRate extends BaseEntity {
  @ManyToOne(() => Currency, { nullable: false })
  currency: Currency;

  /** Código de la moneda, copiado para consultar sin unir. */
  @Column({ type: 'varchar', length: 3 })
  code: string;

  /** Cuántos CUP vale una unidad. */
  @Column({
    type: 'decimal',
    precision: 10,
    scale: 6,
    transformer: decimalTransformer,
  })
  exchangeRateToCUP: number;

  @Column({ type: 'timestamp' })
  validFrom: Date;
}
