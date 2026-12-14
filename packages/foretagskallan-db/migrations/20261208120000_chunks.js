'use strict'

/**
 * The chunk table (docs/indexer.md section 5), its indexes, its two rules and its rights
 * (docs/architecture.md sections 3 and 6). Runs as foretagskallan_owner.
 *
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.raw(`
    CREATE TABLE chunks (
      id                bigint       GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      document_id       bigint       NOT NULL,
      access_paths      text[]       NOT NULL,
      depositor         text,
      archive_initiator text,
      series_signature  text,
      series_name       text,
      volume            text,
      title             text,
      filename          text,
      mime_type         text         NOT NULL,
      page_count        integer      NOT NULL CONSTRAINT chunks_page_count_check CHECK (page_count >= 1),
      page              integer      NOT NULL CONSTRAINT chunks_page_check CHECK (page >= 1),
      chunk_index       integer      NOT NULL CONSTRAINT chunks_chunk_index_check CHECK (chunk_index >= 0),
      text              text         NOT NULL CONSTRAINT chunks_text_check CHECK (text <> ''),
      embedding         vector(1536) NOT NULL,
      embedding_model   text         NOT NULL,
      embedding_dims    integer      NOT NULL,
      text_hash         text         NOT NULL,
      ocr_processed_at  timestamptz  NOT NULL,
      ocr_model         text         NOT NULL,
      ocr_version       text         NOT NULL,
      CONSTRAINT chunks_document_page_chunk_key UNIQUE (document_id, page, chunk_index)
    )
  `)

  // Nearest vectors by cosine distance, with pgvector's default build values.
  await knex.raw(
    `CREATE INDEX chunks_embedding_idx ON chunks USING hnsw (embedding vector_cosine_ops)`
  )
  // The read rule's column, planned well for narrow grants.
  await knex.raw(
    `CREATE INDEX chunks_access_paths_idx ON chunks USING gin (access_paths)`
  )
  await knex.raw(
    `ALTER TABLE chunks ALTER COLUMN access_paths SET STATISTICS 1000`
  )
  // The document route's lookup and the indexer's per-document deletes and updates.
  await knex.raw(
    `CREATE INDEX chunks_document_id_idx ON chunks USING btree (document_id)`
  )

  await knex.raw(`ALTER TABLE chunks ENABLE ROW LEVEL SECURITY`)
  await knex.raw(`ALTER TABLE chunks FORCE ROW LEVEL SECURITY`)

  await knex.raw(`
    CREATE POLICY chunks_read ON chunks FOR SELECT TO foretagskallan_reader
      USING (access_paths && coalesce(nullif(current_setting('app.grants', true), '')::text[], '{}'::text[]))
  `)
  await knex.raw(`
    CREATE POLICY chunks_write ON chunks FOR ALL TO foretagskallan_writer
      USING (true) WITH CHECK (true)
  `)

  await knex.raw(`GRANT SELECT ON chunks TO foretagskallan_reader`)
  await knex.raw(
    `GRANT SELECT, INSERT, UPDATE, DELETE ON chunks TO foretagskallan_writer`
  )
}

exports.down = async function down() {
  throw new Error('not reversible: write a new migration')
}
