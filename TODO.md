
## Hardening de segurança da Vercel
- [x] Sessão administrativa assinada com `SESSION_SECRET`, cookie `__Host-admin_session`, `HttpOnly`, `Secure`, `SameSite=Strict` e validade de 4 horas.
- [x] `ADMIN_PASSWORD` exige no mínimo 16 caracteres e respostas de login são genéricas.
- [x] Login administrativo e criação de checkout possuem rate limit de 5/15 minutos e 10/10 minutos por IP; a camada atual usa memória por instância serverless e deve ser substituída por Upstash/Redis para proteção distribuída.
- [x] CSP, X-Frame-Options, nosniff, Referrer-Policy e Permissions-Policy configurados em `vercel.json`; Helmet aplicado às APIs.
- [x] Catálogo público valida URLs de imagem e escapa dados dinâmicos antes de gerar HTML.
- [x] `APP_URL` não possui fallback fixo; checkout falha claramente sem URL HTTPS configurada.
- [x] Health check de produção retorna somente `{ ok: true }`; checkout e operações administrativas não usam memória como persistência quando o banco está indisponível.
- [x] Conexão MySQL interpreta TLS explícito e mantém verificação de certificado habilitada.
- [x] Dependências de produção auditadas sem vulnerabilidades conhecidas no momento da verificação.
- [ ] Configurar na Vercel `SESSION_SECRET` com pelo menos 32 bytes aleatórios e confirmar `APP_URL=https://casasangras-one.vercel.app`.
- [ ] Atualizar no Mercado Pago o webhook para `https://casasangras-one.vercel.app/api/payments/webhook`.
- [x] Organizar o painel de pedidos por visões de pedidos ativos, aguardando pagamento, checkouts abandonados, cancelados/recusados e todos os registros, sem apagar o histórico do banco.
