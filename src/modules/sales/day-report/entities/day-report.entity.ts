import { Column, Entity, Index } from 'typeorm';
import { SecurityBaseEntity } from '../../../../core/entities/security-base.entity';
import {
  DayReportInventoryKind,
  DayReportMoment,
} from '../enums/day-report.enums';
import { DayReportLine, DayReportSummary } from '../types/day-report.types';

/**
 * Saved opening or closing report of a store: a copy of what the report
 * showed when it was saved, plus the units counted by hand. Later sales or
 * movements do not change it.
 */
@Entity('sl_day_reports')
// One opening and one closing per store, day and kind of inventory.
@Index(
  'UQ_sl_day_reports_office_day',
  ['office', 'reportDate', 'moment', 'inventoryKind'],
  { unique: true, where: '"deletedAt" IS NULL' },
)
export class DayReport extends SecurityBaseEntity {
  /** Day the report is about (YYYY-MM-DD, the user's calendar). */
  @Column({ type: 'date' })
  reportDate: string;

  @Column({ type: 'varchar', length: 10 })
  moment: DayReportMoment;

  @Column({ type: 'varchar', length: 10 })
  inventoryKind: DayReportInventoryKind;

  /** Currency of prices and amounts. */
  @Column({ type: 'varchar', length: 3, nullable: true })
  currency?: string | null;

  /** The day's sales; only in closing reports of sale inventories. */
  @Column({ type: 'jsonb', nullable: true })
  summary?: DayReportSummary | null;

  @Column({ type: 'jsonb' })
  lines: DayReportLine[];

  @Column({ type: 'text', nullable: true })
  notes?: string | null;
}
