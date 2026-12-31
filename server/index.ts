import crypto from 'node:crypto';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import { catalog, catalogById, type CatalogItem } from './catalog.js';
import { checkDatabase, databaseReady, deleteProduct, findOrder, findOrderByPaymentReference, findProduct, getAdminSummary, getProductImage, initDatabase, insertOrder, insertProduct, listOrders, listOrdersReport, listProducts, setFulfillment, setPayment, setPreference, setProductActive, updateProduct, type ProductRecord, type StoredOrder } from './db.js';

const app = express();
const root = process.cwd();
const publicRoot = path.join(root, 'public');
const memoryOrders = new Map<string, StoredOrder>();
const memoryProducts = new Map(catalog.map((product) => [product.id, { ...product, active: true }]));
const allowedFulfillment = new Set(['waiting', 'preparing', 'ready', 'delivered', 'cancelled']);
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));
app.use('/api', helmet({ contentSecurityPolicy: false, frameguard: false }));

function text(value: unknown, max: number): string { return typeof value === 'string' ? value.trim().slice(0, max) : ''; }
function clientIp(req: Request): string { return text(req.header('x-forwarded-for')?.split(',')[0] ?? req.socket.remoteAddress ?? 'unknown', 100); }
function rateLimit(scope: string, windowMs: number, max: number) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const key = `${scope}:${clientIp(req)}`;
    const now = Date.now();
    const current = rateBuckets.get(key);
    const bucket = !current || current.resetAt <= now ? { count: 0, resetAt: now + windowMs } : current;
    bucket.count += 1;
    rateBuckets.set(key, bucket);
    if (bucket.count > max) { res.status(429).json({ error: 'Muitas tentativas. Tente novamente mais tarde.' }); return; }
    next();
  };
}
function configuredBaseUrl(): string | undefined {
  const configured = text(process.env.APP_URL, 300).replace(/\/$/, '');
  return /^https:\/\//i.test(configured) ? configured : undefined;
}
function mapProduct(product: ProductRecord | CatalogItem): Record<string, unknown> { const { imageData: _imageData, ...safeProduct } = product; return { ...safeProduct, price: Number(product.price) }; }
function requireDatabase(): void { if (!databaseReady()) throw new Error('Banco de dados indisponível.'); }
async function saveOrder(order: StoredOrder): Promise<void> { requireDatabase(); memoryOrders.set(order.id, order); await insertOrder(order); }
async function updatePreference(id: string, preferenceId: string): Promise<void> { const memory = memoryOrders.get(id); if (memory) memory.preferenceId = preferenceId; requireDatabase(); await setPreference(id, preferenceId); }
async function updatePayment(id: string, status: string, paymentId: string): Promise<void> { const memory = memoryOrders.get(id); if (memory) { memory.paymentStatus = status; memory.paymentId = paymentId; } requireDatabase(); await setPayment(id, status, paymentId); }
async function loadOrder(id: string): Promise<StoredOrder | undefined> { if (databaseReady()) return findOrder(id); return memoryOrders.get(id); }
async function loadOrderByPaymentReference(id: string): Promise<StoredOrder | undefined> { if (databaseReady()) return findOrderByPaymentReference(id); return memoryOrders.get(id); }
const wait = (milliseconds: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, milliseconds));
async function activeProductList(): Promise<Array<Record<string, unknown>>> {
  if (!databaseReady()) return [...memoryProducts.values()].filter((product) => product.active).map(mapProduct);
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try { return (await listProducts(true)).map(mapProduct); }
    catch (error) { lastError = error; if (attempt < 2) await wait(250 * (attempt + 1)); }
  }
  throw lastError;
}
async function findTrustedProduct(id: string): Promise<ProductRecord | CatalogItem | undefined> { if (databaseReady()) return findProduct(id); return memoryProducts.get(id) ?? catalogById.get(id); }

function normalizeProduct(body: unknown): CatalogItem {
  const data = body as Record<string, unknown>;
  const id = text(data?.id, 20).toUpperCase(); const name = text(data?.name, 120); const category = text(data?.category, 50); const rawImage = text(data?.image, 500); const imageData = text(data?.imageData, 900000); const image = imageData ? `uploaded:${id}` : (/^https:\/\//i.test(rawImage) ? rawImage : rawImage.replace(/\.webp$/i, '')); const description = text(data?.description, 500); const price = Number(String(data?.price ?? '').replace(',', '.'));
  if (!/^[A-Z0-9]{2,20}$/.test(id) || name.length < 2 || category.length < 2 || !(/^[a-z0-9-]+$/i.test(image) || /^https:\/\//i.test(image) || /^uploaded:[A-Z0-9]{2,20}$/.test(image)) || (imageData && !/^data:image\/(?:webp|jpeg|png);base64,[A-Za-z0-9+/]+=*$/.test(imageData)) || description.length < 2 || !Number.isFinite(price) || price <= 0 || price > 100000) throw new Error('Dados do produto inválidos.');
  return { id, name, price: Math.round(price * 100) / 100, category, image, description, ...(imageData ? { imageData } : {}) };
}
function normalizeAddress(input: unknown): { whatsapp: string; cep: string; street: string; number: string; complement: string; neighborhood: string; city: string; state: string; reference: string } {
  const data = (input ?? {}) as Record<string, unknown>;
  const address = { whatsapp: text(data.whatsapp, 15).replace(/\D/g, ''), cep: text(data.cep, 9), street: text(data.street, 120), number: text(data.number, 20), complement: text(data.complement, 80), neighborhood: text(data.neighborhood, 80), city: text(data.city, 80), state: text(data.state, 2).toUpperCase(), reference: text(data.reference, 120) };
  if (!/^\d{10,11}$/.test(address.whatsapp) || !/^\d{5}-?\d{3}$/.test(address.cep) || address.street.length < 2 || address.number.length < 1 || address.neighborhood.length < 2 || address.city.length < 2 || !/^[A-Z]{2}$/.test(address.state)) throw new Error('Informe o WhatsApp e um endereço de entrega completo.');
  address.cep = address.cep.replace(/\D/g, '');
  return address;
}
async function validateItems(input: unknown): Promise<{ items: Array<{ id: string; quantity: number; title: string; unitPrice: number }>; totalCents: number }> {
  if (!Array.isArray(input) || input.length === 0 || input.length > 50) throw new Error('Carrinho inválido.');
  const items: Array<{ id: string; quantity: number; title: string; unitPrice: number }> = []; let totalCents = 0;
  for (const raw of input) { const item = raw as Record<string, unknown>; const id = text(item?.id, 20); const quantity = Number(item?.quantity); const product = await findTrustedProduct(id); if (!product || ('active' in product && !product.active) || !Number.isInteger(quantity) || quantity < 1 || quantity > 999) throw new Error('Produto ou quantidade inválida.'); const unitCents = Math.round(product.price * 100); totalCents += unitCents * quantity; items.push({ id, quantity, title: product.name, unitPrice: product.price }); }
  if (totalCents <= 0 || totalCents > 10000000) throw new Error('Valor do pedido inválido.'); return { items, totalCents };
}
function parseSignature(value: string): Record<string, string> { const result: Record<string, string> = {}; for (const part of value.split(',')) { const [key, val] = part.trim().split('='); if (key && val) result[key] = val; } return result; }
function validWebhook(req: Request, dataId: string): boolean { const secret = process.env.MP_WEBHOOK_SECRET; const signature = req.header('x-signature'); const requestId = req.header('x-request-id'); if (!secret || !signature || !requestId || !dataId) return false; const parsed = parseSignature(signature); if (!parsed.ts || !parsed.v1) return false; const manifest = `id:${dataId};request-id:${requestId};ts:${parsed.ts};`; const expected = crypto.createHmac('sha256', secret).update(manifest).digest('hex'); const given = Buffer.from(parsed.v1); const actual = Buffer.from(expected); return given.length === actual.length && crypto.timingSafeEqual(given, actual); }
async function fetchPayment(paymentId: string): Promise<{ status?: string; external_reference?: string }> { const token = process.env.MP_ACCESS_TOKEN; if (!token) throw new Error('Mercado Pago não configurado.'); const response = await fetch(`https://api.mercadopago.com/v1/payments/${encodeURIComponent(paymentId)}`, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } }); const data = await response.json() as { status?: string; external_reference?: string; message?: string }; if (!response.ok) throw new Error(data.message || 'Não foi possível consultar o pagamento.'); return data; }

function adminPassword(): string { return text(process.env.ADMIN_PASSWORD, 200); }
function sessionSecret(): string { return text(process.env.SESSION_SECRET, 300); }
function validAdminConfiguration(): boolean { return Buffer.byteLength(adminPassword(), 'utf8') >= 16 && Buffer.byteLength(sessionSecret(), 'utf8') >= 32; }
function sessionToken(expiry: number): string { const secret = sessionSecret(); const payload = String(expiry); return `${payload}.${crypto.createHmac('sha256', secret).update(payload).digest('hex')}`; }
function readSession(req: Request): string | undefined { return req.headers.cookie?.split(';').map((item) => item.trim()).find((item) => item.startsWith('__Host-admin_session='))?.slice('__Host-admin_session='.length); }
function adminSessionValid(req: Request): boolean { const raw = readSession(req); if (!validAdminConfiguration() || !raw) return false; const [expiry, signature] = raw.split('.'); if (!expiry || !signature || Number(expiry) < Date.now()) return false; const expected = sessionToken(Number(expiry)).split('.')[1]; const given = Buffer.from(signature); const actual = Buffer.from(expected); return given.length === actual.length && crypto.timingSafeEqual(given, actual); }
function requireAdmin(req: Request, res: Response, next: NextFunction): void { if (!adminSessionValid(req)) { res.status(401).json({ error: 'Não foi possível autenticar.' }); return; } next(); }
function publicOrder(order: StoredOrder): Record<string, unknown> { return { ...order, itemsJson: order.itemsJson }; }
function csvCell(value: unknown): string { return `"${String(value ?? '').replace(/"/g, '""')}"`; }
function orderItemsText(order: StoredOrder): string { try { return (JSON.parse(order.itemsJson) as Array<{ quantity?: number; title?: string; id?: string }>).map((item) => `${item.quantity ?? 0}x ${item.title ?? item.id ?? ''}`).join(' | '); } catch { return order.itemsJson; } }
function orderAddressText(order: StoredOrder): string { try { const address = JSON.parse(order.addressJson ?? '{}') as Record<string, string>; return [address.street && `${address.street}, ${address.number ?? ''}`, address.neighborhood, address.city && `${address.city} - ${address.state ?? ''}`, address.cep, address.whatsapp && `WhatsApp: ${address.whatsapp}`].filter(Boolean).join(' | '); } catch { return ''; } }
function ordersCsv(orders: StoredOrder[], period: string): string { const header = ['Pedido', 'Data', 'Cliente', 'WhatsApp', 'Itens', 'Total', 'Pagamento', 'Entrega', 'Endereço']; const rows = orders.map((order) => { const address = orderAddressText(order); const whatsapp = address.match(/WhatsApp: (\d+)/)?.[1] ?? ''; return [order.id, order.createdAt, order.customerName, whatsapp, orderItemsText(order), (order.totalCents / 100).toFixed(2).replace('.', ','), order.paymentStatus, order.fulfillmentStatus, address]; }); return `\uFEFFRelatório ${period}\n${header.map(csvCell).join(';')}\n${rows.map((row) => row.map(csvCell).join(';')).join('\n')}\n`; }

app.get('/api/health', async (_req, res) => res.json({ ok: true, database: await checkDatabase() }));
app.get('/api/products', async (_req, res) => { try { return res.json(await activeProductList()); } catch { return res.status(503).json({ error: 'Catálogo indisponível.' }); } });
app.get('/api/images/:id', async (req, res) => { try { requireDatabase(); const data = await getProductImage(text(req.params.id, 20).toUpperCase()); if (!data) return res.sendStatus(404); const match = /^data:(image\/(?:webp|jpeg|png));base64,([A-Za-z0-9+/]+=*)$/.exec(data); if (!match) return res.sendStatus(404); const cachePolicy = 'public, max-age=31536000, immutable, s-maxage=31536000'; res.setHeader('Cache-Control', cachePolicy); res.setHeader('Vercel-CDN-Cache-Control', 'public, max-age=31536000, immutable'); res.type(match[1]).send(Buffer.from(match[2], 'base64')); } catch { return res.sendStatus(404); } });
app.post('/api/checkout/preferences', rateLimit('checkout', 10 * 60 * 1000, 10), async (req, res) => {
  try {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) return res.status(400).json({ error: 'Requisição inválida.' });
    const token = process.env.MP_ACCESS_TOKEN; if (!token) return res.status(503).json({ error: 'O Mercado Pago ainda não foi configurado no servidor.' });
    const { items, totalCents } = await validateItems((req.body as Record<string, unknown>).items); const customer = (req.body as Record<string, unknown>).customer as Record<string, unknown>; const customerName = text(customer?.name, 80); const address = normalizeAddress((req.body as Record<string, unknown>).address); const city = address.city; if (customerName.length < 2) return res.status(400).json({ error: 'Informe seu nome.' });
    const origin = configuredBaseUrl(); if (!origin) return res.status(503).json({ error: 'APP_URL não configurada no servidor.' });
    const orderId = crypto.randomUUID(); await saveOrder({ id: orderId, customerName, city, addressJson: JSON.stringify(address), itemsJson: JSON.stringify(items), totalCents, paymentStatus: 'pending', fulfillmentStatus: 'waiting' });
    const preferencePayload = { items: items.map((item) => ({ title: item.title, quantity: item.quantity, unit_price: item.unitPrice, currency_id: 'BRL' })), external_reference: orderId, notification_url: `${origin}/api/payments/webhook`, back_urls: { success: `${origin}/?payment=success&order_id=${encodeURIComponent(orderId)}`, failure: `${origin}/?payment=failure&order_id=${encodeURIComponent(orderId)}`, pending: `${origin}/?payment=pending&order_id=${encodeURIComponent(orderId)}` }, auto_return: 'all', payer: { name: customerName } };
    const response = await fetch('https://api.mercadopago.com/checkout/preferences', { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify(preferencePayload) }); const data = await response.json() as { id?: string; init_point?: string; sandbox_init_point?: string; message?: string }; if (!response.ok || !data.id) return res.status(502).json({ error: data.message || 'Mercado Pago recusou a preferência.' }); await updatePreference(orderId, data.id); const testMode = process.env.MP_MODE === 'test' || token.startsWith('TEST-'); const checkoutUrl = testMode ? (data.sandbox_init_point || data.init_point) : data.init_point; if (!checkoutUrl) return res.status(502).json({ error: 'Mercado Pago não retornou o endereço do checkout.' }); return res.status(201).json({ orderId, checkoutUrl });
  } catch (error) { return res.status(error instanceof Error && error.message === 'Banco de dados indisponível.' ? 503 : 400).json({ error: error instanceof Error ? error.message : 'Não foi possível iniciar o checkout.' }); }
});
app.get('/api/orders/:id', async (req, res) => { const order = await loadOrder(text(req.params.id, 80)); if (!order) return res.status(404).json({ error: 'Pedido não encontrado.' }); return res.json({ id: order.id, paymentStatus: order.paymentStatus, fulfillmentStatus: order.fulfillmentStatus, totalCents: order.totalCents }); });
app.post('/api/payments/webhook', async (req, res) => { const dataId = text(req.query['data.id'] ?? req.query.id ?? req.body?.data?.id, 100); if (!validWebhook(req, dataId)) return res.status(401).json({ error: 'Assinatura inválida.' }); if (text(req.query.type ?? req.body?.type, 30) !== 'payment' && req.body?.type !== 'payment') return res.sendStatus(200); try { const payment = await fetchPayment(dataId); const order = await loadOrderByPaymentReference(text(payment.external_reference, 80)); if (order && payment.status) await updatePayment(order.id, payment.status, dataId); return res.sendStatus(200); } catch (error) { console.error('Webhook Mercado Pago:', error instanceof Error ? error.message : 'falha'); return res.sendStatus(500); } });

app.post('/api/admin/login', rateLimit('admin-login', 15 * 60 * 1000, 5), (req, res) => { if (!validAdminConfiguration()) { console.warn('Configuração administrativa ausente ou insegura.'); return res.status(503).json({ error: 'Login administrativo indisponível.' }); } const supplied = text(req.body?.password, 200); const expected = Buffer.from(adminPassword()); const actual = Buffer.from(supplied); if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) return res.status(401).json({ error: 'Não foi possível autenticar.' }); const expiry = Date.now() + 1000 * 60 * 60 * 4; res.setHeader('Set-Cookie', `__Host-admin_session=${sessionToken(expiry)}; HttpOnly; Path=/; SameSite=Strict; Secure; Max-Age=14400`); return res.json({ ok: true }); });
app.post('/api/admin/logout', (_req, res) => { res.setHeader('Set-Cookie', '__Host-admin_session=; HttpOnly; Path=/; SameSite=Strict; Secure; Max-Age=0'); res.json({ ok: true }); });
app.get('/api/admin/me', requireAdmin, (_req, res) => res.json({ ok: true }));
app.get('/api/admin/products', requireAdmin, async (_req, res) => { try { requireDatabase(); return res.json(await listProducts()); } catch { return res.status(503).json({ error: 'Banco indisponível.' }); } });
app.get('/api/admin/dashboard', requireAdmin, async (_req, res) => { try { requireDatabase(); const summary = await getAdminSummary(); return res.json({ ...summary, recentOrders: summary.recentOrders.map(publicOrder) }); } catch { return res.status(503).json({ error: 'Banco indisponível.' }); } });
app.post('/api/admin/products', requireAdmin, async (req, res) => { try { requireDatabase(); const product = normalizeProduct(req.body); if (await findProduct(product.id)) return res.status(409).json({ error: 'Esse código já existe.' }); await insertProduct(product); return res.status(201).json(mapProduct({ ...product, active: true })); } catch (error) { return res.status(error instanceof Error && error.message === 'Banco de dados indisponível.' ? 503 : 400).json({ error: error instanceof Error ? error.message : 'Produto inválido.' }); } });
app.put('/api/admin/products/:id', requireAdmin, async (req, res) => { try { requireDatabase(); const id = text(req.params.id, 20).toUpperCase(); const product = normalizeProduct({ ...(req.body as object), id }); await updateProduct(id, product); return res.json(mapProduct({ ...product, active: true })); } catch (error) { return res.status(error instanceof Error && error.message === 'Banco de dados indisponível.' ? 503 : 400).json({ error: error instanceof Error ? error.message : 'Produto inválido.' }); } });
app.delete('/api/admin/products/:id', requireAdmin, async (req, res) => { try { const id = text(req.params.id, 20).toUpperCase(); if (!id) return res.status(400).json({ error: 'Produto inválido.' }); if (databaseReady()) await deleteProduct(id); else memoryProducts.delete(id); return res.json({ ok: true }); } catch { return res.status(503).json({ error: 'Banco indisponível.' }); } });
app.patch('/api/admin/products/:id/active', requireAdmin, async (req, res) => { try { requireDatabase(); await setProductActive(text(req.params.id, 20).toUpperCase(), Boolean(req.body?.active)); return res.json({ ok: true }); } catch { return res.status(503).json({ error: 'Banco indisponível.' }); } });
app.get('/api/admin/orders', requireAdmin, async (req, res) => { try { requireDatabase(); const requestedView = text(req.query.view, 30); const allowedViews = new Set(['active', 'paid', 'pending', 'abandoned', 'cancelled', 'all']); const view = allowedViews.has(requestedView) ? requestedView : 'active'; return res.json((await listOrders(view)).map(publicOrder)); } catch { return res.status(503).json({ error: 'Banco indisponível.' }); } });
app.get('/api/admin/reports/orders', requireAdmin, async (req, res) => { try { requireDatabase(); const period = text(req.query.period, 10); if (period !== 'week' && period !== 'month') return res.status(400).json({ error: 'Período inválido.' }); const label = period === 'week' ? 'últimos 7 dias' : 'últimos 30 dias'; res.setHeader('Content-Type', 'text/csv; charset=utf-8'); res.setHeader('Content-Disposition', `attachment; filename="relatorio-pedidos-${period}.csv"`); return res.send(ordersCsv(await listOrdersReport(period), label)); } catch { return res.status(503).json({ error: 'Banco indisponível.' }); } });
app.patch('/api/admin/orders/:id', requireAdmin, async (req, res) => { try { requireDatabase(); const id = text(req.params.id, 80); if (typeof req.body?.fulfillmentStatus === 'string') { const status = text(req.body.fulfillmentStatus, 30); if (!allowedFulfillment.has(status)) return res.status(400).json({ error: 'Status de entrega inválido.' }); await setFulfillment(id, status); } if (typeof req.body?.paymentStatus === 'string') { const status = text(req.body.paymentStatus, 30); if (!['pending', 'approved', 'authorized', 'rejected', 'refunded', 'cancelled'].includes(status)) return res.status(400).json({ error: 'Status de pagamento inválido.' }); await setPayment(id, status, 'admin'); } return res.json({ ok: true }); } catch { return res.status(503).json({ error: 'Banco indisponível.' }); } });

app.get('/', (_req, res) => res.sendFile(path.join(publicRoot, 'index.html')));
app.get('/gestao-casas-angra', (_req, res) => res.sendFile(path.join(publicRoot, 'admin.html')));
app.get(['/admin', '/admin.html'], (_req, res) => res.status(404).sendFile(path.join(publicRoot, '404.html')));
app.use(express.static(publicRoot, { dotfiles: 'deny', fallthrough: true }));
app.use((req, res) => { if (req.path.startsWith('/api/')) return res.status(404).json({ error: 'Rota não encontrada.' }); return res.status(404).sendFile(path.join(publicRoot, '404.html')); });

export const databaseInitialization = initDatabase();
export default app;
