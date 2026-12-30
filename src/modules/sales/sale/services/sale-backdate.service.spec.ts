import { EntityManager } from 'typeorm';
import { Role } from '../../../../core/enums/role.enum';
import { BadRequestError } from '../../../../core/errors/appErrors/BadRequestError.error';
import { ForbiddenResourceError } from '../../../../core/errors/appErrors/ForbiddenResourceError';
import { JWTPayload } from '../../../auth/dto/jwt-payload.dto';
import { Office } from '../../../company/office/entities/co_office.entity';
import { Declaration } from '../../../declaration/entities/declaration.entity';
import { DeclarationSettings } from '../../../declaration/entities/declaration-settings.entity';
import { PayrollPeriod } from '../../../payroll/payroll-period/entities/payroll-period.entity';
import { DayReport } from '../../day-report/entities/day-report.entity';
import { SaleBackdateService } from './sale-backdate.service';

const DAY = '2026-12-15';
const OPEN_PERIOD = { id: 7, name: 'Diciembre 2026', isClosed: false };
const SUPER = { sub: 1, role: [Role.SUPER] } as JWTPayload;

type Fixtures = {
  period?: Partial<PayrollPeriod> | null;
  settings?: Partial<DeclarationSettings> | null;
  declaration?: Partial<Declaration> | null;
  closing?: Partial<DayReport> | null;
  office?: Partial<Office> | null;
};

function makeManager(fixtures: Fixtures): EntityManager {
  const findOne = (entity: unknown) => {
    switch (entity) {
      case DeclarationSettings:
        return jest.fn().mockResolvedValue(fixtures.settings ?? null);
      case Declaration:
        return jest.fn().mockResolvedValue(fixtures.declaration ?? null);
      case DayReport:
        return jest.fn().mockResolvedValue(fixtures.closing ?? null);
      case Office:
        return jest.fn().mockResolvedValue(fixtures.office ?? null);
      default:
        return jest.fn().mockResolvedValue(null);
    }
  };

  return {
    getRepository: (entity: unknown) => {
      if (entity === PayrollPeriod) {
        return {
          createQueryBuilder: () => ({
            where: jest.fn().mockReturnThis(),
            andWhere: jest.fn().mockReturnThis(),
            getOne: jest.fn().mockResolvedValue(fixtures.period ?? null),
          }),
        };
      }
      return { findOne: findOne(entity) };
    },
  } as unknown as EntityManager;
}

function makeService(fixtures: Fixtures) {
  const configService = { getAsync: jest.fn().mockResolvedValue(undefined) };
  const manager = makeManager(fixtures);
  const service = new SaleBackdateService(
    configService as never,
    { manager } as never,
  );
  return { service, manager };
}

describe('SaleBackdateService.assertBackdateAllowed', () => {
  it('exige un período de nómina que cubra el día', async () => {
    const { service, manager } = makeService({ period: null });
    await expect(
      service.assertBackdateAllowed(DAY, 1, 2, manager),
    ).rejects.toThrow('No hay un período de nómina');
  });

  it('rechaza un período de nómina cerrado', async () => {
    const { service, manager } = makeService({
      period: { ...OPEN_PERIOD, isClosed: true },
    });
    await expect(
      service.assertBackdateAllowed(DAY, 1, 2, manager),
    ).rejects.toThrow(BadRequestError);
    await expect(
      service.assertBackdateAllowed(DAY, 1, 2, manager),
    ).rejects.toThrow('está cerrado');
  });

  it('rechaza un día dentro del bloqueo de declaraciones, incluido el último', async () => {
    const { service, manager } = makeService({
      period: OPEN_PERIOD,
      settings: { lockedUntil: DAY },
    });
    await expect(
      service.assertBackdateAllowed(DAY, 1, 2, manager),
    ).rejects.toThrow('bloqueadas');
  });

  it('permite un día posterior al bloqueo, con declaración y cierre guardados', async () => {
    const { service, manager } = makeService({
      period: OPEN_PERIOD,
      settings: { lockedUntil: '2026-12-10' },
      declaration: { id: 11 },
      closing: { id: 12 },
    });
    await expect(
      service.assertBackdateAllowed(DAY, 1, 2, manager),
    ).resolves.toBeUndefined();
  });

  it('permite cuando no hay configuración de declaración de la tienda', async () => {
    const { service, manager } = makeService({
      period: OPEN_PERIOD,
      settings: null,
    });
    await expect(
      service.assertBackdateAllowed(DAY, 1, 2, manager),
    ).resolves.toBeUndefined();
  });

  it('sin empresa ni tienda no hay nada que bloquee el día', async () => {
    const { service, manager } = makeService({});
    await expect(
      service.assertBackdateAllowed(DAY, undefined, null, manager),
    ).resolves.toBeUndefined();
  });
});

describe('SaleBackdateService.status', () => {
  it('solo lo pueden consultar SUPER, PRINCIPAL y ADMIN', async () => {
    const { service } = makeService({});
    await expect(
      service.status(2, DAY, { sub: 1, role: [Role.AGENT] } as JWTPayload),
    ).rejects.toThrow(ForbiddenResourceError);
  });

  it('avisa cuando el día no es anterior a hoy', async () => {
    const { service } = makeService({});
    const status = await service.status(2, '2999-01-01', SUPER);
    expect(status.allowed).toBe(false);
    expect(status.reason).toContain('anterior a hoy');
  });

  it('avisa cuando la tienda no existe', async () => {
    const { service } = makeService({ office: null });
    const status = await service.status(2, DAY, SUPER);
    expect(status.allowed).toBe(false);
    expect(status.reason).toBe('La tienda indicada no existe');
  });

  it('permite el día y señala la declaración y el cierre que hay que rehacer', async () => {
    const { service } = makeService({
      period: OPEN_PERIOD,
      settings: { lockedUntil: null },
      declaration: { id: 11 },
      closing: { id: 12 },
      office: { id: 2, business: { id: 1 } as Office['business'] },
    });
    const status = await service.status(2, DAY, SUPER);
    expect(status).toMatchObject({
      date: DAY,
      officeId: 2,
      allowed: true,
      reason: null,
      payrollPeriodId: 7,
      payrollPeriodName: 'Diciembre 2026',
      declarationId: 11,
      closingReportId: 12,
    });
  });

  it('da el motivo del período cerrado sin lanzar', async () => {
    const { service } = makeService({
      period: { ...OPEN_PERIOD, isClosed: true },
      office: { id: 2, business: { id: 1 } as Office['business'] },
    });
    const status = await service.status(2, DAY, SUPER);
    expect(status.allowed).toBe(false);
    expect(status.reason).toContain('está cerrado');
    expect(status.payrollPeriodId).toBe(7);
  });

  it('da solo el texto legible del bloqueo de declaraciones', async () => {
    const { service } = makeService({
      period: OPEN_PERIOD,
      settings: { lockedUntil: DAY },
      office: { id: 2, business: { id: 1 } as Office['business'] },
    });
    const status = await service.status(2, DAY, SUPER);
    expect(status).toMatchObject({
      allowed: false,
      reason: `Las declaraciones hasta el ${DAY} están bloqueadas: no se pueden registrar ventas con fecha anterior`,
      lockedUntil: DAY,
    });
  });
});
