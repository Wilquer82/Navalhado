require('dotenv').config();
const express = require('express');
const cors = require('cors');
const mongoose = require('mongoose');

const models = [
  './models/Appointment',
  './models/Profissional',
  './models/Servico',
  './models/ConfiguracaoGeral',
  './models/User',
  './models/Bloqueio',
  './models/Produto',
  './models/Venda',
  './models/ClienteFidelidade',
  './models/ListaEspera',
  './models/ChaveAcessoMuse',
  './models/EventoAgenda',
  './models/AuditoriaAcesso',
  './models/IdempotenciaMuse',
  './models/AssinaturaPushProfissional',
  './models/SugestaoListaEspera'
];

models.forEach(m => require(m));

const authRoutes = require('./routes/auth');
const profissionaisRoutes = require('./routes/profissionais');
const servicosRoutes = require('./routes/servicos');
const bloqueiosRoutes = require('./routes/bloqueios');
const agendamentosRoutes = require('./routes/agendamentos');
const profissionalRoutes = require('./routes/profissional');
const produtosRoutes = require('./routes/produtos');
const vendasRoutes = require('./routes/vendas');
const fidelidadeRoutes = require('./routes/fidelidade');
const listaEsperaRoutes = require('./routes/lista-espera');
const museRoutes = require('./routes/muse');
const mcpRoutes = require('./routes/mcp');
const adminMuseChavesRoutes = require('./routes/admin-muse-chaves');
const adminRelatoriosRoutes = require('./routes/admin-relatorios');
const configuracaoRoutes = require('./routes/configuracao');
const { configuracaoVapid } = require('./services/lembretes');

const app = express();
const PORT = process.env.PORT || 5000;

if (process.env.NODE_ENV === 'production') {
  // Atrás do proxy do Render: req.ip real para rate limit/auditoria.
  app.set('trust proxy', 1);
}

// CORS a partir de CORS_ORIGINS (lista separada por vírgula).
// Sem env em produção, usa só as origens oficiais conhecidas.
// Localhost só fora de produção.
function origensPermitidas() {
  const doEnv = String(process.env.CORS_ORIGINS || '')
    .split(',')
    .map(origem => origem.trim().replace(/\/$/, ''))
    .filter(Boolean);
  // Env explícita é a lista exata. Sem env: origens oficiais conhecidas.
  const origens = doEnv.length ? doEnv : [
    'https://navalhado.onrender.com',
    'https://navalhado-86ac.onrender.com',
    'https://navalhadoback.onrender.com'
  ];
  if (!doEnv.length && process.env.NODE_ENV !== 'production') {
    for (const local of ['http://localhost:5173', 'http://localhost:3000']) {
      if (!origens.includes(local)) origens.push(local);
    }
  }
  return origens;
}

const origens = origensPermitidas();

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin) return callback(null, true);
      const origemLimpa = origin.replace(/\/$/, '');
      return callback(null, origens.includes(origemLimpa));
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS', 'PATCH'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Accept', 'Idempotency-Key', 'Mcp-Session-Id', 'MCP-Protocol-Version'],
    optionsSuccessStatus: 200
  })
);

app.use(express.json({ limit: '100kb' }));

// Health check leve e público, sem dados (uptime/Render).
const health = (req, res) => res.json({ status: 'ok' });
app.get('/health', health);
app.get('/api/health', health);

// Rotas
app.use('/api/auth', authRoutes);
app.use('/api/profissionais', profissionaisRoutes);
app.use('/api/servicos', servicosRoutes);
app.use('/api/bloqueios', bloqueiosRoutes);
app.use('/api/agendamentos', agendamentosRoutes);
app.use('/api/profissional', profissionalRoutes);
app.use('/api/produtos', produtosRoutes);
app.use('/api/vendas', vendasRoutes);
app.use('/api/fidelidade', fidelidadeRoutes);
app.use('/api/lista-espera', listaEsperaRoutes);
app.use('/api/muse/v1', museRoutes);
app.use('/api/mcp', mcpRoutes);
app.use('/api/admin/muse-chaves', adminMuseChavesRoutes);
app.use('/api/admin', adminRelatoriosRoutes);
app.use('/api/configuracao', configuracaoRoutes);

// Chave pública VAPID
app.get('/api/push/vapid-public-key', (req, res) => {
  const config = configuracaoVapid();
  if (!config?.publicKey) {
    return res.json({ publicKey: null, disponivel: false });
  }
  res.json({ publicKey: config.publicKey, disponivel: true });
});

// Rota pública de dados
app.get('/api/dados', async (req, res) => {
  const Profissional = mongoose.model('Profissional');
  res.json({
    profissionais: await Profissional.find({ ativo: true }).select(
      '-usuario -chavePix'
    )
  });
});

// 404
app.use((req, res) => {
  res.status(404).json({ erro: 'Rota não encontrada.' });
});

// Tratamento de erros
app.use((err, req, res, next) => {
  if (err.type === 'entity.too.large') {
    return res.status(413).json({ erro: 'Corpo da requisição muito grande.' });
  }
  console.error('⚠️ Erro:', err);
  res.status(err.status || 500).json({ erro: err.message || 'Erro interno.' });
});

module.exports = { app, PORT, origensPermitidas };
