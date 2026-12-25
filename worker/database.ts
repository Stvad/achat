/** The part of Cloudflare's D1 this project uses. */
export interface Database {
  prepare(sql: string): Statement
}
export interface Statement {
  bind(...values: (string | number | null)[]): Statement
  first<Row>(): Promise<Row | null>
  all<Row>(): Promise<{results: Row[]}>
  run(): Promise<unknown>
}
