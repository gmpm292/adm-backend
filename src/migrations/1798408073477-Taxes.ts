import { MigrationInterface, QueryRunner } from 'typeorm';

export class Taxes1798408073477 implements MigrationInterface {
  name = 'Taxes1798408073477';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "tx_tax_types" ("id" SERIAL NOT NULL, "createdAt" TIMESTAMP NOT NULL DEFAULT now(), "deletedAt" TIMESTAMP, "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "name" character varying(120) NOT NULL, "description" text, "base" character varying(20) NOT NULL, "periodicity" character varying(20) NOT NULL DEFAULT 'MONTHLY', "deductible" boolean NOT NULL DEFAULT false, "enabled" boolean NOT NULL DEFAULT true, "sortOrder" integer NOT NULL DEFAULT '0', "rates" jsonb NOT NULL DEFAULT '[]', CONSTRAINT "PK_7a1674a82758a1544017aa5baeb" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_tx_tax_types_name" ON "tx_tax_types" ("name") WHERE "deletedAt" IS NULL`,
    );
    await queryRunner.query(
      `CREATE TABLE "tx_settlements" ("id" SERIAL NOT NULL, "createdAt" TIMESTAMP NOT NULL DEFAULT now(), "deletedAt" TIMESTAMP, "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "periodKind" character varying(20) NOT NULL, "fromDate" date NOT NULL, "toDate" date NOT NULL, "totalCompany" numeric(18,2) NOT NULL, "totalWithheld" numeric(18,2) NOT NULL, "total" numeric(18,2) NOT NULL, "profitTax" numeric(18,2) NOT NULL, "result" jsonb NOT NULL, "locked" boolean NOT NULL DEFAULT false, "lockedAt" TIMESTAMP WITH TIME ZONE, "notes" text, "createdById" integer, "deletedById" integer, "updatedById" integer, "businessId" integer, "officeId" integer, "departmentId" integer, "teamId" integer, "lockedById" integer, CONSTRAINT "PK_8f51a75670c10c6aa09578240af" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "tx_salaries" ("id" SERIAL NOT NULL, "createdAt" TIMESTAMP NOT NULL DEFAULT now(), "deletedAt" TIMESTAMP, "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "monthlyAmount" numeric(18,2) NOT NULL, "fromDate" date, "toDate" date, "notes" text, "createdById" integer, "deletedById" integer, "updatedById" integer, "businessId" integer, "officeId" integer, "departmentId" integer, "teamId" integer, "workerId" integer NOT NULL, CONSTRAINT "PK_8fe65bb888c27350b211c0aee90" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "tx_exemptions" ("id" SERIAL NOT NULL, "createdAt" TIMESTAMP NOT NULL DEFAULT now(), "deletedAt" TIMESTAMP, "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "fromDate" date NOT NULL, "toDate" date, "notes" text, "createdById" integer, "deletedById" integer, "updatedById" integer, "businessId" integer, "officeId" integer, "departmentId" integer, "teamId" integer, "taxTypeId" integer NOT NULL, CONSTRAINT "PK_d31a6e67ca3fe57d5ff4ec6e88b" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "tx_expenses" ("id" SERIAL NOT NULL, "createdAt" TIMESTAMP NOT NULL DEFAULT now(), "deletedAt" TIMESTAMP, "updatedAt" TIMESTAMP NOT NULL DEFAULT now(), "concept" character varying(120) NOT NULL, "amount" numeric(18,2) NOT NULL, "kind" character varying(20) NOT NULL, "fromDate" date NOT NULL, "toDate" date, "deductible" boolean NOT NULL DEFAULT true, "notes" text, "createdById" integer, "deletedById" integer, "updatedById" integer, "businessId" integer, "officeId" integer, "departmentId" integer, "teamId" integer, CONSTRAINT "PK_9acf75180747780ad44de1c6ea4" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `ALTER TABLE "tx_settlements" ADD CONSTRAINT "FK_5d6dccff33d06ca461abf382336" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "tx_settlements" ADD CONSTRAINT "FK_c0fb43981a3dd4836f9ae8716f5" FOREIGN KEY ("deletedById") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "tx_settlements" ADD CONSTRAINT "FK_6a17e74518524df2985782cb2c9" FOREIGN KEY ("updatedById") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "tx_settlements" ADD CONSTRAINT "FK_d686ed798dfe98d14a4f6c3c90b" FOREIGN KEY ("businessId") REFERENCES "co_businesses"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "tx_settlements" ADD CONSTRAINT "FK_476c609f906f65be6827758ecc8" FOREIGN KEY ("officeId") REFERENCES "co_offices"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "tx_settlements" ADD CONSTRAINT "FK_ea6682a4e932a700018d2d79d3c" FOREIGN KEY ("departmentId") REFERENCES "co_departments"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "tx_settlements" ADD CONSTRAINT "FK_f35679eb3129c300da0c852f930" FOREIGN KEY ("teamId") REFERENCES "co_teams"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "tx_settlements" ADD CONSTRAINT "FK_b6257112ee81fbbcbce1e96f089" FOREIGN KEY ("lockedById") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "tx_salaries" ADD CONSTRAINT "FK_b5f8b2f51788f95acdc8199204c" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "tx_salaries" ADD CONSTRAINT "FK_135f5d5995406b182ea76bdf1c6" FOREIGN KEY ("deletedById") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "tx_salaries" ADD CONSTRAINT "FK_c5e3968a00f5841797a5538a349" FOREIGN KEY ("updatedById") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "tx_salaries" ADD CONSTRAINT "FK_ff70ad7834e6ac146b54acb3d6d" FOREIGN KEY ("businessId") REFERENCES "co_businesses"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "tx_salaries" ADD CONSTRAINT "FK_d6ec47cf323a6b300e895b986e9" FOREIGN KEY ("officeId") REFERENCES "co_offices"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "tx_salaries" ADD CONSTRAINT "FK_303055febb6b9351b2422750896" FOREIGN KEY ("departmentId") REFERENCES "co_departments"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "tx_salaries" ADD CONSTRAINT "FK_c0c2ad8a9a908f7461f89f94045" FOREIGN KEY ("teamId") REFERENCES "co_teams"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "tx_salaries" ADD CONSTRAINT "FK_e97fd1ef09344b4e2ae56c3f56a" FOREIGN KEY ("workerId") REFERENCES "py_workers"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "tx_exemptions" ADD CONSTRAINT "FK_b13fdb583da2e31ded6fd226c0d" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "tx_exemptions" ADD CONSTRAINT "FK_f0dcc7d0d135e5b74ec4343840e" FOREIGN KEY ("deletedById") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "tx_exemptions" ADD CONSTRAINT "FK_edce5d2d2fe49b8e38adc953559" FOREIGN KEY ("updatedById") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "tx_exemptions" ADD CONSTRAINT "FK_d1acaf14c2379a7e2801f45d322" FOREIGN KEY ("businessId") REFERENCES "co_businesses"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "tx_exemptions" ADD CONSTRAINT "FK_56aa00cf2ab3249b8237c93d0f0" FOREIGN KEY ("officeId") REFERENCES "co_offices"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "tx_exemptions" ADD CONSTRAINT "FK_d41a0599e35804b427145554f37" FOREIGN KEY ("departmentId") REFERENCES "co_departments"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "tx_exemptions" ADD CONSTRAINT "FK_4f1b9dc9b54dbc83b1ee8906e62" FOREIGN KEY ("teamId") REFERENCES "co_teams"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "tx_exemptions" ADD CONSTRAINT "FK_480bd83b5ad71b6362c989d7a6a" FOREIGN KEY ("taxTypeId") REFERENCES "tx_tax_types"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "tx_expenses" ADD CONSTRAINT "FK_d01a68a7f60e4c417bb1aa0f316" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "tx_expenses" ADD CONSTRAINT "FK_67f13507f0b67d8f76ede7fbb7f" FOREIGN KEY ("deletedById") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "tx_expenses" ADD CONSTRAINT "FK_1abe25ac7c8a5649977e08635f2" FOREIGN KEY ("updatedById") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "tx_expenses" ADD CONSTRAINT "FK_02d7d86558f0d0b2dcea5178934" FOREIGN KEY ("businessId") REFERENCES "co_businesses"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "tx_expenses" ADD CONSTRAINT "FK_46534bec8a5c6f7bb6bed56debf" FOREIGN KEY ("officeId") REFERENCES "co_offices"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "tx_expenses" ADD CONSTRAINT "FK_42f169002037e015831f78c4ea9" FOREIGN KEY ("departmentId") REFERENCES "co_departments"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "tx_expenses" ADD CONSTRAINT "FK_7e47d9704ef23f38575ce318714" FOREIGN KEY ("teamId") REFERENCES "co_teams"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    // Una liquidación por negocio, tienda (o todo el negocio) y periodo.
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_tx_settlements_period" ON "tx_settlements" ("businessId", COALESCE("officeId", 0), "fromDate", "toDate") WHERE "deletedAt" IS NULL`,
    );

    // Impuestos de una MIPYME (Res. 306/2023 del MFP y Ley 113). Los tipos
    // se pueden cambiar o añadir por fecha desde la configuración.
    const taxes = [
      {
        name: 'Impuesto sobre las ventas o los servicios',
        description:
          '10 % sobre los ingresos del mes por ventas minoristas o servicios a la población.',
        base: 'SALES',
        periodicity: 'MONTHLY',
        deductible: true,
        rates: [{ validFrom: '2024-01-01', rate: 10 }],
      },
      {
        name: 'Contribución territorial para el desarrollo local',
        description:
          '1 % sobre los ingresos. Las MIPYME nuevas pueden estar exentas al empezar: configura la exención por tienda.',
        base: 'SALES',
        periodicity: 'MONTHLY',
        deductible: true,
        rates: [{ validFrom: '2024-01-01', rate: 1 }],
      },
      {
        name: 'Impuesto por la utilización de la fuerza de trabajo',
        description: '5 % sobre los salarios pagados a los trabajadores.',
        base: 'SALARIES',
        periodicity: 'MONTHLY',
        deductible: true,
        rates: [{ validFrom: '2024-01-01', rate: 5 }],
      },
      {
        name: 'Contribución a la seguridad social',
        description:
          '14 % sobre los salarios: 12,5 % al presupuesto del Estado y 1,5 % para prestaciones a corto plazo.',
        base: 'SALARIES',
        periodicity: 'MONTHLY',
        deductible: true,
        rates: [
          {
            validFrom: '2024-01-01',
            rate: 14,
            parts: [
              { name: 'Presupuesto del Estado', rate: 12.5 },
              { name: 'Prestaciones a corto plazo', rate: 1.5 },
            ],
          },
        ],
      },
      {
        name: 'Impuesto sobre utilidades',
        description:
          '35 % sobre la utilidad: pagos a cuenta trimestrales y liquidación anual por declaración jurada.',
        base: 'PROFIT',
        periodicity: 'QUARTERLY',
        deductible: false,
        rates: [{ validFrom: '2024-01-01', rate: 35 }],
      },
      {
        name: 'Impuesto sobre ingresos personales (retención a trabajadores)',
        description:
          'Lo paga cada trabajador sobre su salario mensual; la empresa lo retiene y lo entrega al fisco.',
        base: 'PERSONAL_INCOME',
        periodicity: 'MONTHLY',
        deductible: false,
        rates: [
          {
            validFrom: '2024-01-01',
            rate: 0,
            brackets: [
              { upTo: 3260, rate: 0 },
              { upTo: 9510, rate: 3 },
              { upTo: null, rate: 5 },
            ],
          },
        ],
      },
    ];
    for (const [index, tax] of taxes.entries()) {
      await queryRunner.query(
        `INSERT INTO "tx_tax_types" ("name", "description", "base", "periodicity", "deductible", "enabled", "sortOrder", "rates") VALUES ($1, $2, $3, $4, $5, true, $6, $7)`,
        [
          tax.name,
          tax.description,
          tax.base,
          tax.periodicity,
          tax.deductible,
          index + 1,
          JSON.stringify(tax.rates),
        ],
      );
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX "public"."UQ_tx_settlements_period"`);
    await queryRunner.query(
      `ALTER TABLE "tx_expenses" DROP CONSTRAINT "FK_7e47d9704ef23f38575ce318714"`,
    );
    await queryRunner.query(
      `ALTER TABLE "tx_expenses" DROP CONSTRAINT "FK_42f169002037e015831f78c4ea9"`,
    );
    await queryRunner.query(
      `ALTER TABLE "tx_expenses" DROP CONSTRAINT "FK_46534bec8a5c6f7bb6bed56debf"`,
    );
    await queryRunner.query(
      `ALTER TABLE "tx_expenses" DROP CONSTRAINT "FK_02d7d86558f0d0b2dcea5178934"`,
    );
    await queryRunner.query(
      `ALTER TABLE "tx_expenses" DROP CONSTRAINT "FK_1abe25ac7c8a5649977e08635f2"`,
    );
    await queryRunner.query(
      `ALTER TABLE "tx_expenses" DROP CONSTRAINT "FK_67f13507f0b67d8f76ede7fbb7f"`,
    );
    await queryRunner.query(
      `ALTER TABLE "tx_expenses" DROP CONSTRAINT "FK_d01a68a7f60e4c417bb1aa0f316"`,
    );
    await queryRunner.query(
      `ALTER TABLE "tx_exemptions" DROP CONSTRAINT "FK_480bd83b5ad71b6362c989d7a6a"`,
    );
    await queryRunner.query(
      `ALTER TABLE "tx_exemptions" DROP CONSTRAINT "FK_4f1b9dc9b54dbc83b1ee8906e62"`,
    );
    await queryRunner.query(
      `ALTER TABLE "tx_exemptions" DROP CONSTRAINT "FK_d41a0599e35804b427145554f37"`,
    );
    await queryRunner.query(
      `ALTER TABLE "tx_exemptions" DROP CONSTRAINT "FK_56aa00cf2ab3249b8237c93d0f0"`,
    );
    await queryRunner.query(
      `ALTER TABLE "tx_exemptions" DROP CONSTRAINT "FK_d1acaf14c2379a7e2801f45d322"`,
    );
    await queryRunner.query(
      `ALTER TABLE "tx_exemptions" DROP CONSTRAINT "FK_edce5d2d2fe49b8e38adc953559"`,
    );
    await queryRunner.query(
      `ALTER TABLE "tx_exemptions" DROP CONSTRAINT "FK_f0dcc7d0d135e5b74ec4343840e"`,
    );
    await queryRunner.query(
      `ALTER TABLE "tx_exemptions" DROP CONSTRAINT "FK_b13fdb583da2e31ded6fd226c0d"`,
    );
    await queryRunner.query(
      `ALTER TABLE "tx_salaries" DROP CONSTRAINT "FK_e97fd1ef09344b4e2ae56c3f56a"`,
    );
    await queryRunner.query(
      `ALTER TABLE "tx_salaries" DROP CONSTRAINT "FK_c0c2ad8a9a908f7461f89f94045"`,
    );
    await queryRunner.query(
      `ALTER TABLE "tx_salaries" DROP CONSTRAINT "FK_303055febb6b9351b2422750896"`,
    );
    await queryRunner.query(
      `ALTER TABLE "tx_salaries" DROP CONSTRAINT "FK_d6ec47cf323a6b300e895b986e9"`,
    );
    await queryRunner.query(
      `ALTER TABLE "tx_salaries" DROP CONSTRAINT "FK_ff70ad7834e6ac146b54acb3d6d"`,
    );
    await queryRunner.query(
      `ALTER TABLE "tx_salaries" DROP CONSTRAINT "FK_c5e3968a00f5841797a5538a349"`,
    );
    await queryRunner.query(
      `ALTER TABLE "tx_salaries" DROP CONSTRAINT "FK_135f5d5995406b182ea76bdf1c6"`,
    );
    await queryRunner.query(
      `ALTER TABLE "tx_salaries" DROP CONSTRAINT "FK_b5f8b2f51788f95acdc8199204c"`,
    );
    await queryRunner.query(
      `ALTER TABLE "tx_settlements" DROP CONSTRAINT "FK_b6257112ee81fbbcbce1e96f089"`,
    );
    await queryRunner.query(
      `ALTER TABLE "tx_settlements" DROP CONSTRAINT "FK_f35679eb3129c300da0c852f930"`,
    );
    await queryRunner.query(
      `ALTER TABLE "tx_settlements" DROP CONSTRAINT "FK_ea6682a4e932a700018d2d79d3c"`,
    );
    await queryRunner.query(
      `ALTER TABLE "tx_settlements" DROP CONSTRAINT "FK_476c609f906f65be6827758ecc8"`,
    );
    await queryRunner.query(
      `ALTER TABLE "tx_settlements" DROP CONSTRAINT "FK_d686ed798dfe98d14a4f6c3c90b"`,
    );
    await queryRunner.query(
      `ALTER TABLE "tx_settlements" DROP CONSTRAINT "FK_6a17e74518524df2985782cb2c9"`,
    );
    await queryRunner.query(
      `ALTER TABLE "tx_settlements" DROP CONSTRAINT "FK_c0fb43981a3dd4836f9ae8716f5"`,
    );
    await queryRunner.query(
      `ALTER TABLE "tx_settlements" DROP CONSTRAINT "FK_5d6dccff33d06ca461abf382336"`,
    );
    await queryRunner.query(`DROP TABLE "tx_expenses"`);
    await queryRunner.query(`DROP TABLE "tx_exemptions"`);
    await queryRunner.query(`DROP TABLE "tx_salaries"`);
    await queryRunner.query(`DROP TABLE "tx_settlements"`);
    await queryRunner.query(`DROP INDEX "public"."UQ_tx_tax_types_name"`);
    await queryRunner.query(`DROP TABLE "tx_tax_types"`);
  }
}
