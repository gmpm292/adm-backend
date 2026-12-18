import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Fotos diarias del patrimonio (`wl_wealth_snapshots`): una por oficina y día
 * y una por negocio y día para los inventarios sin oficina.
 */
export class WealthSnapshots1797563721674 implements MigrationInterface {
  name = 'WealthSnapshots1797563721674';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "wl_wealth_snapshots" ("id" SERIAL NOT NULL, "createdAt" TIMESTAMP NOT NULL DEFAULT now(), "deletedAt" TIMESTAMP, "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "snapshotDate" date NOT NULL, "costValueCup" numeric(18,2) NOT NULL, "saleValueCup" numeric(18,2) NOT NULL, "costValueUsd" numeric(18,2) NOT NULL, "saleValueUsd" numeric(18,2) NOT NULL, "usdRateToCup" numeric(14,6) NOT NULL, "units" numeric(18,3) NOT NULL, "products" integer NOT NULL, "unpricedProducts" integer NOT NULL DEFAULT '0', "estimated" boolean NOT NULL DEFAULT false, "businessId" integer NOT NULL, "officeId" integer, CONSTRAINT "PK_d450fc2bd8d910e8be3f4fb6617" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_wl_wealth_snapshots_business_day" ON "wl_wealth_snapshots" ("businessId", "snapshotDate") WHERE "officeId" IS NULL AND "deletedAt" IS NULL`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_wl_wealth_snapshots_office_day" ON "wl_wealth_snapshots" ("officeId", "snapshotDate") WHERE "officeId" IS NOT NULL AND "deletedAt" IS NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "wl_wealth_snapshots" ADD CONSTRAINT "FK_b15dafaf2fd1380b26faab16027" FOREIGN KEY ("businessId") REFERENCES "co_businesses"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "wl_wealth_snapshots" ADD CONSTRAINT "FK_741bf67a2f174d5c68b13ef9068" FOREIGN KEY ("officeId") REFERENCES "co_offices"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "wl_wealth_snapshots" DROP CONSTRAINT "FK_741bf67a2f174d5c68b13ef9068"`,
    );
    await queryRunner.query(
      `ALTER TABLE "wl_wealth_snapshots" DROP CONSTRAINT "FK_b15dafaf2fd1380b26faab16027"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."UQ_wl_wealth_snapshots_office_day"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."UQ_wl_wealth_snapshots_business_day"`,
    );
    await queryRunner.query(`DROP TABLE "wl_wealth_snapshots"`);
  }
}
