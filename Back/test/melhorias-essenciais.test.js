process.env.NODE_ENV = process.env.NODE_ENV || 'test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'segredo-de-teste-melhorias';
process.env.MUSE_KEY_PEPPER = 'pepper-de-teste';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const express = require('express');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');

const Appointment = require('../models/Appointment');
const Bloqueio = require('../models/Bloqueio');
const ClienteFidelidade = require('../models/ClienteFidelidade');
const ConfiguracaoGeral = require('../models/ConfiguracaoGeral');
const ListaEspera = require('../models/ListaEspera');
const Produto = require('../models/Produto');
const Profissional = require('../models/Profissional');
const Servico = require('../models/Servico');
const Venda = require('../models/Venda');
const ChaveAcessoMuse = require('../models/ChaveAcessoMuse');
const EventoAgenda = require('../models/EventoAgenda');
const IdempotenciaMuse = require('../models/IdempotenciaMuse');
const AuditoriaAcesso = require('../models/AuditoriaAcesso');
const SugestaoListaEspera = require('../models/SugestaoListaEspera');
const { JWT_SECRET } = require('../middlewares/auth');
const agendamentosRouter = require('../routes/agendamentos');
const vendasRouter = require('../routes/vendas');
const museRouter = require('../routes/muse');
const adminRouter = require('../routes/admin-relatorios');
const configuracaoRouter = require('../routes/configuracao');
const profissionalRouter = require('../routes/profissional');

const hashChave = chave =>
  crypto.createHash('sha256').update(`pepper-de-teste:${chave}`).digest('hex');

function comparavel(valor) {
  if (valor instanceof Date) return valor.getTime();
  if (valor && typeof valor === 'object' && valor._bsontype === 'ObjectId') return String(valor);
  return valor;
}
function corresponde(doc, query = {}) {
  return Object.entries(query).every(([campo, esperado]) => {
    if (campo === '$or') return esperado.some(sub => corresponde(doc, sub));
    if (campo === '$and') return esperado.every(sub => corresponde(doc, sub));
    const atual = campo.split('.').reduce((obj, parte) => obj?.[parte], doc);
    if (esperado && typeof esperado === 'object' && !(esperado instanceof Date)
      && esperado._bsontype !== 'ObjectId' && !Array.isArray(esperado)) {
      return Object.entries(esperado).every(([operador, valor]) => {
        const a = comparavel(atual);
        const v = comparavel(valor);
        if (operador === '$ne') return String(a) !== String(v);
        if (operador === '$in') return valor.some(item => String(comparavel(item)) === String(a));
        if (operador === '$nin') return !valor.some(item => String(comparavel(item)) === String(a));
        if (operador === '$gte') return a >= v;
        if (operador === '$gt') return a > v;
        if (operador === '$lte') return a <= v;
        if (operador === '$lt') return a < v;
        if (operador === '$exists') return valor ? atual !== undefined : atual === undefined;
        return false;
      });
    }
    return String(comparavel(atual)) === String(comparavel(esperado));
  });
}

class FakeQuery {
  constructor(docs, cenario) { this.docs = docs; this.cenario = cenario; }
  populate(campo) {
    const colecao = campo === 'servicoId' ? this.cenario.servicos
      : campo === 'profissionalId' ? this.cenario.profissionais : [];
    this.docs = this.docs.map(doc => {
      const alvo = colecao.find(item => String(item._id) === String(doc[campo]?._id || doc[campo]));
      if (!alvo) return doc;
      const copia = { ...doc, [campo]: alvo };
      copia.save = doc.save;
      copia.populate = doc.populate;
      return copia;
    });
    return this;
  }
  sort(spec) {
    const entradas = Object.entries(spec || {});
    this.docs = [...this.docs].sort((a, b) => {
      for (const [campo, direcao] of entradas) {
        const va = comparavel(a[campo]); const vb = comparavel(b[campo]);
        if (va < vb) return -direcao;
        if (va > vb) return direcao;
      }
      return 0;
    });
    return this;
  }
  limit(n) { this.docs = this.docs.slice(0, n); return this; }
  select() { return this; }
  lean() { return this; }
  then(resolve, reject) { return Promise.resolve(this.docs).then(resolve, reject); }
}

const DIA = '2027-01-14'; // quinta
function montarCenario() {
  const servicoId = new mongoose.Types.ObjectId();
  const servico2Id = new mongoose.Types.ObjectId();
  const profAId = new mongoose.Types.ObjectId();
  const profBId = new mongoose.Types.ObjectId();
  const produtoId = new mongoose.Types.ObjectId();
  const dias = ['domingo', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado'];
  const horario = new Map(dias.map(d => [d, { inicio: '08:00', fim: '18:00' }]));
  const cenario = {
    servicoId, servico2Id, profAId, profBId, produtoId, horario,
    servicos: [
      { _id: servicoId, nome: 'Corte', preco: 50, duracaoMinutos: 30, ativo: true },
      { _id: servico2Id, nome: 'Barba', preco: 35, duracaoMinutos: 30, ativo: true }
    ],
    profissionais: [
      {
        _id: profAId, nome: 'Profissional A', telefone: '11988880001', ativo: true,
        servicos: [{ servicoId, preco: 55, duracaoMinutos: 30 }, { servicoId: servico2Id, preco: 35, duracaoMinutos: 30 }],
        horarioTrabalho: horario, folgas: [], chavePix: 'pix-a', comissaoPercentual: 50,
        async save() { return this; }
      },
      {
        _id: profBId, nome: 'Profissional B', telefone: '11988880002', ativo: true,
        servicos: [{ servicoId, preco: 60, duracaoMinutos: 30 }],
        horarioTrabalho: horario, folgas: [], chavePix: 'pix-b', comissaoPercentual: 40,
        async save() { return this; }
      }
    ],
    produtos: [{ _id: produtoId, nome: 'Pomada', preco: 20, estoque: 5, controlarEstoque: true, ativo: true, async save() { return this; } }],
    agendamentos: [], vendas: [], listaEspera: [], sugestoes: [], eventos: [],
    chaves: [], idempotencias: [], auditorias: [], bloqueios: [], fidelidade: [],
    config: {
      horarioFuncionamento: horario, duracaoIntervaloEntre: 15,
      async save() { return this; }
    }
  };

  cenario.novoAgendamento = (profissionalId, data, horarioInicio, nomeCliente, telefoneCliente, extra = {}) => {
    const doc = {
      _id: new mongoose.Types.ObjectId(), profissionalId, servicoId,
      data: new Date(`${data}T15:00:00.000Z`), horarioInicio,
      horarioFim: '23:59', inicioEm: new Date(`${data}T${horarioInicio}:00-03:00`),
      nomeCliente, telefoneCliente, telefoneNormalizado: `55${telefoneCliente}`,
      observacoes: '', pagamento: { tipo: 'integral', valorOriginal: 55, valorFinal: 55, valorRestante: 55, desconto: 0 },
      status: 'confirmado', createdAt: new Date(`${data}T12:00:00.000Z`),
      async save() { return this; },
      populate(campo) {
        const colecao = campo === 'servicoId' ? cenario.servicos : cenario.profissionais;
        const alvo = colecao.find(item => String(item._id) === String(this[campo]?._id || this[campo]));
        const copia = { ...this };
        if (alvo) copia[campo] = alvo;
        copia.save = this.save;
        copia.populate = this.populate;
        return copia;
      },
      ...extra
    };
    if (extra.horarioFim === undefined) {
      const [h, m] = horarioInicio.split(':').map(Number);
      doc.horarioFim = `${String(h).padStart(2, '0')}:${String(m + 30).padStart(2, '0')}`;
    }
    cenario.agendamentos.push(doc);
    return doc;
  };

  const criarChave = (profissionalId, chaveCompleta) => {
    cenario.chaves.push({
      _id: new mongoose.Types.ObjectId(), profissionalId, nome: 'Muse teste',
      prefixo: chaveCompleta.slice(0, 16), hash: hashChave(chaveCompleta),
      escopos: ['agenda:ler', 'agenda:escrever', 'bloqueios:escrever', 'eventos:ler', 'clientes:ler'],
      expiraEm: null, revogadaEm: null, async save() { return this; }
    });
  };
  cenario.chaveA = 'nav_muse_melhorias-a-0123456789';
  cenario.chaveB = 'nav_muse_melhorias-b-0123456789';
  criarChave(profAId, cenario.chaveA);
  criarChave(profBId, cenario.chaveB);

  const mockColecao = (Modelo, colecao) => {
    Modelo.find = query => new FakeQuery(colecao.filter(d => corresponde(d, query)), cenario);
    Modelo.findOne = query => {
      const doc = colecao.find(d => corresponde(d, query)) || null;
      const q = new FakeQuery(doc ? [doc] : [], cenario);
      q.then = (resolve, reject) => Promise.resolve(q.docs[0] || null).then(resolve, reject);
      return q;
    };
    Modelo.findById = async id => colecao.find(d => String(d._id) === String(id)) || null;
    Modelo.exists = async query => {
      const doc = colecao.find(d => corresponde(d, query));
      return doc ? { _id: doc._id } : null;
    };
    Modelo.countDocuments = async query => colecao.filter(d => corresponde(d, query)).length;
    Modelo.updateMany = async (query, update) => {
      let n = 0;
      for (const doc of colecao) if (corresponde(doc, query)) { Object.assign(doc, update.$set || {}); n += 1; }
      return { modifiedCount: n };
    };
    Modelo.findOneAndUpdate = async (query, update) => {
      const doc = colecao.find(d => corresponde(d, query));
      if (!doc) return null;
      Object.assign(doc, update.$set || {});
      return doc;
    };
    Modelo.findOneAndDelete = async query => {
      const idx = colecao.findIndex(d => corresponde(d, query));
      return idx >= 0 ? colecao.splice(idx, 1)[0] : null;
    };
    Modelo.prototype.save = async function save() {
      if (!this._id) this._id = new mongoose.Types.ObjectId();
      if (!this.createdAt) this.createdAt = new Date();
      // simula índice único da comanda/sugestão
      if (colecao === cenario.vendas && this.agendamentoId) {
        const dup = colecao.find(d => d !== this && String(d.agendamentoId) === String(this.agendamentoId));
        if (dup) { const e = new Error('dup'); e.code = 11000; throw e; }
      }
      if (colecao === cenario.sugestoes && this.dedupeKey) {
        const dup = colecao.find(d => d !== this && d.dedupeKey === this.dedupeKey);
        if (dup) { const e = new Error('dup'); e.code = 11000; throw e; }
      }
      if (!colecao.includes(this)) colecao.push(this);
      return this;
    };
  };
  mockColecao(Appointment, cenario.agendamentos);
  mockColecao(Venda, cenario.vendas);
  mockColecao(ListaEspera, cenario.listaEspera);
  mockColecao(SugestaoListaEspera, cenario.sugestoes);
  mockColecao(EventoAgenda, cenario.eventos);
  mockColecao(Bloqueio, cenario.bloqueios);
  mockColecao(ClienteFidelidade, cenario.fidelidade);
  mockColecao(Produto, cenario.produtos);
  mockColecao(Servico, cenario.servicos);
  mockColecao(ChaveAcessoMuse, cenario.chaves);
  mockColecao(IdempotenciaMuse, cenario.idempotencias);
  mockColecao(AuditoriaAcesso, cenario.auditorias);
  Profissional.find = query => new FakeQuery(cenario.profissionais.filter(p => corresponde(p, query)), cenario);
  Profissional.findOne = async query => cenario.profissionais.find(p => corresponde(p, query)) || null;
  Profissional.findById = id => {
    const doc = cenario.profissionais.find(p => String(p._id) === String(id)) || null;
    const q = { select: () => Promise.resolve(doc), then: (r, j) => Promise.resolve(doc).then(r, j) };
    return q;
  };
  Profissional.exists = async query => {
    if (query['servicos.servicoId']) {
      return cenario.profissionais.some(p => p.servicos.some(s => String(s.servicoId) === String(query['servicos.servicoId'])))
        ? { _id: profAId } : null;
    }
    const doc = cenario.profissionais.find(p => corresponde(p, query));
    return doc ? { _id: doc._id } : null;
  };
  Profissional.distinct = async () => [servicoId, servico2Id];
  ConfiguracaoGeral.findOne = async () => cenario.config;
  ConfiguracaoGeral.create = async dados => { Object.assign(cenario.config, dados); return cenario.config; };
  ChaveAcessoMuse.updateOne = async () => ({ modifiedCount: 1 });

  return cenario;
}

async function subir(t) {
  const cenario = montarCenario();
  const app = express();
  app.use(express.json());
  app.use('/api/agendamentos', agendamentosRouter);
  app.use('/api/vendas', vendasRouter);
  app.use('/api/muse/v1', museRouter);
  app.use('/api/admin', adminRouter);
  app.use('/api/configuracao', configuracaoRouter);
  app.use('/api/profissional', profissionalRouter);
  const server = await new Promise(resolve => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
  return { cenario, base: `http://127.0.0.1:${server.address().port}` };
}

const tokenAdmin = () => jwt.sign({ role: 'admin', userId: String(new mongoose.Types.ObjectId()) }, JWT_SECRET);
const tokenProf = id => jwt.sign({ role: 'profissional', profissionalId: String(id) }, JWT_SECRET);
const json = (token, extra = {}) => ({
  'content-type': 'application/json',
  ...(token ? { authorization: `Bearer ${token}` } : {}),
  ...extra
});

test('comanda: finalizar gera comanda ligada, idempotente, com produto/desconto/comissão e fechamento do dia', async t => {
  const { cenario, base } = await subir(t);
  const ag = cenario.novoAgendamento(cenario.profAId, DIA, '09:00', 'Cliente Um', '11999990001', { status: 'em_atendimento' });
  const agB = cenario.novoAgendamento(cenario.profBId, DIA, '09:00', 'Cliente B', '11999990009', { status: 'em_atendimento' });

  const finalizar = (id, token, corpo) => fetch(`${base}/api/agendamentos/${id}/finalizar`, {
    method: 'POST', headers: json(token), body: JSON.stringify(corpo)
  });
  const corpo = { formaPagamento: 'pix', desconto: 5, produtos: [{ produtoId: String(cenario.produtoId), quantidade: 1 }] };
  const r1 = await finalizar(ag._id, tokenProf(cenario.profAId), corpo);
  assert.equal(r1.status, 200, await r1.clone().text());
  const d1 = await r1.json();
  assert.equal(d1.agendamento.status, 'finalizado');
  assert.equal(String(d1.comanda.agendamentoId), String(ag._id));
  assert.equal(d1.comanda.total, 70); // 55 serviço + 20 produto - 5 desconto
  assert.equal(d1.comanda.formaPagamento, 'pix');
  assert.equal(d1.comanda.comissaoPercentual, 50);
  assert.ok(Math.abs(d1.comanda.comissaoValor - 25.67) < 0.01);
  assert.equal(cenario.produtos[0].estoque, 4);

  // repetição não duplica comanda nem baixa estoque de novo
  const r2 = await finalizar(ag._id, tokenProf(cenario.profAId), corpo);
  assert.equal(r2.status, 200);
  const d2 = await r2.json();
  assert.equal(String(d2.comanda._id), String(d1.comanda._id));
  assert.equal(cenario.vendas.filter(v => String(v.agendamentoId) === String(ag._id)).length, 1);
  assert.equal(cenario.produtos[0].estoque, 4);

  // outro profissional não finaliza o atendimento alheio
  assert.equal((await finalizar(agB._id, tokenProf(cenario.profAId), { formaPagamento: 'dinheiro' })).status, 404);
  const rB = await finalizar(agB._id, tokenProf(cenario.profBId), { formaPagamento: 'dinheiro' });
  assert.equal(rB.status, 200);

  // fechamento do dia: admin vê todos, profissional só o próprio
  const fechAdmin = await (await fetch(`${base}/api/vendas/fechamento-dia?data=${DIA}`, { headers: json(tokenAdmin()) })).json();
  assert.equal(fechAdmin.total, 125);
  assert.equal(fechAdmin.porFormaPagamento.pix.total, 70);
  assert.equal(fechAdmin.porFormaPagamento.dinheiro.total, 55);
  assert.equal(fechAdmin.porProfissional.length, 2);
  const fechA = await (await fetch(`${base}/api/vendas/fechamento-dia?data=${DIA}`, { headers: json(tokenProf(cenario.profAId)) })).json();
  assert.equal(fechA.total, 70);
  assert.equal(fechA.porProfissional.length, 1);
  assert.equal(JSON.stringify(fechA).includes('Profissional B'), false);

  // balanço do profissional não conta a comanda em dobro:
  // serviço (55) em serviços + só o produto (20) em vendas
  const balanco = await (await fetch(`${base}/api/profissional/balanco?mes=2027-01`, {
    headers: json(tokenProf(cenario.profAId))
  })).json();
  assert.equal(balanco.resumo.totalVendas, 20);
  assert.equal(balanco.resumo.totalGeral, 75);
});

test('comanda: finalizar pelo PUT de status também gera comanda uma única vez', async t => {
  const { cenario, base } = await subir(t);
  const ag = cenario.novoAgendamento(cenario.profAId, DIA, '10:00', 'Cliente Dois', '11999990002', { status: 'confirmado' });
  const put = () => fetch(`${base}/api/agendamentos/${ag._id}/status`, {
    method: 'PUT', headers: json(tokenProf(cenario.profAId)), body: JSON.stringify({ status: 'finalizado' })
  });
  assert.equal((await put()).status, 200);
  assert.equal((await put()).status, 200);
  const comandas = cenario.vendas.filter(v => String(v.agendamentoId) === String(ag._id));
  assert.equal(comandas.length, 1);
  assert.equal(comandas[0].total, 55);
  assert.equal(comandas[0].comissaoValor, 27.5);
});

test('lista de espera: cancelamento gera sugestão escopada com wa.me, sem envio automático; acionar/descartar pelo Muse', async t => {
  const { cenario, base } = await subir(t);
  const ag = cenario.novoAgendamento(cenario.profAId, DIA, '11:00', 'Cliente Saiu', '11999990003');
  const entrada = (nome, telefone, extra = {}) => {
    const doc = {
      _id: new mongoose.Types.ObjectId(), nome, telefoneNormalizado: `55${telefone}`,
      servicoId: cenario.servicoId, profissionalId: null, status: 'pendente',
      criadoEm: new Date(), async save() { return this; }, ...extra
    };
    cenario.listaEspera.push(doc);
    return doc;
  };
  const combina = entrada('Espera Certa', '11977770001', { dataPreferida: DIA, horarioInicioPreferido: '10:00', horarioFimPreferido: '12:00' });
  entrada('Servico Errado', '11977770002', { servicoId: cenario.servico2Id });
  entrada('Prof Errado', '11977770003', { profissionalId: cenario.profBId });
  entrada('Janela Errada', '11977770004', { dataPreferida: '2027-01-15' });

  const cancelar = await fetch(`${base}/api/agendamentos/${ag._id}/status`, {
    method: 'PUT', headers: json(tokenProf(cenario.profAId)), body: JSON.stringify({ status: 'cancelado' })
  });
  assert.equal(cancelar.status, 200);
  assert.equal(combina.status, 'pendente'); // nada foi enviado/notificado automaticamente

  const sugestoesA = await (await fetch(`${base}/api/muse/v1/lista-espera/sugestoes`, {
    headers: { authorization: `Bearer ${cenario.chaveA}` }
  })).json();
  assert.equal(sugestoesA.sugestoes.length, 1);
  const sugestao = sugestoesA.sugestoes[0];
  assert.equal(sugestao.nomeCliente, 'Espera Certa');
  assert.match(sugestao.whatsappLink, /^https:\/\/wa\.me\/5511977770001\?text=/);
  assert.equal(sugestao.status, 'pendente');
  assert.equal(sugestoesA.requerAprovacao, true);

  const sugestoesB = await (await fetch(`${base}/api/muse/v1/lista-espera/sugestoes`, {
    headers: { authorization: `Bearer ${cenario.chaveB}` }
  })).json();
  assert.equal(sugestoesB.sugestoes.length, 0);

  // B não aciona sugestão de A
  const acionarB = await fetch(`${base}/api/muse/v1/lista-espera/sugestoes/${sugestao._id}/acionar`, {
    method: 'POST', headers: json(cenario.chaveB, { 'idempotency-key': 'acionar-b-1' }), body: '{}'
  });
  assert.equal(acionarB.status, 404);

  const acionar = await fetch(`${base}/api/muse/v1/lista-espera/sugestoes/${sugestao._id}/acionar`, {
    method: 'POST', headers: json(cenario.chaveA, { 'idempotency-key': 'acionar-a-1' }), body: '{}'
  });
  assert.equal(acionar.status, 200);
  assert.equal((await acionar.json()).sugestao.status, 'acionada');
  assert.equal(combina.status, 'notificado');
  assert.ok(cenario.auditorias.some(a => a.acao === 'sugestao_lista_espera_acionada'));
});

test('Muse: briefing, fechamento e sumidos só do próprio profissional', async t => {
  const { cenario, base } = await subir(t);
  cenario.novoAgendamento(cenario.profAId, DIA, '09:00', 'Novo Cliente', '11999990010', {
    status: 'agendado', createdAt: new Date(`${DIA}T11:00:00.000Z`)
  });
  cenario.novoAgendamento(cenario.profAId, DIA, '10:00', 'Confirmado', '11999990011', { status: 'confirmado' });
  const finA = cenario.novoAgendamento(cenario.profAId, DIA, '11:00', 'Atendido', '11999990012', {
    status: 'finalizado', comissaoValor: 27.5, comissaoPercentual: 50
  });
  cenario.novoAgendamento(cenario.profAId, DIA, '12:00', 'Faltoso', '11999990013', { status: 'nao_compareceu' });
  cenario.novoAgendamento(cenario.profBId, DIA, '09:00', 'Cliente B', '11999990014', {
    status: 'finalizado', comissaoValor: 999, comissaoPercentual: 40
  });
  cenario.vendas.push({
    _id: new mongoose.Types.ObjectId(), profissionalId: cenario.profAId, agendamentoId: finA._id,
    itens: [], total: 55, formaPagamento: 'pix', comissaoValor: 27.5, comissaoPercentual: 50,
    nomeCliente: 'Atendido', data: new Date(`${DIA}T15:00:00.000Z`), status: 'concluida'
  });
  // sumidos: última visita finalizada há 60 dias; recente; e sumido com retorno marcado
  cenario.novoAgendamento(cenario.profAId, '2026-11-15', '09:00', 'Sumido A', '11999990020', { status: 'finalizado' });
  cenario.novoAgendamento(cenario.profAId, '2027-01-09', '09:00', 'Recente A', '11999990021', { status: 'finalizado' });
  cenario.novoAgendamento(cenario.profAId, '2026-11-15', '10:00', 'Sumido Com Retorno', '11999990022', { status: 'finalizado' });
  cenario.novoAgendamento(cenario.profAId, '2027-01-20', '10:00', 'Sumido Com Retorno', '11999990022', { status: 'confirmado' });
  cenario.novoAgendamento(cenario.profBId, '2026-11-15', '09:00', 'Sumido B', '11999990023', { status: 'finalizado' });

  const authA = { authorization: `Bearer ${cenario.chaveA}` };
  const briefing = await (await fetch(`${base}/api/muse/v1/briefing?data=${DIA}`, { headers: authA })).json();
  assert.equal(briefing.data, DIA);
  assert.equal(briefing.totalAgendamentos, 4);
  assert.equal(briefing.naoConfirmados.length, 1);
  assert.equal(briefing.naoConfirmados[0].nomeCliente, 'Novo Cliente');
  assert.ok(briefing.novos.some(c => c.nomeCliente === 'Novo Cliente'));
  assert.equal(JSON.stringify(briefing).includes('Cliente B'), false);

  const fechamento = await (await fetch(`${base}/api/muse/v1/fechamento?data=${DIA}`, { headers: authA })).json();
  assert.equal(fechamento.atendimentos, 1);
  assert.equal(fechamento.faltas, 1);
  assert.equal(fechamento.comissaoPropria, 27.5);
  assert.equal(JSON.stringify(fechamento).includes('999'), false);

  const sumidos = await (await fetch(`${base}/api/muse/v1/clientes-sumidos?dias=45&data=${DIA}`, { headers: authA })).json();
  assert.equal(sumidos.clientes.length, 1);
  assert.equal(sumidos.clientes[0].nome, 'Sumido A');
  assert.match(sumidos.clientes[0].whatsappLink, /^https:\/\/wa\.me\/5511999990020\?text=/);
  assert.equal(sumidos.requerAprovacao, true);
});

test('relatórios e exportação CSV só admin, com período e escape', async t => {
  const { cenario, base } = await subir(t);
  const fin = cenario.novoAgendamento(cenario.profAId, DIA, '09:00', '=Formula, "Teste"', '11999990030', {
    status: 'finalizado', comissaoValor: 27.5, comissaoPercentual: 50
  });
  cenario.novoAgendamento(cenario.profAId, DIA, '10:00', 'Faltoso', '11999990031', { status: 'nao_compareceu' });
  cenario.novoAgendamento(cenario.profBId, DIA, '09:00', 'Cliente B', '11999990032', { status: 'cancelado' });
  cenario.vendas.push({
    _id: new mongoose.Types.ObjectId(), profissionalId: cenario.profAId, agendamentoId: fin._id,
    itens: [], total: 55, formaPagamento: 'pix', comissaoValor: 27.5,
    servico: { servicoId: cenario.servicoId, nome: 'Corte', valor: 55 },
    nomeCliente: fin.nomeCliente, telefoneCliente: fin.telefoneCliente,
    data: new Date(`${DIA}T15:00:00.000Z`), status: 'concluida'
  });

  const prof = tokenProf(cenario.profAId);
  assert.equal((await fetch(`${base}/api/admin/relatorios?periodo=mes&data=${DIA}`, { headers: json(prof) })).status, 403);
  assert.equal((await fetch(`${base}/api/admin/exportar/clientes?de=2027-01-01&ate=2027-01-31`, { headers: json(prof) })).status, 403);
  assert.equal((await fetch(`${base}/api/admin/relatorios?periodo=mes&data=${DIA}`)).status, 401);

  const rel = await (await fetch(`${base}/api/admin/relatorios?periodo=mes&data=${DIA}`, { headers: json(tokenAdmin()) })).json();
  assert.equal(rel.periodo.tipo, 'mes');
  assert.equal(rel.faturamentoTotal, 55);
  assert.equal(rel.faltas, 1);
  assert.equal(rel.cancelamentos, 1);
  assert.ok(rel.porProfissional.some(p => p.nome === 'Profissional A' && p.faturamento === 55));
  assert.ok(rel.porServico.some(s => s.nome === 'Corte'));
  assert.ok(Array.isArray(rel.clientesSemVoltar));

  for (const tipo of ['clientes', 'agendamentos', 'financeiro']) {
    const res = await fetch(`${base}/api/admin/exportar/${tipo}?de=2027-01-01&ate=2027-01-31`, { headers: json(tokenAdmin()) });
    assert.equal(res.status, 200, tipo);
    assert.match(res.headers.get('content-type'), /text\/csv/);
    const texto = await res.text();
    assert.ok(texto.length > 20, tipo);
    if (tipo === 'clientes') {
      assert.ok(texto.includes('11999990030'));
      assert.ok(texto.includes("'=Formula")); // anti formula-injection
    }
    if (tipo === 'financeiro') assert.ok(texto.includes('pix'));
  }
  assert.ok(cenario.auditorias.some(a => a.acao === 'exportacao_csv'));
});

test('anti-falta: padrão desligado; seletivo por pico/falta; booking exige sinal; cancelamento fora do prazo bloqueia', async t => {
  const { cenario, base } = await subir(t);
  // padrão conservador: desligado
  const publica = await (await fetch(`${base}/api/configuracao/publica`)).json();
  assert.equal(publica.politicaAntiFalta.ativa, false);

  const prof = tokenProf(cenario.profAId);
  const politica = {
    ativa: true, antecedenciaCancelamentoHoras: 4, sinalPercentual: 30, sinalValorFixo: 0,
    descontoSinalPercentual: 0, textoReembolso: 'Sinal devolvido se cancelar com 4h de antecedência.',
    sinalSeletivo: {
      horarioPico: true, clienteComFaltaAnterior: true,
      diasSemanaPico: [4], horaPicoInicio: '08:00', horaPicoFim: '18:00'
    }
  };
  assert.equal((await fetch(`${base}/api/configuracao`, {
    method: 'PUT', headers: json(prof), body: JSON.stringify({ politicaAntiFalta: politica })
  })).status, 403);
  const put = await fetch(`${base}/api/configuracao`, {
    method: 'PUT', headers: json(tokenAdmin()), body: JSON.stringify({ politicaAntiFalta: politica })
  });
  assert.equal(put.status, 200);

  const avaliar = corpo => fetch(`${base}/api/agendamentos/avaliar-sinal`, {
    method: 'POST', headers: json(null), body: JSON.stringify(corpo)
  }).then(r => r.json());
  const baseCorpo = {
    profissionalId: String(cenario.profAId), servicoId: String(cenario.servicoId),
    data: DIA, horarioInicio: '09:00', telefoneCliente: '11999990040'
  };
  const pico = await avaliar(baseCorpo); // quinta = dia de pico configurado
  assert.equal(pico.sinalObrigatorio, true);
  assert.ok(pico.motivos.includes('horario_pico'));
  assert.equal(pico.valorSinal, 16.5); // 30% de 55

  // fora do pico e sem falta: não obriga
  const foraPico = await avaliar({ ...baseCorpo, data: '2027-01-15' }); // sexta
  assert.equal(foraPico.sinalObrigatorio, false);

  // cliente com falta anterior obriga mesmo fora do pico
  cenario.novoAgendamento(cenario.profBId, '2026-12-01', '09:00', 'Faltou Antes', '11999990041', { status: 'nao_compareceu' });
  const comFalta = await avaliar({ ...baseCorpo, data: '2027-01-15', telefoneCliente: '11999990041' });
  assert.equal(comFalta.sinalObrigatorio, true);
  assert.ok(comFalta.motivos.includes('falta_anterior'));

  // booking em pico sem sinal é recusado; com sinal+aceite entra com valor da política
  const agendar = extra => fetch(`${base}/api/agendamentos`, {
    method: 'POST', headers: json(null),
    body: JSON.stringify({
      profissionalId: String(cenario.profAId), servicoId: String(cenario.servicoId),
      data: DIA, horarioInicio: '09:00', nomeCliente: 'Cliente Pico',
      telefoneCliente: '11999990040', ...extra
    })
  });
  assert.equal((await agendar({})).status, 400);
  const comSinal = await agendar({ usarSinalPix: true, aceiteSinal: true });
  assert.equal(comSinal.status, 201);
  const dados = await comSinal.json();
  assert.equal(dados.pagamento.valorSinal, 16.5);
  assert.equal(dados.pagamento.sinalObrigatorio, true);
  assert.ok(dados.politicaAntiFalta.textoReembolso.includes('4h'));

  // cancelamento do cliente: fora do prazo bloqueia, dentro do prazo cancela
  const agora = Date.now();
  const perto = cenario.novoAgendamento(cenario.profAId, DIA, '13:00', 'Perto', '11999990050');
  perto.inicioEm = new Date(agora + 2 * 60 * 60 * 1000);
  const longe = cenario.novoAgendamento(cenario.profAId, DIA, '14:00', 'Longe', '11999990051');
  longe.inicioEm = new Date(agora + 10 * 60 * 60 * 1000);
  const cancelarCliente = (ag, telefone) => fetch(`${base}/api/agendamentos/${ag._id}/cancelar-cliente`, {
    method: 'POST', headers: json(null), body: JSON.stringify({ telefoneCliente: telefone })
  });
  assert.equal((await cancelarCliente(perto, '11999990050')).status, 409);
  assert.equal(perto.status, 'confirmado');
  assert.equal((await cancelarCliente(longe, '11900000000')).status, 404); // telefone não confere
  const ok = await cancelarCliente(longe, '11999990051');
  assert.equal(ok.status, 200);
  assert.equal(longe.status, 'cancelado');
});
