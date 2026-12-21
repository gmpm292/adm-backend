import { MigrationInterface, QueryRunner } from 'typeorm';

export class Declarations1797823163761 implements MigrationInterface {
  name = 'Declarations1797823163761';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "dc_replenishments" ("id" SERIAL NOT NULL, "createdAt" TIMESTAMP NOT NULL DEFAULT now(), "deletedAt" TIMESTAMP, "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "quantity" integer NOT NULL, "notes" text, "createdById" integer, "deletedById" integer, "updatedById" integer, "businessId" integer, "officeId" integer, "departmentId" integer, "teamId" integer, "inventoryId" integer NOT NULL, "warehouseInventoryId" integer NOT NULL, "movementId" integer, CONSTRAINT "PK_abddf32a904c81d585f21b1e5a5" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "dc_declarations" ("id" SERIAL NOT NULL, "createdAt" TIMESTAMP NOT NULL DEFAULT now(), "deletedAt" TIMESTAMP, "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "declarationDate" date NOT NULL, "percentage" numeric(5,2) NOT NULL, "totalSales" numeric(18,2) NOT NULL, "dayTarget" numeric(18,2) NOT NULL, "carry" numeric(18,2) NOT NULL, "target" numeric(18,2) NOT NULL, "declaredAmount" numeric(18,2) NOT NULL, "fiscalAmount" numeric(18,2) NOT NULL, "cashAmount" numeric(18,2) NOT NULL, "rates" jsonb NOT NULL DEFAULT '[]', "alerts" jsonb NOT NULL DEFAULT '[]', "sales" jsonb NOT NULL DEFAULT '[]', "inventories" jsonb NOT NULL DEFAULT '[]', "isAutomatic" boolean NOT NULL DEFAULT false, "notes" text, "createdById" integer, "deletedById" integer, "updatedById" integer, "businessId" integer, "officeId" integer, "departmentId" integer, "teamId" integer, CONSTRAINT "PK_c6d5a24637b4493c19835cd688e" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_dc_declarations_office_day" ON "dc_declarations" ("officeId", "declarationDate") WHERE "deletedAt" IS NULL`,
    );
    await queryRunner.query(
      `CREATE TABLE "dc_declaration_settings" ("id" SERIAL NOT NULL, "createdAt" TIMESTAMP NOT NULL DEFAULT now(), "deletedAt" TIMESTAMP, "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "enabled" boolean NOT NULL DEFAULT true, "percentage" numeric(5,2) NOT NULL, "startDate" date NOT NULL, "fiscalCardIds" integer array NOT NULL DEFAULT '{}', "excludedInventoryIds" integer array NOT NULL DEFAULT '{}', "nonReplenishableInventoryIds" integer array NOT NULL DEFAULT '{}', "createdById" integer, "deletedById" integer, "updatedById" integer, "businessId" integer, "officeId" integer, "departmentId" integer, "teamId" integer, CONSTRAINT "PK_efc7a6f40b8e325f4f1638e288f" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_dc_declaration_settings_office" ON "dc_declaration_settings" ("officeId") WHERE "deletedAt" IS NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE "dc_replenishments" ADD CONSTRAINT "FK_a172ac605804d8abec45e30312a" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "dc_replenishments" ADD CONSTRAINT "FK_36a515965a2e2c278ae5b0b8c83" FOREIGN KEY ("deletedById") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "dc_replenishments" ADD CONSTRAINT "FK_2c39a1c02cfa41a0e131a985dfe" FOREIGN KEY ("updatedById") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "dc_replenishments" ADD CONSTRAINT "FK_4de128bfb96a848287e2af1dd5e" FOREIGN KEY ("businessId") REFERENCES "co_businesses"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "dc_replenishments" ADD CONSTRAINT "FK_73481a0cd44acb874373dbb7bd2" FOREIGN KEY ("officeId") REFERENCES "co_offices"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "dc_replenishments" ADD CONSTRAINT "FK_54e0c28d3fee3a84420d33c13b3" FOREIGN KEY ("departmentId") REFERENCES "co_departments"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "dc_replenishments" ADD CONSTRAINT "FK_9193e198ad274bb060e75f2f15c" FOREIGN KEY ("teamId") REFERENCES "co_teams"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "dc_replenishments" ADD CONSTRAINT "FK_b912e6f400724232ced481edaf9" FOREIGN KEY ("inventoryId") REFERENCES "in_inventories"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "dc_replenishments" ADD CONSTRAINT "FK_20d5a5b7419436f6da2cfaa05b1" FOREIGN KEY ("warehouseInventoryId") REFERENCES "in_inventories"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "dc_replenishments" ADD CONSTRAINT "FK_be5a1333b594f671aef70fc4e6c" FOREIGN KEY ("movementId") REFERENCES "in_inventory_movements"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "dc_declarations" ADD CONSTRAINT "FK_d21ae0f05d113398383b57a0456" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "dc_declarations" ADD CONSTRAINT "FK_80c1b1211fa1042e74ba36b5fdb" FOREIGN KEY ("deletedById") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "dc_declarations" ADD CONSTRAINT "FK_f4f09cb0644c0879bc047430863" FOREIGN KEY ("updatedById") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "dc_declarations" ADD CONSTRAINT "FK_02611c5d64ae60d786a2ebdd657" FOREIGN KEY ("businessId") REFERENCES "co_businesses"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "dc_declarations" ADD CONSTRAINT "FK_475727c6545ff30e468a67cdbc3" FOREIGN KEY ("officeId") REFERENCES "co_offices"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "dc_declarations" ADD CONSTRAINT "FK_7e96064e5315b42044732b24fcf" FOREIGN KEY ("departmentId") REFERENCES "co_departments"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "dc_declarations" ADD CONSTRAINT "FK_477e36aadc506e4b70c174b23b6" FOREIGN KEY ("teamId") REFERENCES "co_teams"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "dc_declaration_settings" ADD CONSTRAINT "FK_0d64318db33e58a3ba40d353afc" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "dc_declaration_settings" ADD CONSTRAINT "FK_43aaa8cb0559c923be050524afd" FOREIGN KEY ("deletedById") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "dc_declaration_settings" ADD CONSTRAINT "FK_8a1a4e2d07732850097cbbbeb68" FOREIGN KEY ("updatedById") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "dc_declaration_settings" ADD CONSTRAINT "FK_ceed682d89949d28b13745b3a4b" FOREIGN KEY ("businessId") REFERENCES "co_businesses"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "dc_declaration_settings" ADD CONSTRAINT "FK_56b4a106d336e5177c74b3ca2e2" FOREIGN KEY ("officeId") REFERENCES "co_offices"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "dc_declaration_settings" ADD CONSTRAINT "FK_475a16ddb1b1b9436c47ba50199" FOREIGN KEY ("departmentId") REFERENCES "co_departments"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "dc_declaration_settings" ADD CONSTRAINT "FK_b041fefcc33500abe190f4e14cf" FOREIGN KEY ("teamId") REFERENCES "co_teams"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "dc_declaration_settings" DROP CONSTRAINT "FK_b041fefcc33500abe190f4e14cf"`,
    );
    await queryRunner.query(
      `ALTER TABLE "dc_declaration_settings" DROP CONSTRAINT "FK_475a16ddb1b1b9436c47ba50199"`,
    );
    await queryRunner.query(
      `ALTER TABLE "dc_declaration_settings" DROP CONSTRAINT "FK_56b4a106d336e5177c74b3ca2e2"`,
    );
    await queryRunner.query(
      `ALTER TABLE "dc_declaration_settings" DROP CONSTRAINT "FK_ceed682d89949d28b13745b3a4b"`,
    );
    await queryRunner.query(
      `ALTER TABLE "dc_declaration_settings" DROP CONSTRAINT "FK_8a1a4e2d07732850097cbbbeb68"`,
    );
    await queryRunner.query(
      `ALTER TABLE "dc_declaration_settings" DROP CONSTRAINT "FK_43aaa8cb0559c923be050524afd"`,
    );
    await queryRunner.query(
      `ALTER TABLE "dc_declaration_settings" DROP CONSTRAINT "FK_0d64318db33e58a3ba40d353afc"`,
    );
    await queryRunner.query(
      `ALTER TABLE "dc_declarations" DROP CONSTRAINT "FK_477e36aadc506e4b70c174b23b6"`,
    );
    await queryRunner.query(
      `ALTER TABLE "dc_declarations" DROP CONSTRAINT "FK_7e96064e5315b42044732b24fcf"`,
    );
    await queryRunner.query(
      `ALTER TABLE "dc_declarations" DROP CONSTRAINT "FK_475727c6545ff30e468a67cdbc3"`,
    );
    await queryRunner.query(
      `ALTER TABLE "dc_declarations" DROP CONSTRAINT "FK_02611c5d64ae60d786a2ebdd657"`,
    );
    await queryRunner.query(
      `ALTER TABLE "dc_declarations" DROP CONSTRAINT "FK_f4f09cb0644c0879bc047430863"`,
    );
    await queryRunner.query(
      `ALTER TABLE "dc_declarations" DROP CONSTRAINT "FK_80c1b1211fa1042e74ba36b5fdb"`,
    );
    await queryRunner.query(
      `ALTER TABLE "dc_declarations" DROP CONSTRAINT "FK_d21ae0f05d113398383b57a0456"`,
    );
    await queryRunner.query(
      `ALTER TABLE "dc_replenishments" DROP CONSTRAINT "FK_be5a1333b594f671aef70fc4e6c"`,
    );
    await queryRunner.query(
      `ALTER TABLE "dc_replenishments" DROP CONSTRAINT "FK_20d5a5b7419436f6da2cfaa05b1"`,
    );
    await queryRunner.query(
      `ALTER TABLE "dc_replenishments" DROP CONSTRAINT "FK_b912e6f400724232ced481edaf9"`,
    );
    await queryRunner.query(
      `ALTER TABLE "dc_replenishments" DROP CONSTRAINT "FK_9193e198ad274bb060e75f2f15c"`,
    );
    await queryRunner.query(
      `ALTER TABLE "dc_replenishments" DROP CONSTRAINT "FK_54e0c28d3fee3a84420d33c13b3"`,
    );
    await queryRunner.query(
      `ALTER TABLE "dc_replenishments" DROP CONSTRAINT "FK_73481a0cd44acb874373dbb7bd2"`,
    );
    await queryRunner.query(
      `ALTER TABLE "dc_replenishments" DROP CONSTRAINT "FK_4de128bfb96a848287e2af1dd5e"`,
    );
    await queryRunner.query(
      `ALTER TABLE "dc_replenishments" DROP CONSTRAINT "FK_2c39a1c02cfa41a0e131a985dfe"`,
    );
    await queryRunner.query(
      `ALTER TABLE "dc_replenishments" DROP CONSTRAINT "FK_36a515965a2e2c278ae5b0b8c83"`,
    );
    await queryRunner.query(
      `ALTER TABLE "dc_replenishments" DROP CONSTRAINT "FK_a172ac605804d8abec45e30312a"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."UQ_dc_declaration_settings_office"`,
    );
    await queryRunner.query(`DROP TABLE "dc_declaration_settings"`);
    await queryRunner.query(
      `DROP INDEX "public"."UQ_dc_declarations_office_day"`,
    );
    await queryRunner.query(`DROP TABLE "dc_declarations"`);
    await queryRunner.query(`DROP TABLE "dc_replenishments"`);
  }
}
