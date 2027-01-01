import { EntityManager } from 'typeorm';
import { Role } from '../../../core/enums/role.enum';
import { JWTPayload } from '../../auth/dto/jwt-payload.dto';
import { Declaration } from '../entities/declaration.entity';
import { DeclarationService } from './declaration.service';

const SUPER = { sub: 1, role: [Role.SUPER] } as JWTPayload;

function makeService(manager: EntityManager) {
  const settingsService = {
    resolveOffice: jest.fn().mockResolvedValue({
      id: 2,
      business: { id: 1 },
    }),
    settingsOf: jest.fn().mockResolvedValue({
      enabled: true,
      startDate: '2026-01-01',
      lockedUntil: null,
    }),
  };
  const scopedAccessService = {
    scopesOrDefault: jest.fn().mockReturnValue([]),
  };
  const service = new DeclarationService(
    { manager } as never,
    settingsService as never,
    {} as never,
    {} as never,
    scopedAccessService as never,
  );
  return { service, settingsService };
}

describe('DeclarationService participación en la compensación', () => {
  it('solo suma las declaraciones anteriores que participan', async () => {
    const query = jest.fn().mockResolvedValue([{ carry: '250' }]);
    const manager = { query } as unknown as EntityManager;
    const { service } = makeService(manager);

    await expect(
      service['carryOf'](2, '2026-12-15', '2026-01-01', manager),
    ).resolves.toBe(250);

    const [sql, params] = query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('AND d."participatesInCompensation"');
    expect(params).toEqual([2, '2026-12-01', '2026-12-15']);
  });

  it('conserva al rehacer que un día no participe', async () => {
    const previous = {
      id: 11,
      declarationDate: '2026-12-01',
      declaredAmount: 9000,
      carry: 0,
      participatesInCompensation: false,
      includedSaleIds: [3],
      excludedSaleIds: [4],
      isAutomatic: true,
      notes: 'Día excluido',
    } as Declaration;
    const manager = {
      getRepository: jest.fn().mockReturnValue({
        find: jest.fn().mockResolvedValue([previous]),
        softRemove: jest.fn().mockResolvedValue([previous]),
      }),
    } as unknown as EntityManager;
    const { service } = makeService(manager);
    jest.spyOn(service, 'baseFindByIds').mockResolvedValue([previous]);
    const create = jest.spyOn(service, 'create').mockResolvedValue(previous);

    await service.redo(SUPER, { officeId: 2, fromDate: '2026-12-01' }, manager);

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        date: '2026-12-01',
        participatesInCompensation: false,
        includedSaleIds: [3],
        excludedSaleIds: [4],
        notes: 'Día excluido',
      }),
      SUPER,
      { isAutomatic: true },
      manager,
    );
  });

  it.each([
    {
      participates: undefined,
      savedParticipation: null,
      carry: 250,
      target: 750,
      expected: true,
    },
    {
      participates: false,
      savedParticipation: null,
      carry: 0,
      target: 1000,
      expected: false,
    },
    {
      participates: undefined,
      savedParticipation: false,
      carry: 0,
      target: 1000,
      expected: false,
    },
  ])(
    'calcula la vista previa con participación $expected',
    async ({ participates, savedParticipation, carry, target, expected }) => {
      const query = jest.fn().mockImplementation((sql: string) => {
        return Promise.resolve(
          sql.includes('sum(d."declaredAmount"') ? [{ carry: '250' }] : [],
        );
      });
      const manager = {
        query,
        getRepository: jest.fn().mockReturnValue({
          findOne: jest.fn().mockResolvedValue(
            savedParticipation === null
              ? null
              : {
                  id: 11,
                  participatesInCompensation: savedParticipation,
                },
          ),
        }),
      } as unknown as EntityManager;
      const settingsService = {
        resolveOffice: jest.fn().mockResolvedValue({
          id: 2,
          name: 'Tienda',
          business: { id: 1 },
        }),
        settingsOf: jest.fn().mockResolvedValue({
          enabled: true,
          startDate: '2026-01-01',
          percentage: 10,
          fiscalCardIds: [],
          excludedInventoryIds: [],
          nonReplenishableInventoryIds: [],
          lockedUntil: null,
        }),
        timeZone: jest.fn().mockResolvedValue('UTC'),
        saleInventories: jest.fn().mockResolvedValue([]),
      };
      const daySales = {
        resolveDay: jest.fn().mockReturnValue({
          date: '2026-12-15',
          nextDate: '2026-12-16',
          shiftMinutes: 0,
        }),
        salesOfDay: jest.fn().mockResolvedValue([
          {
            id: 1,
            invoiceNumber: 'F-1',
            soldAt: new Date('2026-12-15T15:00:00Z'),
            currency: 'CUP',
            revenue: 10000,
            changeAmount: 0,
            payments: [
              {
                amount: 10000,
                currency: 'CUP',
                paymentMethod: 'CASH',
                transferCard: null,
              },
            ],
            lines: [
              {
                detailId: 1,
                productId: 1,
                product: 'Producto',
                code: null,
                inventoryId: null,
                quantity: 1,
                amount: 10000,
              },
            ],
          },
        ]),
      };
      const service = new DeclarationService(
        { manager } as never,
        settingsService as never,
        daySales as never,
        {
          ratesOn: jest.fn().mockResolvedValue(new Map([['CUP', 1]])),
        } as never,
        { scopesOrDefault: jest.fn().mockReturnValue([]) } as never,
      );

      const preview = await service.preview(
        SUPER,
        {
          officeId: 2,
          date: '2026-12-15',
          participatesInCompensation: participates,
        },
        manager,
      );

      expect(preview).toMatchObject({
        carry,
        target,
        participatesInCompensation: expected,
      });
    },
  );
});
