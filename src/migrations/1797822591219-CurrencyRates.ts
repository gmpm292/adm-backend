import { MigrationInterface, QueryRunner } from 'typeorm';

export class CurrencyRates1797822591219 implements MigrationInterface {
  name = 'CurrencyRates1797822591219';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "py_currency_rates" ("id" SERIAL NOT NULL, "createdAt" TIMESTAMP NOT NULL DEFAULT now(), "deletedAt" TIMESTAMP, "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "code" character varying(3) NOT NULL, "exchangeRateToCUP" numeric(10,6) NOT NULL, "validFrom" TIMESTAMP NOT NULL, "currencyId" integer NOT NULL, CONSTRAINT "PK_e7235e2ec3a599e23f09da8c0db" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_py_currency_rates_code_valid_from" ON "py_currency_rates" ("code", "validFrom") `,
    );
    await queryRunner.query(
      `ALTER TABLE "py_currency_rates" ADD CONSTRAINT "FK_564d60486b23d4f27180ecfc759" FOREIGN KEY ("currencyId") REFERENCES "py_currencies"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    // Siembra: la tasa actual de cada moneda queda vigente desde siempre,
    // para poder convertir las ventas anteriores a este historial.
    await queryRunner.query(
      `INSERT INTO "py_currency_rates" ("code", "exchangeRateToCUP", "validFrom", "currencyId") SELECT c."code", c."exchangeRateToCUP", '1970-01-01', c."id" FROM "py_currencies" c WHERE c."deletedAt" IS NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "py_currency_rates" DROP CONSTRAINT "FK_564d60486b23d4f27180ecfc759"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_py_currency_rates_code_valid_from"`,
    );
    await queryRunner.query(`DROP TABLE "py_currency_rates"`);
  }
}
