import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Adds to products an internal `code`, unique per business, and an optional
 * `barcode` for hand scanners.
 *
 * Existing products (deleted ones included) get P00001, P00002... within
 * each business, oldest first. Barcodes start empty.
 */
export class ProductCodeAndBarcode1796699172295 implements MigrationInterface {
  name = 'ProductCodeAndBarcode1796699172295';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "in_products" ADD "code" character varying(30)`,
    );
    await queryRunner.query(
      `ALTER TABLE "in_products" ADD "barcode" character varying(255)`,
    );

    await queryRunner.query(
      `UPDATE "in_products" p
          SET "code" = 'P' || lpad(n.position::text, 5, '0')
         FROM (
               SELECT id,
                      row_number() OVER (
                        PARTITION BY "businessId" ORDER BY "createdAt", id
                      ) AS position
                 FROM "in_products"
              ) n
        WHERE n.id = p.id`,
    );

    await queryRunner.query(
      `ALTER TABLE "in_products" ALTER COLUMN "code" SET NOT NULL`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_in_products_business_code" ON "in_products" ("businessId", "code")`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_in_products_business_barcode" ON "in_products" ("businessId", "barcode") WHERE "barcode" IS NOT NULL AND "deletedAt" IS NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX "public"."UQ_in_products_business_barcode"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."UQ_in_products_business_code"`,
    );
    await queryRunner.query(`ALTER TABLE "in_products" DROP COLUMN "barcode"`);
    await queryRunner.query(`ALTER TABLE "in_products" DROP COLUMN "code"`);
  }
}
