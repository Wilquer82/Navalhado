process.env.NODE_ENV = process.env.NODE_ENV || 'test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'segredo-de-teste-longo-123456';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');

const User = require('../models/User');
const Profissional = require('../models/Profissional');
const { autenticar, JWT_SECRET } = require('../middlewares/auth');
const authRouter = require('../routes/auth');

async function subirApp(t) {
  const app = express();
  app.use(express.json());
  app.use('/api/auth', authRouter);
  app.get('/api/protegida', autenticar, (req, res) => res.json({ ok: true, demo: Boolean(req.auth.demo) }));
  const server = await new Promise(resolve => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

async function mockAdmin(t, { email = 'admin@teste.local' } = {}) {
  const admin = {
    _id: new mongoose.Types.ObjectId(),
    email,
    senha: await bcrypt.hash('senha-generica-teste', 4),
    precisaAlterarSenha: true,
    async save() { return this; }
  };
  const originals = { userFindOne: User.findOne, profFindOne: Profissional.findOne };
  User.findOne = async () => admin;
  Profissional.findOne = async () => null;
  t.after(() => {
    User.findOne = originals.userFindOne;
    Profissional.findOne = originals.profFindOne;
    delete process.env.NAVALHADO_MODO_DEMONSTRACAO;
    delete process.env.NAVALHADO_DEMO_ADMIN_EMAIL;
  });
  return admin;
}

async function login(base, email = 'admin@teste.local') {
  const res = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, senha: 'senha-generica-teste' })
  });
  assert.equal(res.status, 200);
  return res.json();
}

test('sem flag de demonstração, admin continua obrigado a trocar a senha', async t => {
  delete process.env.NAVALHADO_MODO_DEMONSTRACAO;
  await mockAdmin(t);
  const base = await subirApp(t);
  const dados = await login(base);
  assert.equal(dados.precisaAlterarSenha, true);
  assert.equal(dados.modoDemonstracao, undefined);
  const bloqueada = await fetch(`${base}/api/protegida`, {
    headers: { authorization: `Bearer ${dados.token}` }
  });
  assert.equal(bloqueada.status, 403);
});

test('com flag ligada, admin de demonstração entra sem trocar a senha', async t => {
  process.env.NAVALHADO_MODO_DEMONSTRACAO = 'true';
  await mockAdmin(t);
  const base = await subirApp(t);
  const dados = await login(base);
  assert.equal(dados.precisaAlterarSenha, false);
  assert.equal(dados.modoDemonstracao, true);
  assert.match(dados.aviso, /demonstra/i);
  const payload = jwt.verify(dados.token, JWT_SECRET);
  assert.equal(payload.demo, true);
  assert.equal(payload.precisaAlterarSenha, undefined);
  const liberada = await fetch(`${base}/api/protegida`, {
    headers: { authorization: `Bearer ${dados.token}` }
  });
  assert.equal(liberada.status, 200);
  assert.deepEqual(await liberada.json(), { ok: true, demo: true });
});

test('flag escopada por e-mail não libera outro admin', async t => {
  process.env.NAVALHADO_MODO_DEMONSTRACAO = 'true';
  process.env.NAVALHADO_DEMO_ADMIN_EMAIL = 'outro@teste.local';
  await mockAdmin(t);
  const base = await subirApp(t);
  const dados = await login(base);
  assert.equal(dados.precisaAlterarSenha, true);
  assert.equal(dados.modoDemonstracao, undefined);
});

test('desligar a flag invalida token de demonstração já emitido', async t => {
  process.env.NAVALHADO_MODO_DEMONSTRACAO = 'true';
  await mockAdmin(t);
  const base = await subirApp(t);
  const dados = await login(base);
  delete process.env.NAVALHADO_MODO_DEMONSTRACAO;
  const bloqueada = await fetch(`${base}/api/protegida`, {
    headers: { authorization: `Bearer ${dados.token}` }
  });
  assert.equal(bloqueada.status, 403);
  assert.equal((await bloqueada.json()).modoDemonstracao, false);
});
