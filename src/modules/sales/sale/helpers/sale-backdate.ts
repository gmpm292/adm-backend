import { JWTPayload } from '../../../auth/dto/jwt-payload.dto';
import { BadRequestError } from '../../../../core/errors/appErrors/BadRequestError.error';
import { ForbiddenResourceError } from '../../../../core/errors/appErrors/ForbiddenResourceError';
import {
  calendarDayIn,
  isCalendarDate,
  noonIn,
} from '../../../../core/utils/business-day';
import { canManageSales } from './sale-scopes';

/**
 * Fecha de cobro de una venta. La actual es la normal; la atrasada (`customDate`,
 * un día YYYY-MM-DD) solo la pueden pedir SUPER, PRINCIPAL y ADMIN, tiene que
 * ser anterior al día de hoy del calendario del negocio y se guarda a las 12:00
 * de ese día para que los reportes la imputen al día elegido.
 */
export type SaleEffectiveDate = {
  effectiveDate: Date;
  /** Día elegido si la venta es atrasada; null si se cobra con fecha actual. */
  backdatedDay: string | null;
};

export function resolveSaleEffectiveDate(
  customDate: string | undefined,
  cu: JWTPayload | undefined,
  timeZone: string,
  now: Date = new Date(),
): SaleEffectiveDate {
  if (!customDate) return { effectiveDate: now, backdatedDay: null };

  if (!canManageSales(cu)) {
    throw new ForbiddenResourceError(
      'Solo los roles SUPER, PRINCIPAL y ADMIN pueden registrar ventas con fecha anterior',
    );
  }
  if (!isCalendarDate(customDate)) {
    throw new BadRequestError('La fecha de la venta debe ser YYYY-MM-DD');
  }
  const today = calendarDayIn(timeZone, now);
  if (customDate >= today) {
    throw new BadRequestError(
      `La fecha de la venta debe ser anterior a hoy (${today})`,
    );
  }

  return {
    effectiveDate: noonIn(timeZone, customDate),
    backdatedDay: customDate,
  };
}
