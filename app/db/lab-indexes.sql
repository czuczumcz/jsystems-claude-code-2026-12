-- Indexes for lab.db (ADR-003 §6). Applied by `npm run db:seed` after the unchanged loader; followed by ANALYZE.
CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_orders_customer ON orders(customer_id);
CREATE INDEX IF NOT EXISTS idx_complaints_order ON complaints(order_id);
CREATE INDEX IF NOT EXISTS idx_complaints_product_type_created ON complaints(product_id, type, created_at);
CREATE INDEX IF NOT EXISTS idx_complaints_created ON complaints(created_at);
