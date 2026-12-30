-- Alarma de espera en la descarga: el panel avisa a las 2 y 4 horas de que el
-- chofer llego al sitio sin empezar a descargar. Aditiva: columnas nuevas en
-- paradas, sin relleno de datos.

ALTER TABLE "paradas"
    ADD COLUMN "alarma_apagada_nivel" INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN "alarma_apagada_at" TIMESTAMP(3),
    ADD COLUMN "alarma_apagada_por_nombre" TEXT;
