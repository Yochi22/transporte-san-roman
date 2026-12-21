-- Estado "Retornando": el chofer vuelve a la base despues de la ultima
-- descarga. Aditiva: un valor nuevo en TipoReporte y columnas nullable en viajes.

ALTER TYPE "TipoReporte" ADD VALUE IF NOT EXISTS 'RETORNANDO';

ALTER TABLE "viajes"
    ADD COLUMN "retorno_inicio_at" TIMESTAMP(3),
    ADD COLUMN "retorno_destino" TEXT,
    ADD COLUMN "retorno_fin_at" TIMESTAMP(3),
    ADD COLUMN "retorno_cierre" TEXT;
