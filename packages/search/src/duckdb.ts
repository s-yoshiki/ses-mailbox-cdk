import { DuckDBInstance, type DuckDBConnection } from '@duckdb/node-api';

export type DuckDb = {
  connection: DuckDBConnection;
  rows<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  run(sql: string, params?: unknown[]): Promise<void>;
};

/**
 * An in-memory DuckDB for a Lambda: one thread, nothing written outside `scratch`, and no
 * extension is ever installed or loaded from the network (Parquet is built in).
 */
export async function openDuckDb(scratch: string): Promise<DuckDb> {
  const instance = await DuckDBInstance.create(':memory:', {
    threads: '1',
    temp_directory: scratch,
    extension_directory: scratch,
    autoinstall_known_extensions: 'false',
    autoload_known_extensions: 'false',
    // The engine, not JavaScript, does the sorting; ties keep a fixed order.
    default_null_order: 'nulls_last',
  });
  const connection = await instance.connect();
  return {
    connection,
    async rows<T>(sql: string, params: unknown[] = []) {
      const reader = await connection.runAndReadAll(sql, params as never);
      return reader.getRowObjectsJson() as T[];
    },
    async run(sql: string, params: unknown[] = []) {
      await connection.run(sql, params as never);
    },
  };
}
