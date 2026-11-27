const { Pool, types } = require('pg');
const config = require('./config/env');

// NUMERIC (oid 1700) vine implicit ca string; îl convertim în număr (prețuri, costuri).
types.setTypeParser(1700, (v) => parseFloat(v));

const pool = new Pool({ ...config.db, max: 10 });

/**
 * Rulează un query parametrizat cu placeholder-e $1, $2, ... (previn SQL injection).
 * Returnează array-ul de rânduri (pentru INSERT/UPDATE/DELETE folosește `RETURNING ...`).
 */
async function query(sql, params = []) {
  const result = await pool.query(sql, params);
  return result.rows;
}

/**
 * Rulează `fn` într-o tranzacție: dacă apare orice eroare, toate modificările se anulează (ROLLBACK).
 * `fn` primește un obiect cu aceeași funcție `query(sql, params)`, dar legată de aceeași conexiune.
 * Folosit la finalizarea comenzii (stoc + comandă + cod bonus + golirea coșului se fac împreună sau deloc).
 */
async function transaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const tx = { query: async (sql, params = []) => (await client.query(sql, params)).rows };
    const result = await fn(tx);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch { /* conexiunea e deja închisă */ }
    throw err;
  } finally {
    client.release();
  }
}

module.exports = { query, transaction, pool };
