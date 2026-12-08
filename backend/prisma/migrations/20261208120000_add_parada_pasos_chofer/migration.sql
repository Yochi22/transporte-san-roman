-- Pasos nuevos que el chofer reporta desde la app: espera de documentos y
-- salida hacia el destino, y la hora de inicio de la carga o descarga.
-- Aditiva: un valor nuevo de enum y tres columnas nullable; no rellena datos.
ALTER TYPE "TipoReporte" ADD VALUE IF NOT EXISTS 'ESPERANDO_DOCUMENTOS';

ALTER TABLE "paradas" ADD COLUMN "inicio_at" TIMESTAMP(3);
ALTER TABLE "paradas" ADD COLUMN "documentos_at" TIMESTAMP(3);
ALTER TABLE "paradas" ADD COLUMN "salida_at" TIMESTAMP(3);
