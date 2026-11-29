/** Accès PostgreSQL bas niveau (worker). Aucune dépendance à supabase-js. */
import pg from 'pg';

const { Pool } = pg;

export interface QueryResultLike<R> {
  rows: R[];
  rowCount: number | null;
}

export interface Queryable {
  query<R extends pg.QueryResultRow = pg.QueryResultRow>(
    sql: string,
    params?: unknown[],
  ): Promise<QueryResultLike<R>>;
}

export interface Transactor extends Queryable {
  transaction<T>(fn: (tx: Queryable) => Promise<T>): Promise<T>;
}

export interface PgDatabaseOptions {
  maxConnections?: number;
  statementTimeoutMs?: number;
}

/**
 * Pool Postgres. `DATABASE_URL` doit pointer vers Supabase en mode session
 * (port 5432) ou direct : les verrous `FOR UPDATE SKIP LOCKED` exigent une
 * session stable (le mode transaction de pgbouncer reste acceptable pour le
 * worker car chaque tick ouvre sa propre transaction).
 */
export class PgDatabase implements Transactor {
  private readonly pool: pg.Pool;

  constructor(databaseUrl: string, options: PgDatabaseOptions = {}) {
    // Supabase impose TLS sur les connexions distantes ; on l'active par défaut
    // sauf pour un Postgres local ou un `sslmode=disable` explicite.
    const isLocal = /@(localhost|127\.0\.0\.1|\[::1\])[:/]/.test(databaseUrl);
    const sslDisabled = /sslmode=disable/i.test(databaseUrl);
    this.pool = new Pool({
      connectionString: databaseUrl,
      ...(isLocal || sslDisabled ? {} : { ssl: { rejectUnauthorized: false } }),
      max: options.maxConnections ?? 5,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
      application_name: 'heartbeat-worker',
      ...(options.statementTimeoutMs
        ? { statement_timeout: options.statementTimeoutMs }
        : { statement_timeout: 30_000 }),
    });
    this.pool.on('error', (error) => {
      console.error(JSON.stringify({ level: 'error', msg: 'pg pool error', error: error.message }));
    });
  }

  async query<R extends pg.QueryResultRow = pg.QueryResultRow>(
    sql: string,
    params: unknown[] = [],
  ): Promise<QueryResultLike<R>> {
    const result = await this.pool.query(sql, params as unknown[]);
    return { rows: result.rows as R[], rowCount: result.rowCount };
  }

  async transaction<T>(fn: (tx: Queryable) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    const tx: Queryable = {
      query: async <R extends pg.QueryResultRow = pg.QueryResultRow>(sql: string, params: unknown[] = []) => {
        const result = await client.query(sql, params as unknown[]);
        return { rows: result.rows as R[], rowCount: result.rowCount };
      },
    };
    try {
      await client.query('begin');
      const out = await fn(tx);
      await client.query('commit');
      return out;
    } catch (error) {
      try {
        await client.query('rollback');
      } catch {
        // la connexion est peut-être déjà fermée : on remonte l'erreur initiale
      }
      throw error;
    } finally {
      client.release();
    }
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

/** Convertit une valeur timestamptz (Date | string) en ISO 8601. */
export function iso(value: Date | string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function ms(value: Date | string | null | undefined): number | null {
  const asIso = iso(value);
  return asIso === null ? null : new Date(asIso).getTime();
}
