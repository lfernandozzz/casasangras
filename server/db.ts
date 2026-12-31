import mysql, { type Pool } from 'mysql2/promise';
import { catalog, type CatalogItem } from './catalog.js';

export type ProductRecord = CatalogItem & { active: boolean; updatedAt?: string };
export type StoredOrder = {
  id: string;
  customerName: string;
  city: string;
  itemsJson: string;
  totalCents: number;
  paymentStatus: string;
  fulfillmentStatus: string;
  preferenceId?: string;
  paymentId?: string;
  addressJson?: string;
  createdAt?: string;
};
export type AdminSummary = {
  activeCount: number;
  pendingCount: number;
  abandonedCount: number;
  cancelledCount: number;
  approvedOrderCount: number;
  approvedRevenueCents: number;
  activeProductCount: number;
  recentOrders: StoredOrder[];
};

let pool: Pool | undefined;

export async function initDatabase(): Promise<boolean> {
  const url = process.env.DATABASE_URL ?? process.env.DRIZZLE_DATABASE_URL;
  if (!url) { console.warn('DATABASE_URL não configurada; o preview usará memória temporária.'); return false; }
  try {
    const parsed = new URL(url);
    const sslParameter = parsed.searchParams.get('ssl')?.trim().toLowerCase();
    const sslMode = parsed.searchParams.get('ssl-mode')?.trim().toUpperCase();
    const tlsRequested = parsed.protocol === 'mysqls:'
      || (sslParameter !== undefined && !['0', 'false', 'off', 'no'].includes(sslParameter))
      || sslMode === 'REQUIRED'
      || sslMode === 'VERIFY_IDENTITY'
      || parsed.searchParams.has('sslaccept')
      || parsed.hostname.endsWith('.tidbcloud.com');
    pool = mysql.createPool({
      host: parsed.hostname,
      port: parsed.port ? Number(parsed.port) : 3306,
      user: decodeURIComponent(parsed.username),
      password: decodeURIComponent(parsed.password),
      database: parsed.pathname.replace(/^\//, ''),
      ssl: tlsRequested ? { rejectUnauthorized: true } : undefined,
      waitForConnections: true,
      connectionLimit: 5,
      connectTimeout: 10000,
      enableKeepAlive: true,
      keepAliveInitialDelay: 10000
    });
    await pool.query(`CREATE TABLE IF NOT EXISTS products (
      id VARCHAR(20) PRIMARY KEY, name VARCHAR(120) NOT NULL, price_cents INT NOT NULL,
      category VARCHAR(50) NOT NULL, image VARCHAR(500) NOT NULL, image_data LONGTEXT NULL, description TEXT NOT NULL,
      active BOOLEAN NOT NULL DEFAULT TRUE, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    )`);
    await pool.query(`CREATE TABLE IF NOT EXISTS orders (
      id VARCHAR(36) PRIMARY KEY, customer_name VARCHAR(80) NOT NULL, city VARCHAR(80) NOT NULL DEFAULT '',
      items_json LONGTEXT NOT NULL, total_cents INT NOT NULL, status VARCHAR(32) NOT NULL DEFAULT 'pending',
      payment_status VARCHAR(32) NOT NULL DEFAULT 'pending', fulfillment_status VARCHAR(32) NOT NULL DEFAULT 'waiting',
      preference_id VARCHAR(80) NULL, payment_id VARCHAR(80) NULL, address_json LONGTEXT NULL, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_orders_payment_id (payment_id), INDEX idx_orders_preference_id (preference_id),
      INDEX idx_orders_created_at (created_at), INDEX idx_orders_payment_status (payment_status),
      INDEX idx_orders_fulfillment_status (fulfillment_status)
    )`);
    for (const statement of [
      "ALTER TABLE orders ADD COLUMN payment_status VARCHAR(32) NOT NULL DEFAULT 'pending'",
      "ALTER TABLE orders ADD COLUMN fulfillment_status VARCHAR(32) NOT NULL DEFAULT 'waiting'"
      ,"ALTER TABLE orders ADD COLUMN address_json LONGTEXT NULL"
      ,"ALTER TABLE products MODIFY COLUMN image VARCHAR(500) NOT NULL"
      ,"ALTER TABLE products ADD COLUMN image_data LONGTEXT NULL"
    ]) { try { await pool.query(statement); } catch (error) { if (!String(error).includes('Duplicate column')) throw error; } }
    await pool.query("UPDATE orders SET payment_status = status WHERE payment_status = 'pending' AND status <> 'pending'");
    await pool.query("UPDATE products SET category = 'Cama/mesa e banho' WHERE category = 'Mesa posta'");
    await pool.query("UPDATE products SET category = 'UTILIDADE DOMÉSTICA' WHERE category = 'Cozinha'");
    await pool.query("UPDATE products SET category = 'Festas' WHERE category = 'Natal'");
    for (const item of catalog) {
      await pool.execute(`INSERT IGNORE INTO products (id,name,price_cents,category,image,image_data,description,active) VALUES (?,?,?,?,?,?,?,TRUE)`, [item.id, item.name, Math.round(item.price * 100), item.category, item.image, item.imageData ?? null, item.description]);
    }
    await pool.query("DELETE FROM products WHERE id IN ('MA01','MA02','MA03','MA04','MA05','MA06','MA07','NT01','NT02','NT03','NT04','NT05','NT06','NT07','NT08','NT09')");
    return true;
  } catch (error) { console.error('Não foi possível inicializar o banco:', error); pool = undefined; return false; }
}
export function databaseReady(): boolean { return Boolean(pool); }
export async function checkDatabase(): Promise<boolean> {
  if (!pool) return false;
  try { await pool.query('SELECT 1'); return true; } catch { return false; }
}
function requirePool(): Pool { if (!pool) throw new Error('Banco não configurado'); return pool; }
function mapProduct(row: any): ProductRecord { return { id: row.id, name: row.name, price: Number(row.price_cents) / 100, category: row.category, image: row.image, description: row.description, active: Boolean(row.active), updatedAt: row.updated_at?.toISOString?.() ?? String(row.updated_at ?? '') }; }
function mapOrder(row: any): StoredOrder { return { id: row.id, customerName: row.customer_name, city: row.city, itemsJson: row.items_json, totalCents: Number(row.total_cents), paymentStatus: row.payment_status ?? row.status, fulfillmentStatus: row.fulfillment_status ?? 'waiting', preferenceId: row.preference_id ?? undefined, paymentId: row.payment_id ?? undefined, addressJson: row.address_json ?? undefined, createdAt: row.created_at?.toISOString?.() ?? String(row.created_at ?? '') }; }
export async function listProducts(activeOnly = false): Promise<ProductRecord[]> { const [rows] = await requirePool().query(`SELECT * FROM products ${activeOnly ? 'WHERE active = TRUE' : ''} ORDER BY created_at DESC, name ASC`); return (rows as any[]).map(mapProduct); }
export async function findProduct(id: string): Promise<ProductRecord | undefined> { const [rows] = await requirePool().query('SELECT * FROM products WHERE id = ? LIMIT 1', [id]); const row = (rows as any[])[0]; return row ? mapProduct(row) : undefined; }
export async function insertProduct(product: CatalogItem): Promise<void> { await requirePool().execute('INSERT INTO products (id,name,price_cents,category,image,image_data,description,active) VALUES (?,?,?,?,?,?,?,TRUE)', [product.id, product.name, Math.round(product.price * 100), product.category, product.image, product.imageData ?? null, product.description]); }
export async function updateProduct(id: string, product: CatalogItem): Promise<void> { await requirePool().execute('UPDATE products SET name=?,price_cents=?,category=?,image=?,image_data=COALESCE(?, image_data),description=? WHERE id=?', [product.name, Math.round(product.price * 100), product.category, product.image, product.imageData ?? null, product.description, id]); }
export async function getProductImage(id: string): Promise<string | undefined> { const [rows] = await requirePool().query('SELECT image_data FROM products WHERE id=? AND image_data IS NOT NULL LIMIT 1', [id]); const row = (rows as any[])[0]; return row?.image_data ? String(row.image_data) : undefined; }
export async function deleteProduct(id: string): Promise<void> { await requirePool().execute('DELETE FROM products WHERE id=?', [id]); }
export async function setProductActive(id: string, active: boolean): Promise<void> { await requirePool().execute('UPDATE products SET active=? WHERE id=?', [active, id]); }
export async function insertOrder(order: StoredOrder): Promise<void> { await requirePool().execute(`INSERT INTO orders (id,customer_name,city,items_json,total_cents,status,payment_status,fulfillment_status,preference_id,payment_id,address_json) VALUES (?,?,?,?,?,?,?,?,?,?,?)`, [order.id, order.customerName, order.city, order.itemsJson, order.totalCents, order.paymentStatus, order.paymentStatus, order.fulfillmentStatus, order.preferenceId ?? null, order.paymentId ?? null, order.addressJson ?? null]); }
export async function setPreference(id: string, preferenceId: string): Promise<void> { await requirePool().execute('UPDATE orders SET preference_id=? WHERE id=?', [preferenceId, id]); }
export async function setPayment(id: string, status: string, paymentId: string): Promise<void> { await requirePool().execute('UPDATE orders SET status=?,payment_status=?,payment_id=? WHERE id=?', [status, status, paymentId, id]); }
export async function setFulfillment(id: string, status: string): Promise<void> { await requirePool().execute('UPDATE orders SET fulfillment_status=? WHERE id=?', [status, id]); }
export async function findOrder(id: string): Promise<StoredOrder | undefined> { const [rows] = await requirePool().query('SELECT * FROM orders WHERE id=? LIMIT 1', [id]); const row = (rows as any[])[0]; return row ? mapOrder(row) : undefined; }
export async function findOrderByPaymentReference(id: string): Promise<StoredOrder | undefined> { const [rows] = await requirePool().query('SELECT * FROM orders WHERE id=? OR preference_id=? LIMIT 1', [id, id]); const row = (rows as any[])[0]; return row ? mapOrder(row) : undefined; }
export async function listOrders(view?: string): Promise<StoredOrder[]> {
  const filters: Record<string, string> = {
    active: "((payment_status IN ('approved','authorized')) OR fulfillment_status IN ('preparing','ready','delivered') OR (payment_status = 'pending' AND created_at >= NOW() - INTERVAL 24 HOUR)) AND fulfillment_status <> 'cancelled'",
      pending: "payment_status = 'pending' AND created_at >= NOW() - INTERVAL 24 HOUR AND fulfillment_status <> 'cancelled'",
      abandoned: "payment_status = 'pending' AND created_at < NOW() - INTERVAL 24 HOUR",
      cancelled: "(payment_status IN ('rejected','cancelled') OR fulfillment_status = 'cancelled')",
      paid: "payment_status IN ('approved','authorized')"
  };
  const filter = view && filters[view];
  const [rows] = await requirePool().query(`SELECT * FROM orders${filter ? ` WHERE ${filter}` : ''} ORDER BY created_at DESC`);
  return (rows as any[]).map(mapOrder);
}
export async function listOrdersReport(period: 'week' | 'month'): Promise<StoredOrder[]> {
  const interval = period === 'month' ? '30 DAY' : '7 DAY';
  const [rows] = await requirePool().query(`SELECT * FROM orders WHERE created_at >= NOW() - INTERVAL ${interval} ORDER BY created_at DESC`);
  return (rows as any[]).map(mapOrder);
}
export async function getAdminSummary(): Promise<AdminSummary> {
  const [counts] = await requirePool().query(`SELECT
    COALESCE(SUM(CASE WHEN ((payment_status IN ('approved','authorized')) OR fulfillment_status IN ('preparing','ready','delivered') OR (payment_status = 'pending' AND created_at >= NOW() - INTERVAL 24 HOUR)) AND fulfillment_status <> 'cancelled' THEN 1 ELSE 0 END), 0) AS active_count,
    COALESCE(SUM(CASE WHEN payment_status = 'pending' AND created_at >= NOW() - INTERVAL 24 HOUR AND fulfillment_status <> 'cancelled' THEN 1 ELSE 0 END), 0) AS pending_count,
    COALESCE(SUM(CASE WHEN payment_status = 'pending' AND created_at < NOW() - INTERVAL 24 HOUR THEN 1 ELSE 0 END), 0) AS abandoned_count,
    COALESCE(SUM(CASE WHEN payment_status IN ('rejected','cancelled') OR fulfillment_status = 'cancelled' THEN 1 ELSE 0 END), 0) AS cancelled_count,
    COALESCE(SUM(CASE WHEN payment_status IN ('approved','authorized') THEN 1 ELSE 0 END), 0) AS approved_order_count,
    COALESCE(SUM(CASE WHEN payment_status IN ('approved','authorized') THEN total_cents ELSE 0 END), 0) AS approved_revenue_cents
    FROM orders`);
  const [products] = await requirePool().query('SELECT COUNT(*) AS active_product_count FROM products WHERE active = TRUE');
  const [recent] = await requirePool().query('SELECT * FROM orders ORDER BY created_at DESC LIMIT 5');
  const count = (counts as any[])[0] ?? {}; const productCount = (products as any[])[0] ?? {};
  return { activeCount: Number(count.active_count), pendingCount: Number(count.pending_count), abandonedCount: Number(count.abandoned_count), cancelledCount: Number(count.cancelled_count), approvedOrderCount: Number(count.approved_order_count), approvedRevenueCents: Number(count.approved_revenue_cents), activeProductCount: Number(productCount.active_product_count), recentOrders: (recent as any[]).map(mapOrder) };
}
