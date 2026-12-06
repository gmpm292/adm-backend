# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

NestJS 11 + GraphQL (Apollo, schema-first) + TypeORM/PostgreSQL + Redis. Node `20.18.3` (see `engines`). Deployed to Heroku (`Procfile`).

Code comments, docs, commit messages and UI text are in Spanish; follow that.

## Proyecto relacionado

El frontend de administración (React 19 + Vite) está en `../../adm-frontend/adm-frontend` y consume esta API GraphQL. Es un repositorio git aparte, con su propio `CLAUDE.md`.

Si cambias el esquema GraphQL (`*.graphql`), un DTO, un `filters-validator`, un enum compartido o el nombre de una query, mutation o subscription, avisa de qué hay que actualizar en el frontend:
- los documentos GraphQL en `src/modules/<dominio>/<recurso>/graphql/`, que deben coincidir con los `.graphql` de aquí;
- `src/enums/conditional-operation.enum.ts`, que replica `ConditionalOperator`;
- los roles de `src/config/routes.js` y `src/config/menuConfig.js` si cambia `core/enums/role.enum.ts`.

## Commands

```bash
npm run start:dev                 # watch mode (port from PORT, default 3000)
npm run build                     # rimraf dist + nest build
npm run lint                      # eslint --fix over src/test
npm run format                    # prettier (singleQuote, trailingComma all)
npm test                          # jest unit tests (*.spec.ts under src/)
npx jest src/modules/auth/services/auth.service.spec.ts   # single test file
npx jest -t "name of test"        # single test by name
npm run test:e2e                  # jest --config test/jest-e2e.json

npm run migration:generate --name=NombreDeLaMigracion
npm run migration:create   --name=NombreDeLaMigracion
npm run migration:run
npm run migration:revert
```

Notes:
- `npm install` runs `postinstall` → full build.
- TypeORM (app and CLI data source in `src/migrations/config/`) loads entities and migrations from `dist/`, so the migration scripts build first. Pending migrations run automatically on app startup (`migrationsRun: true`); `synchronize` is off, so every schema change needs a migration in `src/migrations/`.
- Env vars are validated at startup by `src/common/config/environment-variables.ts`. `DATABASE_URL` / `REDIS_URL` (Heroku) replace the `TYPEORM_*` / `CACHE_REDIS_*` / `SUBSCRIPTION_REDIS_*` vars. See `.example.env` for email (SMTP or Google OAuth2) and Telegram settings.

## Architecture

- **Module wiring**: `AppModule` → `LoggerModule`, `CommonModule` (config, database, cache, GraphQL, pubsub), and `src/modules/modules.module.ts`, which imports every feature module. Domain groups (`company`, `inventory`, `payroll`, `sales`) contain sub-modules.
- **Feature module shape**: each resource follows `dto/`, `entities/`, `filters-validator/`, `graphql/*.graphql`, `resolvers/`, `services/`, `*.module.ts`. Copy an existing resource such as `modules/payroll/worker` when adding one.
- **Schema-first GraphQL**: types live in `*.graphql` files next to each module, picked up by `typePaths: ['./**/*.graphql']`. Resolvers use string names (`@Resolver('Worker')`, `@Query('workers')`). There are no generated TS types, so keep the `.graphql`, the DTOs and the entities in sync by hand. Shared types (`BaseEntity`, `SecurityBaseEntity`, `SecurityBaseInput`, `ListOptions`/filter operators) are in `src/core/graphql/remote-operations/graphql/`.
- **Base entities and service**: entities extend `core/entities/base.entity.ts` (id, timestamps, soft delete) or `security-base.entity.ts`, which adds `createdBy/updatedBy/deletedBy` plus `business/office/department/team` ownership. Services extend `core/services/base.service.ts`, which provides generic CRUD (`baseFind`, etc.), optional `EntityManager` for transactions, and scope filtering.
- **Listing/filtering**: list queries take `options: ListOptions` (filters, sort, pagination) through the `@Opts({ arg: 'options', dto: XFiltersValidator })` decorator. `ListOptionsTypeOrmQueryBuilderMapper` turns them into a TypeORM query builder, and the result is a `ListSummary`. Each resource's `filters-validator` whitelists the filterable fields.
- **Authorization has three layers**:
  1. `AccessTokenAuthGuard` (JWT from cookie) must come before `RoleGuard` in `@UseGuards`. `@Roles` does nothing without both.
  2. `RoleGuard`: at schema build, `saveQuerys` registers every Query/Mutation/Subscription name in the role-guard table (`role-guard-resource`). Roles stored there (editable from the admin UI) **override** the `@Roles(...)` decorator in code. `@NoRoles` denies.
  3. Scoped access (`modules/scoped-access`, `ScopedAccessEnum`: GENERAL/BUSINESS/OFFICE/DEPARTMENT/TEAM/PERSONAL/RELATED): `BaseService` adds row filters based on the current user (`cu: JWTPayload`) and their position in the Business → Office → Department → Team hierarchy.
  Role hierarchy (`core/enums/role.enum.ts`): SUPER > PRINCIPAL > ADMIN (offices) > MANAGER (departments) > SUPERVISOR (teams) > AGENT > USER (online client).
- **Configuration in two tiers**: the custom `ConfigService` (`common/config/config.service.ts`) reads enabled groups from the DB `config` table first (editable from the frontend, cached in memory; `getAsync` hits the DB), then falls back to `.env`.
- **Subscriptions**: `graphql-ws` with Redis pubsub. The connection is rejected without the access-token cookie.
- **Errors**: throw the app errors in `core/errors/appErrors/` (`NotFoundError`, `ConflictError`, …). They are shaped by `common/graphql/errors/format-error.helper.ts`.
- **Other modules**: email (SMTP or Gmail OAuth2, Handlebars templates), Telegram (bots and webhooks), scheduler (cron tasks stored in DB with handlers), QZ Tray (print signing), statistics, notifications, and payroll payment processing (`payroll/payment-processing/services/payment-processors`, driven by `payment-rule` conditions).
