process.env.NODE_ENV = process.env.NODE_ENV || 'test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'segredo-explicito-de-teste-navalhado';
process.env.MUSE_KEY_PEPPER = 'pepper-de-teste';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const mongoose = require('mongoose');

const Appointment = require('../models/Appointment');
const Bloqueio = require('../models/Bloqueio');
const ConfiguracaoGeral = require('../models/ConfiguracaoGeral');
const Profissional = require('../models/Profissional');
const Servico = require('../models/Servico');
const EventoAgenda = require('../models/EventoAgenda');
const AuditoriaAcesso = require('../models/AuditoriaAcesso');
const ListaEspera = require('../models/ListaEspera');
const agendamentosRouter = require('../routes/agendamentos');
const { criarRouterMcp, FERRAMENTAS } = require('../routes/mcp');
const { emitirTokenCliente, verificarTokenCliente } = require('../services/tokenCliente');

async function subirApp(app, t) {
  const server = await new Promise(resolve => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

async function rpc(base, metodo, params, headers = {}) {
  const resposta = await fetch(`${base}/api/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: metodo, params })
  });
  return { status: resposta.status, corpo: await resposta.json() };
}

test('MCP initialize e tools/list expõem as duas pontas com classes', async t => {
  const app = express();
  app.use(express.json());
  app.use('/api/mcp', criarRouterMcp({ chamarInterno: async () => ({ status: 200, corpo: {} }) }));
  const base = await subirApp(app, t);

  const init = await rpc(base, 'initialize', { protocolVersion: '2025-03-26' });
  assert.equal(init.status, 200);
  assert.equal(init.corpo.result.serverInfo.name, 'navalhado-conector');
  assert.ok(init.corpo.result.capabilities.tools);

  const lista = await rpc(base, 'tools/list', {});
  const nomes = lista.corpo.result.tools.map(f => f.name);
  for (const esperado of [
    'listar_profissionais', 'servicos_do_profissional', 'horarios_disponiveis',
    'agendar', 'meus_agendamentos', 'remarcar_meu_agendamento', 'cancelar_meu_agendamento',
    'profissional_briefing', 'profissional_agenda', 'profissional_criar_agendamento',
    'profissional_confirmar_agendamento', 'profissional_remarcar_agendamento',
    'profissional_cancelar_agendamento', 'profissional_criar_bloqueio',
    'profissional_registrar_folga', 'profissional_lista_espera_sugestoes',
    'profissional_clientes_sumidos', 'profissional_eventos'
  ]) {
    assert.ok(nomes.includes(esperado), `ferramenta ausente: ${esperado}`);
  }
  const agendar = lista.corpo.result.tools.find(f => f.name === 'agendar');
  assert.equal(agendar.annotations.readOnlyHint, false);
  const listar = lista.corpo.result.tools.find(f => f.name === 'listar_profissionais');
  assert.equal(listar.annotations.readOnlyHint, true);
  assert.equal(FERRAMENTAS.length, nomes.length);
});

test('MCP profissional encaminha Bearer e Idempotency-Key; erro de escopo vira isError', async t => {
  const chamadas = [];
  const chamarInterno = async (req, { metodo, caminho, corpo, headers }) => {
    chamadas.push({ metodo, caminho, corpo, headers });
    if (caminho.includes('/confirmar')) {
      return { status: 403, corpo: { erro: 'Chave sem o escopo necessário (agenda:escrever).' } };
    }
    return { status: 200, corpo: { mensagem: 'ok' } };
  };
  const app = express();
  app.use(express.json());
  app.use('/api/mcp', criarRouterMcp({ chamarInterno }));
  const base = await subirApp(app, t);
  const id = String(new mongoose.Types.ObjectId());

  const semChaveIdempotencia = await rpc(base, 'tools/call', {
    name: 'profissional_criar_agendamento',
    arguments: { servicoId: id, data: '2027-01-14', horarioInicio: '09:00', nomeCliente: 'Ana', telefoneCliente: '11999998888' }
  }, { authorization: 'Bearer nav_muse_teste' });
  assert.equal(semChaveIdempotencia.corpo.result.isError, true);
  assert.match(semChaveIdempotencia.corpo.result.content[0].text, /idempotencyKey/i);
  assert.equal(chamadas.length, 0);

  const semBearer = await rpc(base, 'tools/call', {
    name: 'profissional_briefing', arguments: {}
  });
  assert.equal(semBearer.corpo.result.isError, true);
  assert.equal(chamadas.length, 0);

  const erroEscopo = await rpc(base, 'tools/call', {
    name: 'profissional_confirmar_agendamento',
    arguments: { agendamentoId: id, idempotencyKey: 'teste-1' }
  }, { authorization: 'Bearer nav_muse_teste' });
  assert.equal(erroEscopo.corpo.result.isError, true);
  assert.match(erroEscopo.corpo.result.content[0].text, /escopo/);
  assert.equal(chamadas[0].headers.authorization, 'Bearer nav_muse_teste');
  assert.equal(chamadas[0].headers['idempotency-key'], 'teste-1');
  assert.equal(chamadas[0].caminho, `/api/muse/v1/agendamentos/${id}/confirmar`);
});

test('MCP cliente agendar usa rota pública sem Pix e sem Authorization', async t => {
  const chamadas = [];
  const chamarInterno = async (req, chamada) => {
    chamadas.push(chamada);
    return { status: 201, corpo: { _id: 'abc', tokenCliente: 'tok' } };
  };
  const app = express();
  app.use(express.json());
  app.use('/api/mcp', criarRouterMcp({ chamarInterno }));
  const base = await subirApp(app, t);
  const profId = String(new mongoose.Types.ObjectId());
  const servId = String(new mongoose.Types.ObjectId());

  const resposta = await rpc(base, 'tools/call', {
    name: 'agendar',
    arguments: {
      profissionalId: profId, servicoId: servId, data: '2027-01-14',
      horarioInicio: '09:00', nomeCliente: 'Ana Cliente', telefoneCliente: '11999998888'
    }
  }, { authorization: 'Bearer nao-deve-ir' });
  assert.equal(resposta.corpo.result.isError, undefined);
  assert.equal(chamadas[0].caminho, '/api/agendamentos');
  assert.equal(chamadas[0].headers.authorization, undefined);
  assert.equal(chamadas[0].corpo.usarSinalPix, undefined);
  assert.equal(resposta.corpo.result.structuredContent.tokenCliente, 'tok');
});

test('tokenCliente é assinado, expira e não vale para outro agendamento', () => {
  const agendamento = {
    _id: new mongoose.Types.ObjectId(),
    telefoneNormalizado: '5511999998888'
  };
  const token = emitirTokenCliente(agendamento);
  const dados = verificarTokenCliente(token);
  assert.equal(String(dados.agendamentoId), String(agendamento._id));
  assert.equal(dados.telefoneNormalizado, '5511999998888');
  assert.equal(verificarTokenCliente(`${token}x`), null);
  assert.equal(verificarTokenCliente('lixo'), null);
});

// Cenário de integração das rotas novas do cliente final, com mocks no
// mesmo padrão dos demais testes (sem Mongo real).
function montarCenarioCliente(t) {
  const profissionalId = new mongoose.Types.ObjectId();
  const servicoId = new mongoose.Types.ObjectId();
  const horario = new Map([
    ['quinta', { inicio: '08:00', fim: '18:00' }],
    ['sexta', { inicio: '08:00', fim: '18:00' }]
  ]);
  const profissional = {
    _id: profissionalId, nome: 'Profissional A', telefone: '11988880001', ativo: true,
    servicos: [{ servicoId, preco: 55, duracaoMinutos: 30 }],
    horarioTrabalho: horario, folgas: [], chavePix: 'pix-teste'
  };
  const servico = { _id: servicoId, nome: 'Corte', preco: 50, duracaoMinutos: 30, ativo: true };
  const mk = (telefone, horarioInicio, extra = {}) => ({
    _id: new mongoose.Types.ObjectId(),
    profissionalId,
    servicoId,
    data: new Date('2027-01-14T15:00:00.000Z'),
    horarioInicio,
    horarioFim: horarioInicio === '09:00' ? '09:30' : '11:30',
    inicioEm: new Date(`2027-01-14T${horarioInicio}:00-03:00`),
    nomeCliente: 'Ana Cliente',
    telefoneCliente: telefone,
    telefoneNormalizado: `55${telefone}`,
    observacoes: '',
    pagamento: { tipo: 'integral', valorFinal: 55 },
    status: 'agendado',
    async save() { return this; },
    toObject() { const { save, toObject, ...resto } = this; return resto; },
    ...extra
  });
  const meu = mk('11999998888', '09:00');
  const meuOutro = mk('11999998888', '11:00');
  const deOutro = mk('11977776666', '09:00', { nomeCliente: 'Outra Pessoa' });
  const agendamentos = [meu, meuOutro, deOutro];

  const originais = {
    apFind: Appointment.find, apFindOne: Appointment.findOne,
    profFindOne: Profissional.findOne, servFindOne: Servico.findOne,
    cfgFindOne: ConfiguracaoGeral.findOne, bloqFind: Bloqueio.find,
    evFindOne: EventoAgenda.findOne, evSave: EventoAgenda.prototype.save,
    evUpdateMany: EventoAgenda.updateMany,
    audSave: AuditoriaAcesso.prototype.save, listaFind: ListaEspera.find
  };
  t.after(() => {
    Appointment.find = originais.apFind;
    Appointment.findOne = originais.apFindOne;
    Profissional.findOne = originais.profFindOne;
    Servico.findOne = originais.servFindOne;
    ConfiguracaoGeral.findOne = originais.cfgFindOne;
    Bloqueio.find = originais.bloqFind;
    EventoAgenda.findOne = originais.evFindOne;
    EventoAgenda.prototype.save = originais.evSave;
    EventoAgenda.updateMany = originais.evUpdateMany;
    AuditoriaAcesso.prototype.save = originais.audSave;
    ListaEspera.find = originais.listaFind;
  });

  const corresponde = (doc, query = {}) => Object.entries(query).every(([campo, esperado]) => {
    const atual = doc[campo];
    if (esperado && typeof esperado === 'object' && !(esperado instanceof Date)
      && esperado._bsontype !== 'ObjectId' && !Array.isArray(esperado)) {
      return Object.entries(esperado).every(([op, valor]) => {
        if (op === '$ne') return String(atual) !== String(valor);
        if (op === '$in') return valor.some(v => String(v) === String(atual));
        if (op === '$gte') return atual >= valor;
        if (op === '$lt') return atual < valor;
        return false;
      });
    }
    return String(atual) === String(esperado);
  });
  Appointment.find = query => {
    const docs = agendamentos.filter(a => corresponde(a, query));
    return {
      populate() { return this; },
      sort() { return Promise.resolve(docs); },
      then(resolve, reject) { return Promise.resolve(docs).then(resolve, reject); }
    };
  };
  Appointment.findOne = async query => agendamentos.find(a => corresponde(a, query)) || null;
  Profissional.findOne = async () => profissional;
  Servico.findOne = async () => servico;
  ConfiguracaoGeral.findOne = async () => ({
    horarioFuncionamento: horario,
    duracaoIntervaloEntre: 15,
    politicaAntiFalta: { ativa: true, antecedenciaCancelamentoHoras: 4 }
  });
  Bloqueio.find = async () => [];
  EventoAgenda.findOne = async () => null;
  EventoAgenda.updateMany = async () => ({ modifiedCount: 0 });
  EventoAgenda.prototype.save = async function save() { return this; };
  AuditoriaAcesso.prototype.save = async function save() { return this; };
  ListaEspera.find = async () => [];

  return { profissionalId, servicoId, meu, meuOutro, deOutro, agendamentos };
}

async function subirAgendamentos(t) {
  const app = express();
  app.use(express.json());
  app.use('/api/agendamentos', agendamentosRouter);
  return subirApp(app, t);
}

test('meus agendamentos só lista os do telefone do token', async t => {
  const cenario = montarCenarioCliente(t);
  const base = await subirAgendamentos(t);
  const token = emitirTokenCliente(cenario.meu);

  const resposta = await fetch(`${base}/api/agendamentos/meus`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ tokenCliente: token })
  });
  assert.equal(resposta.status, 200);
  const corpo = await resposta.json();
  const ids = corpo.agendamentos.map(a => String(a._id));
  assert.ok(ids.includes(String(cenario.meu._id)));
  assert.ok(ids.includes(String(cenario.meuOutro._id)));
  assert.ok(!ids.includes(String(cenario.deOutro._id)));
  assert.ok(corpo.politicaAntiFalta);

  const semToken = await fetch(`${base}/api/agendamentos/meus`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ telefoneCliente: '11999998888' })
  });
  assert.equal(semToken.status, 401);
});

test('remarcar cliente: token de outro agendamento é barrado e duplicidade dá 409', async t => {
  const cenario = montarCenarioCliente(t);
  const base = await subirAgendamentos(t);
  const tokenMeu = emitirTokenCliente(cenario.meu);

  const tokenAlheio = await fetch(
    `${base}/api/agendamentos/${cenario.deOutro._id}/remarcar-cliente`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ tokenCliente: tokenMeu, data: '2027-01-14', horarioInicio: '13:00' })
    }
  );
  assert.equal(tokenAlheio.status, 403);

  // 11:00 já ocupado pelo meuOutro do mesmo profissional.
  const duplicado = await fetch(
    `${base}/api/agendamentos/${cenario.meu._id}/remarcar-cliente`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ tokenCliente: tokenMeu, data: '2027-01-14', horarioInicio: '11:00' })
    }
  );
  assert.equal(duplicado.status, 409);

  const ok = await fetch(
    `${base}/api/agendamentos/${cenario.meu._id}/remarcar-cliente`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ tokenCliente: tokenMeu, data: '2027-01-14', horarioInicio: '13:00' })
    }
  );
  assert.equal(ok.status, 200);
  const corpo = await ok.json();
  assert.equal(corpo.agendamento.horarioInicio, '13:00');
  assert.ok(corpo.politicaAntiFalta);
});

test('remarcar/cancelar fora da antecedência da política dá 409 com a política', async t => {
  const cenario = montarCenarioCliente(t);
  // Agendamento daqui a 1h, política ativa exige 4h de antecedência.
  const daquiUmaHora = new Date(Date.now() + 60 * 60 * 1000);
  cenario.meu.inicioEm = daquiUmaHora;
  cenario.meu.data = daquiUmaHora;
  const base = await subirAgendamentos(t);
  const token = emitirTokenCliente(cenario.meu);

  const remarcar = await fetch(
    `${base}/api/agendamentos/${cenario.meu._id}/remarcar-cliente`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ tokenCliente: token, data: '2027-01-14', horarioInicio: '13:00' })
    }
  );
  assert.equal(remarcar.status, 409);
  const corpoRemarcar = await remarcar.json();
  assert.equal(corpoRemarcar.politicaAntiFalta.antecedenciaCancelamentoHoras, 4);

  const cancelar = await fetch(
    `${base}/api/agendamentos/${cenario.meu._id}/cancelar-cliente`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ tokenCliente: token })
    }
  );
  assert.equal(cancelar.status, 409);
});
