process.env.NODE_ENV = process.env.NODE_ENV || 'test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'segredo-explicito-de-teste-navalhado';
process.env.CORS_ORIGINS = 'https://navalhado.onrender.com';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');

const User = require('../models/User');
const Profissional = require('../models/Profissional');
const Appointment = require('../models/Appointment');
const Bloqueio = require('../models/Bloqueio');
const ConfiguracaoGeral = require('../models/ConfiguracaoGeral');
const ClienteFidelidade = require('../models/ClienteFidelidade');
const Produto = require('../models/Produto');
const { autenticar, JWT_SECRET } = require('../middlewares/auth');
const authRouter = require('../routes/auth');
const agendamentosRouter = require('../routes/agendamentos');
const produtosRouter = require('../routes/produtos');
const profissionaisRouter = require('../routes/profissionais');
const { validarAgendamento } = require('../services/agenda');
const AuditoriaAcesso = require('../models/AuditoriaAcesso');
const EventoAgenda = require('../models/EventoAgenda');
// Auditoria/eventos sao best-effort e nao sao o foco destes testes.
AuditoriaAcesso.prototype.save = async function save() { return this; };
EventoAgenda.findOne = async () => null;
EventoAgenda.prototype.save = async function save() { return this; };
EventoAgenda.updateMany = async () => ({});

const SENHA_LEGADA = '12' + '34';

async function subirApp(montar) {
  const app = express();
  app.use(express.json());
  montar(app);
  const server = await new Promise(resolve => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });
  return { server, base: `http://127.0.0.1:${server.address().port}` };
}

test('produção sem JWT_SECRET não importa o middleware de auth', () => {
  const env = { ...process.env, NODE_ENV: 'production' };
  delete env.JWT_SECRET;
  assert.throws(() => execFileSync(
    process.execPath,
    ['-e', "require('./middlewares/auth')"],
    { cwd: path.join(__dirname, '..'), env, stdio: 'pipe' }
  ), /JWT_SECRET/);
});

test('seed não contém senha padrão conhecida e admin só via env', () => {
  const serverJs = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.doesNotMatch(serverJs, new RegExp(`bcrypt\\.hash\\(['"]${SENHA_LEGADA}['"]`));
  assert.match(serverJs, /ADMIN_EMAIL/);
  assert.match(serverJs, /ADMIN_PASSWORD/);
  const authJs = fs.readFileSync(path.join(__dirname, '..', 'middlewares', 'auth.js'), 'utf8');
  assert.doesNotMatch(authJs, /JWT_SECRET\s*=\s*process\.env\.JWT_SECRET\s*\|\|/);
});

test('login com precisaAlterarSenha devolve token restrito e bloqueia outras rotas', async t => {
  const adminId = new mongoose.Types.ObjectId();
  const admin = {
    _id: adminId,
    email: 'admin@teste.local',
    senha: await bcrypt.hash('senha-forte-1', 4),
    precisaAlterarSenha: true,
    async save() { return this; }
  };
  const originals = { userFindOne: User.findOne, userFindById: User.findById, profFindOne: Profissional.findOne };
  User.findOne = async () => admin;
  User.findById = async () => admin;
  Profissional.findOne = async () => null;
  t.after(() => {
    User.findOne = originals.userFindOne;
    User.findById = originals.userFindById;
    Profissional.findOne = originals.profFindOne;
  });

  const { server, base } = await subirApp(app => {
    app.use('/api/auth', authRouter);
    app.get('/api/protegida', autenticar, (req, res) => res.json({ ok: true }));
  });
  t.after(() => new Promise(resolve => server.close(resolve)));

  const login = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'admin@teste.local', senha: 'senha-forte-1' })
  });
  assert.equal(login.status, 200);
  const dados = await login.json();
  assert.equal(dados.precisaAlterarSenha, true);
  assert.ok(dados.token, 'login deve devolver token restrito para trocar a senha');
  assert.equal(jwt.verify(dados.token, JWT_SECRET).precisaAlterarSenha, true);

  const bloqueada = await fetch(`${base}/api/protegida`, {
    headers: { authorization: `Bearer ${dados.token}` }
  });
  assert.equal(bloqueada.status, 403);
  assert.equal((await bloqueada.json()).precisaAlterarSenha, true);

  const eu = await fetch(`${base}/api/auth/eu`, {
    headers: { authorization: `Bearer ${dados.token}` }
  });
  assert.equal(eu.status, 200);
});

test('login detecta senha legada conhecida e força troca', async t => {
  const admin = {
    _id: new mongoose.Types.ObjectId(),
    email: 'admin@teste.local',
    senha: await bcrypt.hash(SENHA_LEGADA, 4),
    precisaAlterarSenha: false,
    async save() { return this; }
  };
  const originals = { userFindOne: User.findOne, profFindOne: Profissional.findOne };
  User.findOne = async () => admin;
  Profissional.findOne = async () => null;
  t.after(() => {
    User.findOne = originals.userFindOne;
    Profissional.findOne = originals.profFindOne;
  });
  const { server, base } = await subirApp(app => app.use('/api/auth', authRouter));
  t.after(() => new Promise(resolve => server.close(resolve)));

  const login = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'admin@teste.local', senha: SENHA_LEGADA })
  });
  assert.equal(login.status, 200);
  assert.equal((await login.json()).precisaAlterarSenha, true);
});

test('alterar-senha exige login + senha atual, mínimo 8 e grava só hash', async t => {
  const adminId = new mongoose.Types.ObjectId();
  const admin = {
    _id: adminId,
    email: 'admin@teste.local',
    senha: await bcrypt.hash('senha-atual-1', 4),
    precisaAlterarSenha: true,
    async save() { return this; }
  };
  const originalFindById = User.findById;
  User.findById = async () => admin;
  t.after(() => { User.findById = originalFindById; });

  const { server, base } = await subirApp(app => app.use('/api/auth', authRouter));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = `${base}/api/auth/alterar-senha`;
  const corpo = { senhaAtual: 'senha-atual-1', novaSenha: 'nova-senha-forte' };

  const semLogin = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ usuarioId: String(adminId), ...corpo })
  });
  assert.equal(semLogin.status, 401);

  const token = jwt.sign(
    { role: 'admin', userId: String(adminId), precisaAlterarSenha: true },
    JWT_SECRET
  );
  const headers = { 'content-type': 'application/json', authorization: `Bearer ${token}` };

  const atualErrada = await fetch(url, {
    method: 'POST', headers,
    body: JSON.stringify({ senhaAtual: 'errada-errada', novaSenha: 'nova-senha-forte' })
  });
  assert.equal(atualErrada.status, 401);

  const curta = await fetch(url, {
    method: 'POST', headers,
    body: JSON.stringify({ senhaAtual: 'senha-atual-1', novaSenha: 'curta12' })
  });
  assert.equal(curta.status, 400);

  const ok = await fetch(url, { method: 'POST', headers, body: JSON.stringify(corpo) });
  assert.equal(ok.status, 200);
  assert.notEqual(admin.senha, 'nova-senha-forte');
  assert.equal(await bcrypt.compare('nova-senha-forte', admin.senha), true);
  assert.equal(admin.precisaAlterarSenha, false);
});

test('recuperação de senha insegura retorna 410', async t => {
  const { server, base } = await subirApp(app => app.use('/api/auth', authRouter));
  t.after(() => new Promise(resolve => server.close(resolve)));
  for (const rota of ['/api/auth/recuperar-senha', '/api/auth/recuperar-senha/confirmar']) {
    const res = await fetch(`${base}${rota}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'a@b.local', token: 'x', novaSenha: 'nova-senha-forte' })
    });
    assert.equal(res.status, 410, rota);
  }
});

test('GET confirmar por token está desativado e confirmação é POST autenticado do dono', async t => {
  const profissionalId = new mongoose.Types.ObjectId();
  const outroId = new mongoose.Types.ObjectId();
  const agendamentoId = new mongoose.Types.ObjectId();
  const agendamento = {
    _id: agendamentoId,
    profissionalId,
    servicoId: new mongoose.Types.ObjectId(),
    data: new Date('2027-01-14T15:00:00.000Z'),
    horarioInicio: '14:30',
    horarioFim: '15:00',
    nomeCliente: 'Ana Cliente',
    telefoneCliente: '11999998888',
    status: 'agendado',
    async save() { return this; },
    async populate() { return this; }
  };
  const originalFindOne = Appointment.findOne;
  Appointment.findOne = async query => {
    if (String(query._id) !== String(agendamentoId)) return null;
    if (query.profissionalId && String(query.profissionalId) !== String(profissionalId)) return null;
    return agendamento;
  };
  t.after(() => { Appointment.findOne = originalFindOne; });

  const { server, base } = await subirApp(app => app.use('/api/agendamentos', agendamentosRouter));
  t.after(() => new Promise(resolve => server.close(resolve)));

  const get = await fetch(`${base}/api/agendamentos/confirmar/token-qualquer-123456`);
  assert.equal(get.status, 410);

  const anon = await fetch(`${base}/api/agendamentos/${agendamentoId}/confirmar`, { method: 'POST' });
  assert.equal(anon.status, 401);

  const tokenOutro = jwt.sign({ role: 'profissional', profissionalId: String(outroId) }, JWT_SECRET);
  const outro = await fetch(`${base}/api/agendamentos/${agendamentoId}/confirmar`, {
    method: 'POST', headers: { authorization: `Bearer ${tokenOutro}` }
  });
  assert.equal(outro.status, 404);
  assert.equal(agendamento.status, 'agendado');

  const tokenDono = jwt.sign({ role: 'profissional', profissionalId: String(profissionalId) }, JWT_SECRET);
  const dono = await fetch(`${base}/api/agendamentos/${agendamentoId}/confirmar`, {
    method: 'POST', headers: { authorization: `Bearer ${tokenDono}` }
  });
  assert.equal(dono.status, 200);
  assert.equal(agendamento.status, 'confirmado');
});

test('produtos: escrita só admin', async t => {
  const originalSave = Produto.prototype.save;
  Produto.prototype.save = async function save() { return this; };
  t.after(() => { Produto.prototype.save = originalSave; });
  const { server, base } = await subirApp(app => app.use('/api/produtos', produtosRouter));
  t.after(() => new Promise(resolve => server.close(resolve)));

  const tokenProf = jwt.sign(
    { role: 'profissional', profissionalId: String(new mongoose.Types.ObjectId()) },
    JWT_SECRET
  );
  const negado = await fetch(`${base}/api/produtos`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${tokenProf}` },
    body: JSON.stringify({ nome: 'Pomada', preco: 30 })
  });
  assert.equal(negado.status, 403);

  const tokenAdmin = jwt.sign({ role: 'admin', userId: String(new mongoose.Types.ObjectId()) }, JWT_SECRET);
  const ok = await fetch(`${base}/api/produtos`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${tokenAdmin}` },
    body: JSON.stringify({ nome: 'Pomada', preco: 30 })
  });
  assert.equal(ok.status, 201);
});

test('acesso de profissional definido pelo admin exige senha com pelo menos 8', async t => {
  const profissionalId = new mongoose.Types.ObjectId();
  const profissional = {
    _id: profissionalId, nome: 'Profissional', ativo: true, usuario: {},
    horarioTrabalho: new Map(), servicos: [], folgas: [],
    async save() { return this; }
  };
  const originals = { findOne: Profissional.findOne, findById: Profissional.findById };
  Profissional.findOne = async () => null;
  Profissional.findById = async () => profissional;
  t.after(() => {
    Profissional.findOne = originals.findOne;
    Profissional.findById = originals.findById;
  });
  const { server, base } = await subirApp(app => app.use('/api/profissionais', profissionaisRouter));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const tokenAdmin = jwt.sign({ role: 'admin', userId: String(new mongoose.Types.ObjectId()) }, JWT_SECRET);
  const headers = { 'content-type': 'application/json', authorization: `Bearer ${tokenAdmin}` };

  const curta = await fetch(`${base}/api/profissionais/${profissionalId}/acesso`, {
    method: 'PUT', headers,
    body: JSON.stringify({ email: 'prof@teste.local', senha: 'curta12' })
  });
  assert.equal(curta.status, 400);

  const ok = await fetch(`${base}/api/profissionais/${profissionalId}/acesso`, {
    method: 'PUT', headers,
    body: JSON.stringify({ email: 'prof@teste.local', senha: 'senha-forte-1' })
  });
  assert.equal(ok.status, 200);
  assert.equal(await bcrypt.compare('senha-forte-1', profissional.usuario.senhaHash), true);
  assert.equal(profissional.usuario.precisaAlterarSenha, true);
});

test('validarAgendamento rejeita horário no passado (agora injetável)', async t => {
  const profissionalId = new mongoose.Types.ObjectId();
  const originals = {
    profFindOne: Profissional.findOne,
    configFindOne: ConfiguracaoGeral.findOne,
    bloqueioFind: Bloqueio.find,
    appointmentFind: Appointment.find
  };
  Profissional.findOne = async () => ({
    _id: profissionalId,
    horarioTrabalho: new Map([['quinta', { inicio: '08:00', fim: '18:00' }]]),
    folgas: []
  });
  ConfiguracaoGeral.findOne = async () => ({
    horarioFuncionamento: new Map(),
    duracaoIntervaloEntre: 15
  });
  Bloqueio.find = async () => [];
  Appointment.find = async () => [];
  t.after(() => {
    Profissional.findOne = originals.profFindOne;
    ConfiguracaoGeral.findOne = originals.configFindOne;
    Bloqueio.find = originals.bloqueioFind;
    Appointment.find = originals.appointmentFind;
  });

  const agora = new Date('2027-01-14T17:00:00-03:00'); // quinta
  const passado = await validarAgendamento({
    profissionalId, servicoId: new mongoose.Types.ObjectId(),
    data: '2027-01-14', horarioInicio: '14:30', duracaoMinutos: 30, agora
  });
  assert.match(passado.erro || '', /passado/i);

  const futuro = await validarAgendamento({
    profissionalId, servicoId: new mongoose.Types.ObjectId(),
    data: '2027-01-14', horarioInicio: '17:30', duracaoMinutos: 30, agora
  });
  assert.equal(futuro.erro, undefined);
});

test('fidelidade: criadoPor não é obrigatório (ajuste automático do sistema)', () => {
  const ajusteSchema = ClienteFidelidade.schema.path('ajustes').schema;
  assert.notEqual(ajusteSchema.path('criadoPor').isRequired, true);
});

test('rate limit próprio bloqueia após o máximo na janela', async t => {
  const { criarRateLimit } = require('../middlewares/rateLimit');
  const { server, base } = await subirApp(app => {
    app.get('/limitada', criarRateLimit({ janelaMs: 60000, max: 2 }), (req, res) => res.json({ ok: true }));
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
  assert.equal((await fetch(`${base}/limitada`)).status, 200);
  assert.equal((await fetch(`${base}/limitada`)).status, 200);
  const terceira = await fetch(`${base}/limitada`);
  assert.equal(terceira.status, 429);
  assert.ok(terceira.headers.get('retry-after'));
});

test('health público leve e CORS vindo de CORS_ORIGINS', async t => {
  delete require.cache[require.resolve('../app')];
  const { app } = require('../app');
  const server = await new Promise(resolve => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;

  for (const rota of ['/health', '/api/health']) {
    const res = await fetch(`${base}${rota}`);
    assert.equal(res.status, 200, rota);
    const corpo = await res.json();
    assert.equal(corpo.status, 'ok');
    assert.deepEqual(Object.keys(corpo).sort(), ['status']);
  }

  const permitida = await fetch(`${base}/health`, { headers: { origin: 'https://navalhado.onrender.com' } });
  assert.equal(permitida.headers.get('access-control-allow-origin'), 'https://navalhado.onrender.com');

  const bloqueada = await fetch(`${base}/health`, { headers: { origin: 'https://exemplo-malicioso.invalid' } });
  assert.equal(bloqueada.headers.get('access-control-allow-origin'), null);

  const localhost = await fetch(`${base}/health`, { headers: { origin: 'http://localhost:5173' } });
  assert.equal(localhost.headers.get('access-control-allow-origin'), null);
});
