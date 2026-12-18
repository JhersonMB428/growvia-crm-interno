import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * El administrador también carga y aprueba bases (18 dic 2026).
 * No necesita equipo: las empresas quedan libres en el repositorio o a cargo del asesor que elija.
 */
export class AdminCargaBases1791270000024 implements MigrationInterface {
  name = 'AdminCargaBases1791270000024';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      INSERT INTO rol_permisos (rol_id, permiso_id)
      SELECT r.id, p.id FROM roles r, permisos p
      WHERE r.codigo = 'ADMIN' AND p.codigo IN ('BASE_CARGAR', 'BASE_APROBAR')
      ON CONFLICT DO NOTHING;
    `);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`
      DELETE FROM rol_permisos
      WHERE rol_id = (SELECT id FROM roles WHERE codigo = 'ADMIN')
        AND permiso_id IN (SELECT id FROM permisos WHERE codigo IN ('BASE_CARGAR', 'BASE_APROBAR'));
    `);
  }
}
