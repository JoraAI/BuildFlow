-- Fleet master, transport mode, planned trip times, tentative delivery ETAs.

CREATE TYPE "FleetVehicleOwnership" AS ENUM ('OWN', 'HIRED_STANDING');
CREATE TYPE "TransportMode" AS ENUM ('OWN', 'THIRD_PARTY');

CREATE TABLE "fleet_vehicles" (
    "id" UUID NOT NULL,
    "company_id" UUID NOT NULL,
    "registration_number" TEXT NOT NULL,
    "display_name" TEXT,
    "ownership" "FleetVehicleOwnership" NOT NULL DEFAULT 'OWN',
    "default_driver_name" TEXT,
    "transporter_name" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "fleet_vehicles_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "fleet_vehicles_company_id_registration_number_key" ON "fleet_vehicles"("company_id", "registration_number");
CREATE INDEX "fleet_vehicles_company_id_is_active_idx" ON "fleet_vehicles"("company_id", "is_active");
ALTER TABLE "fleet_vehicles" ADD CONSTRAINT "fleet_vehicles_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "delivery_run_vehicles" ADD COLUMN "fleet_vehicle_id" UUID;
ALTER TABLE "delivery_run_vehicles" ADD COLUMN "transport_mode" "TransportMode" NOT NULL DEFAULT 'OWN';
ALTER TABLE "delivery_run_vehicles" ADD COLUMN "transporter_name" TEXT;
ALTER TABLE "delivery_run_vehicles" ADD COLUMN "planned_depart_at" TIMESTAMP(3);
ALTER TABLE "delivery_run_vehicles" ADD COLUMN "planned_return_at" TIMESTAMP(3);
CREATE INDEX "delivery_run_vehicles_fleet_vehicle_id_idx" ON "delivery_run_vehicles"("fleet_vehicle_id");
ALTER TABLE "delivery_run_vehicles" ADD CONSTRAINT "delivery_run_vehicles_fleet_vehicle_id_fkey" FOREIGN KEY ("fleet_vehicle_id") REFERENCES "fleet_vehicles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "delivery_run_lines" ADD COLUMN "tentative_delivery_at" TIMESTAMP(3);

ALTER TABLE "delivery_challans" ADD COLUMN "tentative_delivery_at" TIMESTAMP(3);