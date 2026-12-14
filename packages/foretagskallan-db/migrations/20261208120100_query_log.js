'use strict'

/**
 * The usage log `query_log` (docs/architecture.md section 5), one row per question, its two
 * rules and its one right. Runs as foretagskallan_owner.
 *
 * Lenient on purpose: a failed log insert loses the row, so only what every request certainly
 * has is NOT NULL. The id is an identity column: the reader's insert needs no sequence right.
 *
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.raw(`
    CREATE TABLE query_log (
      id                   bigint             GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      created_at           timestamptz        NOT NULL DEFAULT now(),
      user_id              uuid,
      question             text,
      answer_sourced       text,
      answer_general       text,
      cited_document_ids   bigint[],
      finish_reason        text               NOT NULL,
      offered_document_ids bigint[],
      offered_scores       double precision[],
      top_score            double precision,
      grant_count          integer,
      invalid_markers      text[],
      latency_ms           integer,
      mode_and_model       text
    )
  `)

  await knex.raw(`ALTER TABLE query_log ENABLE ROW LEVEL SECURITY`)
  await knex.raw(`ALTER TABLE query_log FORCE ROW LEVEL SECURITY`)

  await knex.raw(`
    CREATE POLICY query_log_insert ON query_log FOR INSERT TO foretagskallan_reader
      WITH CHECK (true)
  `)
  await knex.raw(`
    CREATE POLICY query_log_read ON query_log FOR SELECT TO foretagskallan_owner
      USING (true)
  `)

  await knex.raw(`GRANT INSERT ON query_log TO foretagskallan_reader`)
}

exports.down = async function down() {
  throw new Error('not reversible: write a new migration')
}
