import { MigrationInterface, QueryRunner } from 'typeorm';

export class DeclarationLock1797826875658 implements MigrationInterface {
  name = 'DeclarationLock1797826875658';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "dc_declarations" ADD "includedSaleIds" integer array NOT NULL DEFAULT '{}'`,
    );
    await queryRunner.query(
      `ALTER TABLE "dc_declarations" ADD "excludedSaleIds" integer array NOT NULL DEFAULT '{}'`,
    );
    // Las ventas añadidas a mano ya guardadas: las que tienen líneas MANUAL.
    await queryRunner.query(
      `UPDATE "dc_declarations" d SET "includedSaleIds" = COALESCE((SELECT array_agg(DISTINCT (s->>'saleId')::int) FROM jsonb_array_elements(d."sales") s WHERE EXISTS (SELECT 1 FROM jsonb_array_elements(s->'lines') l WHERE l->>'reason' = 'MANUAL')), '{}')`,
    );
    await queryRunner.query(
      `ALTER TABLE "dc_declaration_settings" ADD "lockedUntil" date`,
    );
    await queryRunner.query(
      `ALTER TABLE "dc_declaration_settings" ADD "lockedAt" TIMESTAMP WITH TIME ZONE`,
    );
    await queryRunner.query(
      `ALTER TABLE "dc_declaration_settings" ADD "lockedById" integer`,
    );
    await queryRunner.query(
      `ALTER TABLE "dc_declaration_settings" ADD CONSTRAINT "FK_8fd21441e2758621e52a6e8ec46" FOREIGN KEY ("lockedById") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "dc_declaration_settings" DROP CONSTRAINT "FK_8fd21441e2758621e52a6e8ec46"`,
    );
    await queryRunner.query(
      `ALTER TABLE "dc_declaration_settings" DROP COLUMN "lockedById"`,
    );
    await queryRunner.query(
      `ALTER TABLE "dc_declaration_settings" DROP COLUMN "lockedAt"`,
    );
    await queryRunner.query(
      `ALTER TABLE "dc_declaration_settings" DROP COLUMN "lockedUntil"`,
    );
    await queryRunner.query(
      `ALTER TABLE "dc_declarations" DROP COLUMN "excludedSaleIds"`,
    );
    await queryRunner.query(
      `ALTER TABLE "dc_declarations" DROP COLUMN "includedSaleIds"`,
    );
  }
}
