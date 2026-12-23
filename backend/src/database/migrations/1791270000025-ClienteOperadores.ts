import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Una empresa puede tener líneas con varios operadores (23 dic 2026), por ejemplo 10 con Claro y 5 con Movistar.
 *  - cliente_operadores: cada operador de la empresa con sus líneas.
 *  - clientes.operador_actual_id y lineas_actuales quedan como resumen (los usan reportes, renovaciones y exportación):
 *    el operador con más líneas y la suma de las líneas. resumir_operadores() los recalcula.
 */
export class ClienteOperadores1791270000025 implements MigrationInterface {
  name = 'ClienteOperadores1791270000025';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE cliente_operadores (
        cliente_id  UUID     NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
        operador_id SMALLINT NOT NULL REFERENCES operadores(id),
        lineas      SMALLINT NULL CHECK (lineas BETWEEN 0 AND 10000),
        created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
        PRIMARY KEY (cliente_id, operador_id)
      );
      CREATE INDEX ix_cliente_operadores_operador ON cliente_operadores (operador_id);

      -- Lo que ya había: un operador por empresa
      INSERT INTO cliente_operadores (cliente_id, operador_id, lineas)
      SELECT id, operador_actual_id, lineas_actuales FROM clientes WHERE operador_actual_id IS NOT NULL;

      -- Resumen en clientes: el operador con más líneas y la suma de las líneas.
      -- Si ningún operador tiene líneas registradas, se conserva la cantidad total que ya tenía la empresa.
      CREATE FUNCTION resumir_operadores(p_cliente UUID) RETURNS void LANGUAGE sql AS $$
        UPDATE clientes c SET
          operador_actual_id = (SELECT co.operador_id FROM cliente_operadores co WHERE co.cliente_id = p_cliente
                                ORDER BY co.lineas DESC NULLS LAST, co.created_at, co.operador_id LIMIT 1),
          -- (LEAST ignora los NULL: sin líneas registradas daría 10000, por eso el CASE)
          lineas_actuales = COALESCE((SELECT CASE WHEN sum(co.lineas) IS NULL THEN NULL ELSE LEAST(sum(co.lineas), 10000)::smallint END
                                      FROM cliente_operadores co WHERE co.cliente_id = p_cliente),
                                     c.lineas_actuales),
          updated_at = now()
        WHERE c.id = p_cliente;
      $$;
    `);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`
      DROP FUNCTION IF EXISTS resumir_operadores(UUID);
      DROP TABLE IF EXISTS cliente_operadores;
    `);
  }
}
