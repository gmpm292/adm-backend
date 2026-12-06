import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Adds `isSaleInventory`: sales take stock only from the inventory marked as
 * the sale inventory, and a product has at most one per office.
 *
 * Existing data: inventories located in "Estante", "Nevera" or "Tienda"
 * (case and surrounding spaces ignored) become sale inventories. When a
 * product has more than one of those in the same office, only the oldest is
 * marked, so the unique index can be created.
 */
export class AddSaleInventoryFlag1796532115652 implements MigrationInterface {
  name = 'AddSaleInventoryFlag1796532115652';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "in_inventories" ADD "isSaleInventory" boolean NOT NULL DEFAULT false`,
    );

    await queryRunner.query(
      `UPDATE "in_inventories" SET "isSaleInventory" = true
       WHERE "id" IN (
         SELECT DISTINCT ON ("productId", "officeId") "id"
         FROM "in_inventories"
         WHERE "deletedAt" IS NULL
           AND lower(trim("location")) IN ('estante', 'nevera', 'tienda')
         ORDER BY "productId", "officeId", "createdAt" ASC, "id" ASC
       )`,
    );

    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_in_inventories_sale_product_office"
       ON "in_inventories" ("productId", "officeId")
       WHERE "isSaleInventory" AND "deletedAt" IS NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX "public"."UQ_in_inventories_sale_product_office"`,
    );
    await queryRunner.query(
      `ALTER TABLE "in_inventories" DROP COLUMN "isSaleInventory"`,
    );
  }
}
