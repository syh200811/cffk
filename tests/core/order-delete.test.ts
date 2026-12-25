import assert from "node:assert/strict";
// @ts-expect-error Tests run with Bun, while this project intentionally omits Bun's global type package.
import { describe, test } from "bun:test";
// @ts-expect-error The test runs with Bun, while this project intentionally omits Bun's global type package.
import { Database } from "bun:sqlite";
import { deleteClosedOrders, pruneExpiredOrders, ORDER_RETENTION_MS } from "../../server/order/delete";

function sqliteD1Database() {
  const sqlite = new Database(":memory:");
  sqlite.run("PRAGMA foreign_keys = ON");
  sqlite.run(`CREATE TABLE "order" (id INTEGER PRIMARY KEY, status TEXT NOT NULL, paymentStatus TEXT NOT NULL, createdAt INTEGER NOT NULL DEFAULT 0)`);
  sqlite.run(`CREATE TABLE card (id INTEGER PRIMARY KEY AUTOINCREMENT, status TEXT NOT NULL DEFAULT 'SOLD', orderId INTEGER REFERENCES "order"(id) ON DELETE SET NULL)`);
  sqlite.run(`CREATE TABLE pushLog (id INTEGER PRIMARY KEY AUTOINCREMENT, orderId INTEGER REFERENCES "order"(id) ON DELETE SET NULL)`);
  sqlite.run(`CREATE TABLE pushRetry (id INTEGER PRIMARY KEY AUTOINCREMENT, pushLogId INTEGER NOT NULL REFERENCES pushLog(id) ON DELETE CASCADE)`);
  for (const table of ["supplierOrder", "automaticDeliveryJob", "orderEvent", "paymentLog"]) {
    sqlite.run(`CREATE TABLE ${table} (id INTEGER PRIMARY KEY AUTOINCREMENT, orderId INTEGER NOT NULL REFERENCES "order"(id) ON DELETE CASCADE)`);
  }
  sqlite.run(`CREATE TABLE orderDelivery (id INTEGER PRIMARY KEY AUTOINCREMENT, orderId INTEGER NOT NULL REFERENCES "order"(id))`);
  sqlite.run(`CREATE TABLE paymentAttempt (id INTEGER PRIMARY KEY AUTOINCREMENT, orderId INTEGER NOT NULL REFERENCES "order"(id) ON DELETE CASCADE)`);

  const database = {
    prepare(sql: string) {
      return {
        bind(...values: unknown[]) {
          return { sql, values };
        },
      };
    },
    async batch(statements: Array<{ sql: string; values: unknown[] }>) {
      sqlite.run("BEGIN");
      try {
        const results = statements.map(({ sql, values }) => {
          const rows = sqlite.query(sql).all(...(values as (string | number)[]));
          return { results: rows, meta: { changes: rows.length } };
        });
        sqlite.run("COMMIT");
        return results;
      } catch (error) {
        sqlite.run("ROLLBACK");
        throw error;
      }
    },
  };

  return { database: database as unknown as D1Database, sqlite, close: () => sqlite.close() };
}

describe("closed order deletion", () => {
  test("deletes only closed, unpaid orders and their delivery records", async () => {
    const { database, sqlite, close } = sqliteD1Database();

    try {
      sqlite.run(`INSERT INTO "order" (id, status, paymentStatus) VALUES
        (1, 'CLOSED', 'UNPAID'),
        (2, 'PAID', 'PAID'),
        (3, 'CLOSED', 'PAID'),
        (4, 'PENDING', 'UNPAID'),
        (5, 'CLOSED', 'FAILED')`);
      sqlite.run(`INSERT INTO orderDelivery (orderId) VALUES (1), (2), (3)`);
      sqlite.run(`INSERT INTO paymentAttempt (orderId) VALUES (1), (2)`);

      assert.equal(await deleteClosedOrders(database, [1, 2, 3, 4, 5]), 2);

      const remainingOrders = sqlite.query(`SELECT id FROM "order" ORDER BY id`).all() as Array<{ id: number }>;
      assert.deepEqual(remainingOrders.map((row) => row.id), [2, 3, 4]);

      // Delivery rows of surviving orders are kept; the deleted order has none.
      const deliveries = sqlite.query("SELECT orderId FROM orderDelivery ORDER BY orderId").all() as Array<{ orderId: number }>;
      assert.deepEqual(deliveries.map((row) => row.orderId), [2, 3]);

      // Cascade still removes attempts for the deleted order.
      const attempts = sqlite.query("SELECT orderId FROM paymentAttempt ORDER BY orderId").all() as Array<{ orderId: number }>;
      assert.deepEqual(attempts.map((row) => row.orderId), [2]);
    } finally {
      close();
    }
  });

  test("returns zero for an empty selection", async () => {
    const { database, close } = sqliteD1Database();

    try {
      assert.equal(await deleteClosedOrders(database, []), 0);
    } finally {
      close();
    }
  });
});

describe("30-day order retention cleanup", () => {
  test("keeps 29-day orders, deletes 31-day orders of any status with child rows", async () => {
    const { database, sqlite, close } = sqliteD1Database();
    const now = new Date("2026-12-25T12:00:00Z");
    const day = 24 * 60 * 60 * 1000;
    try {
      sqlite.run(
        `INSERT INTO "order" (id, status, paymentStatus, createdAt) VALUES
          (1, 'DELIVERED', 'PAID', ?),
          (2, 'DELIVERED', 'PAID', ?),
          (3, 'CLOSED', 'UNPAID', ?),
          (4, 'PENDING', 'UNPAID', ?)`,
        [now.getTime() - 29 * day, now.getTime() - 31 * day, now.getTime() - 31 * day, now.getTime() - ORDER_RETENTION_MS + 1000],
      );
      for (const table of ["orderDelivery", "paymentAttempt", "supplierOrder", "automaticDeliveryJob", "orderEvent", "paymentLog", "pushLog", "card"]) {
        sqlite.run(`INSERT INTO ${table} (orderId) VALUES (1), (2)`);
      }
      sqlite.run(`INSERT INTO pushRetry (pushLogId) SELECT id FROM pushLog`);

      assert.equal(await pruneExpiredOrders(database, now), 2);

      const remaining = sqlite.query(`SELECT id FROM "order" ORDER BY id`).all() as Array<{ id: number }>;
      assert.deepEqual(remaining.map((row) => row.id), [1, 4]);

      for (const table of ["orderDelivery", "paymentAttempt", "supplierOrder", "automaticDeliveryJob", "orderEvent", "paymentLog", "pushLog"]) {
        const rows = sqlite.query(`SELECT orderId FROM ${table}`).all() as Array<{ orderId: number }>;
        assert.deepEqual(rows.map((row) => row.orderId), [1], table);
      }
      // Push retries of the deleted order are gone; the kept order's remain.
      assert.equal((sqlite.query("SELECT COUNT(*) AS n FROM pushRetry").get() as { n: number }).n, 1);
      // Sold card of the deleted order survives, just unlinked.
      const cards = sqlite.query("SELECT orderId, status FROM card ORDER BY id").all() as Array<{ orderId: number | null; status: string }>;
      assert.deepEqual(cards, [{ orderId: 1, status: "SOLD" }, { orderId: null, status: "SOLD" }]);

      // Second run deletes nothing more.
      assert.equal(await pruneExpiredOrders(database, now), 0);
    } finally {
      close();
    }
  });
});
