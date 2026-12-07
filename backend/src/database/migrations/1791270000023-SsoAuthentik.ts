import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Ingreso con Growvia (Authentik) por OpenID Connect (7 dic 2026):
 *  - usuarios.sso_sub: identificador de la persona en Authentik. Se vincula en su primer ingreso (por correo)
 *    y después se usa para encontrarla aunque cambie su correo, y para cerrar sus sesiones cuando Authentik avisa.
 */
export class SsoAuthentik1791270000023 implements MigrationInterface {
  name = 'SsoAuthentik1791270000023';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      ALTER TABLE usuarios ADD COLUMN sso_sub VARCHAR(255) NULL;
      CREATE UNIQUE INDEX ux_usuarios_sso_sub ON usuarios (sso_sub) WHERE sso_sub IS NOT NULL;
    `);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP INDEX IF EXISTS ux_usuarios_sso_sub; ALTER TABLE usuarios DROP COLUMN sso_sub;`);
  }
}
