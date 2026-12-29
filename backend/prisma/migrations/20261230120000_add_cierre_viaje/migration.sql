-- Cierre del viaje: separa los viajes "por cerrar" (paradas completas, el
-- chofer aun no cierra) de los "por liquidar". Aditiva: columnas nullable en
-- viajes y un relleno de los viajes existentes. No borra ni cambia otros datos.

ALTER TABLE "viajes"
    ADD COLUMN "cerrado_at" TIMESTAMP(3),
    ADD COLUMN "cerrado_motivo" TEXT,
    ADD COLUMN "cerrado_por_nombre" TEXT;

-- 1. Viajes ya liquidados: quedan cerrados en su fecha de liquidacion.
UPDATE "viajes"
SET "cerrado_at" = COALESCE("fecha_liquidacion", "fecha_cierre", "updated_at"),
    "cerrado_motivo" = 'LIQUIDADO'
WHERE "estado_financiero" = 'LIQUIDADO' AND "cerrado_at" IS NULL;

-- En los pasos siguientes solo cuentan viajes no cancelados, sin liquidar,
-- con todas sus paradas completas y sin un retorno abierto.

-- 2. Retorno ya cerrado: por llegada (disponible) o por un viaje nuevo.
UPDATE "viajes" v
SET "cerrado_at" = v."retorno_fin_at",
    "cerrado_motivo" = CASE WHEN v."retorno_cierre" = 'NUEVO_VIAJE' THEN 'NUEVO_VIAJE' ELSE 'DISPONIBLE' END
WHERE v."cerrado_at" IS NULL
  AND v."estado_logistico" <> 'CANCELADO'
  AND v."estado_financiero" = 'PENDIENTE'
  AND v."retorno_fin_at" IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM "paradas" p WHERE p."viaje_id" = v."id" AND p."estado" <> 'COMPLETADA');

-- 3. Ya tiene la foto de la relacion de gastos (se subia al marcar disponible).
UPDATE "viajes" v
SET "cerrado_at" = v."relacion_gastos_subida_at",
    "cerrado_motivo" = 'DISPONIBLE'
WHERE v."cerrado_at" IS NULL
  AND v."estado_logistico" <> 'CANCELADO'
  AND v."estado_financiero" = 'PENDIENTE'
  AND v."relacion_gastos_subida_at" IS NOT NULL
  AND NOT (v."retorno_inicio_at" IS NOT NULL AND v."retorno_fin_at" IS NULL)
  AND NOT EXISTS (SELECT 1 FROM "paradas" p WHERE p."viaje_id" = v."id" AND p."estado" <> 'COMPLETADA');

-- 4. El chofer marco disponible despues de terminar (reporte LIBRE aun guardado).
UPDATE "viajes" v
SET "cerrado_at" = sub."libre_at",
    "cerrado_motivo" = 'DISPONIBLE'
FROM (
  SELECT v2."id", MIN(r."created_at") AS "libre_at"
  FROM "viajes" v2
  JOIN "reportes_chofer" r ON r."chofer_id" = v2."chofer_id" AND r."tipo_reporte" = 'LIBRE'
  WHERE v2."fecha_cierre" IS NOT NULL AND r."created_at" >= v2."fecha_cierre" - INTERVAL '1 minute'
  GROUP BY v2."id"
) sub
WHERE v."id" = sub."id"
  AND v."cerrado_at" IS NULL
  AND v."estado_logistico" <> 'CANCELADO'
  AND v."estado_financiero" = 'PENDIENTE'
  AND NOT (v."retorno_inicio_at" IS NOT NULL AND v."retorno_fin_at" IS NULL)
  AND NOT EXISTS (SELECT 1 FROM "paradas" p WHERE p."viaje_id" = v."id" AND p."estado" <> 'COMPLETADA');

-- 5. Al chofer le agendaron otro viaje despues de terminar este.
UPDATE "viajes" v
SET "cerrado_at" = sub."nuevo_at",
    "cerrado_motivo" = 'NUEVO_VIAJE'
FROM (
  SELECT v2."id", MIN(o."created_at") AS "nuevo_at"
  FROM "viajes" v2
  JOIN "viajes" o ON o."chofer_id" = v2."chofer_id" AND o."id" <> v2."id" AND o."estado_logistico" <> 'CANCELADO'
  WHERE v2."fecha_cierre" IS NOT NULL AND o."created_at" >= v2."fecha_cierre"
  GROUP BY v2."id"
) sub
WHERE v."id" = sub."id"
  AND v."cerrado_at" IS NULL
  AND v."estado_logistico" <> 'CANCELADO'
  AND v."estado_financiero" = 'PENDIENTE'
  AND NOT (v."retorno_inicio_at" IS NOT NULL AND v."retorno_fin_at" IS NULL)
  AND NOT EXISTS (SELECT 1 FROM "paradas" p WHERE p."viaje_id" = v."id" AND p."estado" <> 'COMPLETADA');
