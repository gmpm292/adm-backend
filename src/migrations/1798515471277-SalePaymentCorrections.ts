import { MigrationInterface, QueryRunner } from 'typeorm';

export class SalePaymentCorrections1798515471277 implements MigrationInterface {
  name = 'SalePaymentCorrections1798515471277';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "sl_sales" ADD "paymentCorrections" jsonb`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "sl_sales" DROP COLUMN "paymentCorrections"`,
    );
  }
}
