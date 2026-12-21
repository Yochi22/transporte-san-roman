-- Revision (check) y huella de correcciones de los controles de combustible.
-- Aditiva: columnas nullable en controles_combustible y una tabla nueva.

CREATE TYPE "AccionHuellaCombustible" AS ENUM ('CORRECCION', 'REVISION', 'REVISION_ANULADA');

ALTER TABLE "controles_combustible"
    ADD COLUMN "revisado_at" TIMESTAMP(3),
    ADD COLUMN "revisado_por_id" TEXT,
    ADD COLUMN "revisado_por_nombre" TEXT;

CREATE TABLE "huellas_control_combustible" (
    "id" TEXT NOT NULL,
    "control_combustible_id" TEXT NOT NULL,
    "accion" "AccionHuellaCombustible" NOT NULL,
    "usuario_id" TEXT,
    "usuario_nombre" TEXT NOT NULL,
    "cambios" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "huellas_control_combustible_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "huellas_control_combustible_control_combustible_id_created__idx" ON "huellas_control_combustible"("control_combustible_id", "created_at");

ALTER TABLE "huellas_control_combustible" ADD CONSTRAINT "huellas_control_combustible_control_combustible_id_fkey" FOREIGN KEY ("control_combustible_id") REFERENCES "controles_combustible"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "huellas_control_combustible" ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE "huellas_control_combustible" FROM PUBLIC, anon, authenticated;
