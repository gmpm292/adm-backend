import { MigrationInterface, QueryRunner } from 'typeorm';

export class DeclarationCompensationParticipation1798837203060
  implements MigrationInterface
{
  name = 'DeclarationCompensationParticipation1798837203060';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "dc_declarations" ADD "participatesInCompensation" boolean NOT NULL DEFAULT true`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "dc_declarations" DROP COLUMN "participatesInCompensation"`,
    );
  }
}
