import {readdirSync, readFileSync} from 'node:fs'
import {DatabaseSync, type SQLInputValue} from 'node:sqlite'
import type {Database, Statement} from './database'

interface TestStatement extends Statement {
  runNow(): unknown
}

/** The real tables in memory, behind the interface D1 has. `rows` reads them directly. */
export const createTestDatabase = () => {
  const sqlite = new DatabaseSync(':memory:')
  for (const file of readdirSync('worker/migrations').sort()) sqlite.exec(readFileSync(`worker/migrations/${file}`, 'utf8'))
  const statement = (sql: string, values: SQLInputValue[] = []): TestStatement => ({
    bind: (...next) => statement(sql, next),
    first: async <Row>() => (sqlite.prepare(sql).get(...values) ?? null) as Row | null,
    all: async <Row>() => ({results: sqlite.prepare(sql).all(...values) as Row[]}),
    run: async () => sqlite.prepare(sql).run(...values),
    runNow: () => sqlite.prepare(sql).run(...values),
  })
  const db: Database = {
    prepare: sql => statement(sql),
    batch: async statements => {
      sqlite.exec('BEGIN')
      try {
        for (const one of statements) void (one as TestStatement).runNow()
        sqlite.exec('COMMIT')
      } catch (error) {
        sqlite.exec('ROLLBACK')
        throw error
      }
    },
  }
  return {db, rows: (sql: string) => sqlite.prepare(sql).all().map(row => ({...row}))}
}
