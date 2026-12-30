import { Role } from '../../../../core/enums/role.enum';
import { BadRequestError } from '../../../../core/errors/appErrors/BadRequestError.error';
import { ForbiddenResourceError } from '../../../../core/errors/appErrors/ForbiddenResourceError';
import { JWTPayload } from '../../../auth/dto/jwt-payload.dto';
import { resolveSaleEffectiveDate } from './sale-backdate';

const HAVANA = 'America/Havana';
const NOW = new Date('2026-12-29T15:00:00Z');

const user = (role: Role[]): JWTPayload => ({ sub: 1, role }) as JWTPayload;

describe('resolveSaleEffectiveDate', () => {
  it('sin customDate cobra con la fecha actual, sea cual sea el rol', () => {
    for (const cu of [undefined, user([Role.AGENT]), user([Role.SUPER])]) {
      expect(resolveSaleEffectiveDate(undefined, cu, HAVANA, NOW)).toEqual({
        effectiveDate: NOW,
        backdatedDay: null,
      });
    }
  });

  it.each([Role.SUPER, Role.PRINCIPAL, Role.ADMIN])(
    'el rol %s puede fechar la venta en un día anterior, a las 12:00 locales',
    (role) => {
      expect(
        resolveSaleEffectiveDate('2026-12-15', user([role]), HAVANA, NOW),
      ).toEqual({
        effectiveDate: new Date('2026-12-15T17:00:00.000Z'),
        backdatedDay: '2026-12-15',
      });
    },
  );

  it.each([Role.MANAGER, Role.SUPERVISOR, Role.AGENT, Role.USER])(
    'el rol %s no puede fechar la venta en otro día',
    (role) => {
      expect(() =>
        resolveSaleEffectiveDate('2026-12-15', user([role]), HAVANA, NOW),
      ).toThrow(ForbiddenResourceError);
    },
  );

  it('sin usuario autenticado no se puede fechar la venta en otro día', () => {
    expect(() =>
      resolveSaleEffectiveDate('2026-12-15', undefined, HAVANA, NOW),
    ).toThrow(ForbiddenResourceError);
  });

  it.each(['2026-13-01', '15/12/2026', '2026-02-30', '2026-12-15T17:00:00Z'])(
    'rechaza la fecha mal formada %s',
    (customDate) => {
      expect(() =>
        resolveSaleEffectiveDate(customDate, user([Role.SUPER]), HAVANA, NOW),
      ).toThrow(BadRequestError);
    },
  );

  it('rechaza el día de hoy y las fechas futuras', () => {
    for (const customDate of ['2026-12-29', '2026-12-30', '2027-01-01']) {
      expect(() =>
        resolveSaleEffectiveDate(customDate, user([Role.SUPER]), HAVANA, NOW),
      ).toThrow(BadRequestError);
    }
  });

  it('el día de hoy es el del calendario del negocio, no el del servidor', () => {
    // A las 03:00 UTC en Cuba aún es 17 de diciembre.
    const now = new Date('2026-12-18T03:00:00Z');
    expect(() =>
      resolveSaleEffectiveDate('2026-12-17', user([Role.ADMIN]), HAVANA, now),
    ).toThrow(BadRequestError);
    expect(
      resolveSaleEffectiveDate('2026-12-16', user([Role.ADMIN]), HAVANA, now),
    ).toEqual({
      effectiveDate: new Date('2026-12-16T17:00:00.000Z'),
      backdatedDay: '2026-12-16',
    });
  });

  it('guarda el mediodía local también en verano', () => {
    expect(
      resolveSaleEffectiveDate(
        '2026-07-15',
        user([Role.SUPER]),
        HAVANA,
        NOW,
      ).effectiveDate.toISOString(),
    ).toBe('2026-07-15T16:00:00.000Z');
  });
});
