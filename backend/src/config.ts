export const config = {
  port: Number(process.env.PORT ?? 3000),
  databaseUrl:
    process.env.DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/csvcollab',
  /** Hard limit on uploaded file size (bytes). Default 10 MB. */
  maxUploadBytes: Number(process.env.MAX_UPLOAD_BYTES ?? 10 * 1024 * 1024),
  /** Rows per database batch during ingestion (also the progress-event granularity). */
  ingestChunkSize: Number(process.env.INGEST_CHUNK_SIZE ?? 100),
  corsOrigin: process.env.CORS_ORIGIN ?? '*',
};
