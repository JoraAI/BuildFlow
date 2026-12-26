-- Quote / manual sales order → PO inbox channels (Enterprise IM).
ALTER TYPE "InboundOrderChannel" ADD VALUE IF NOT EXISTS 'QUOTE';
ALTER TYPE "InboundOrderChannel" ADD VALUE IF NOT EXISTS 'MANUAL';