import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Saved opening and closing reports of the stores (`sl_day_reports`): one
 * per store, day, moment and kind of inventory among the active ones.
 */
export class DayReports1796699429474 implements MigrationInterface {
  name = 'DayReports1796699429474';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "sl_day_reports" ("id" SERIAL NOT NULL, "createdAt" TIMESTAMP NOT NULL DEFAULT now(), "deletedAt" TIMESTAMP, "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "reportDate" date NOT NULL, "moment" character varying(10) NOT NULL, "inventoryKind" character varying(10) NOT NULL, "currency" character varying(3), "summary" jsonb, "lines" jsonb NOT NULL, "notes" text, "createdById" integer, "deletedById" integer, "updatedById" integer, "businessId" integer, "officeId" integer, "departmentId" integer, "teamId" integer, CONSTRAINT "PK_da9984aec854e2a7d9f05a5cc06" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_sl_day_reports_office_day" ON "sl_day_reports" ("officeId", "reportDate", "moment", "inventoryKind") WHERE "deletedAt" IS NULL`,
    );
    const foreignKeys: Array<[string, string, string]> = [
      ['FK_8d136044e3f507582418e54dc4f', 'createdById', 'users'],
      ['FK_6a4c15747806758e23621160749', 'deletedById', 'users'],
      ['FK_2ab4a022f89f54ed23396136fa9', 'updatedById', 'users'],
      ['FK_5b13f945fa8d0d5ee3f78d72710', 'businessId', 'co_businesses'],
      ['FK_3b23938670b1e0675b53764bb56', 'officeId', 'co_offices'],
      ['FK_ea36ba6d6f71f024561cf74d83d', 'departmentId', 'co_departments'],
      ['FK_e734e39c1dcd6277497ba52f9da', 'teamId', 'co_teams'],
    ];
    for (const [name, column, table] of foreignKeys) {
      await queryRunner.query(
        `ALTER TABLE "sl_day_reports" ADD CONSTRAINT "${name}" FOREIGN KEY ("${column}") REFERENCES "${table}"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "sl_day_reports"`);
  }
}
