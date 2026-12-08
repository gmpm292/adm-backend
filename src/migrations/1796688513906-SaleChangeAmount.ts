import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Adds `changeAmount` to sales: the change handed back to the customer, in
 * the sale currency. Payments keep what the customer handed over, so
 * without it the statistics count that change as money collected.
 *
 * Existing charged sales: the change is what the payments in the sale
 * currency exceed `totalAmount` by. Sales also paid in another currency get
 * only that part (a lower bound), because the price in each currency is not
 * kept on the sale.
 */
export class SaleChangeAmount1796688513906 implements MigrationInterface {
  name = 'SaleChangeAmount1796688513906';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "sl_sales" ADD "changeAmount" numeric(12,2)`,
    );

    await queryRunner.query(
      `UPDATE "sl_sales" s
          SET "changeAmount" = GREATEST(round(p.paid - s."totalAmount", 2), 0)
         FROM (
               SELECT s2.id,
                      COALESCE(sum((payment->>'amount')::numeric)
                        FILTER (WHERE payment->>'currency' = s2."totalAmountCurrency"), 0) AS paid
                 FROM "sl_sales" s2
                CROSS JOIN LATERAL jsonb_array_elements(s2.payments) AS payment
                WHERE jsonb_typeof(s2.payments) = 'array'
                GROUP BY s2.id
              ) p
        WHERE p.id = s.id
          AND s."totalAmount" IS NOT NULL
          AND s."saleStatus" <> 'DRAFT'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "sl_sales" DROP COLUMN "changeAmount"`,
    );
  }
}
