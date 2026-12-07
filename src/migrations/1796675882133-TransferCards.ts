import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Cards customers can transfer money to when paying a sale
 * (`sl_transfer_cards`). Existing sales are not touched: their TRANSFER
 * payments simply have no card.
 */
export class TransferCards1796675882133 implements MigrationInterface {
  name = 'TransferCards1796675882133';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "sl_transfer_cards" ("id" SERIAL NOT NULL, "createdAt" TIMESTAMP NOT NULL DEFAULT now(), "deletedAt" TIMESTAMP, "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "number" character varying(30) NOT NULL, "holder" character varying(150) NOT NULL, "bank" character varying(100) NOT NULL, "isFiscalAccount" boolean NOT NULL DEFAULT false, "isActive" boolean NOT NULL DEFAULT true, "createdById" integer, "deletedById" integer, "updatedById" integer, "businessId" integer, "officeId" integer, "departmentId" integer, "teamId" integer, CONSTRAINT "PK_794cc67f2af39ea944fd249d8e1" PRIMARY KEY ("id"))`,
    );
    const foreignKeys: Array<[string, string, string]> = [
      ['FK_dd2f48a5ba79276cd7c4d7f0b79', 'createdById', 'users'],
      ['FK_a8fbdbfd1f8d9176d143575f9c0', 'deletedById', 'users'],
      ['FK_7474f37c7857d0a0a9595e630e0', 'updatedById', 'users'],
      ['FK_b6b28935bcb71880b93de508880', 'businessId', 'co_businesses'],
      ['FK_26526a1e05d51f115e73188d4b6', 'officeId', 'co_offices'],
      ['FK_bb685f0960cbdbfeeb4dfa330cf', 'departmentId', 'co_departments'],
      ['FK_970b69da3815f1cd56ca70162fc', 'teamId', 'co_teams'],
    ];
    for (const [name, column, table] of foreignKeys) {
      await queryRunner.query(
        `ALTER TABLE "sl_transfer_cards" ADD CONSTRAINT "${name}" FOREIGN KEY ("${column}") REFERENCES "${table}"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "sl_transfer_cards"`);
  }
}
