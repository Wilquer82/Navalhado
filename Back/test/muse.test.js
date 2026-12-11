process.env.NODE_ENV = process.env.NODE_ENV || 'test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'segredo-explicito-de-teste-navalhado';
process.env.MUSE_KEY_PEPPER = 'pepper-de-teste';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const express = require('express');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');

const Appointment = require('../models/Appointment');
const Bloqueio = require('../models/Bloqueio');
const ConfiguracaoGeral = require('../models/ConfiguracaoGeral');
const Profissional = require('../models/Profissional');
const Servico = require('../models/Servico');
const ChaveAcessoMuse = require('../models/ChaveAcessoMuse');
const EventoAgenda = require('../models/EventoAgenda');
const IdempotenciaMuse = require('../models/IdempotenciaMuse');
const AuditoriaAcesso = require('../models/AuditoriaAcesso');
const AssinaturaPushProfissional = require('../models/AssinaturaPushProfissional');
const ListaEspera = require('../models/ListaEspera');
const { JWT_SECRET } = require('../middlewares/auth');
const museRouter = require('../routes/muse');
const adminChavesRouter = require('../routes/admin-muse-chaves');
const profissionalRouter = require('../routes/profissional');
const { registrarEventosNovoAgendamento } = require('../services/eventosAgenda');

const hashChaveEsperado = chave =>
  crypto.createHash('sha256').update(`pepper-de-teste:${chave}`).digest('hex');

function valorComparavel(valor) {
  if (valor instanceof Date) return valor.getTime();
  if (valor && typeof valor === 'object' && valor._bsontype === 'ObjectId') return String(valor);
  return valor;
}

function corresponde(doc, query = {}) {
  return Object.entries(query).every(([campo, esperado]) => {
    if (campo === '$or') return esperado.some(sub => corresponde(doc, sub));
    const atual = campo.split('.').reduce((obj, parte) => obj?.[parte], doc);
    if (esperado && typeof esperado === 'object' && !(esperado instanceof Date)
      && esperado._bsontype !== 'ObjectId' && !Array.isArray(esperado)) {
      return Object.entries(esperado).every(([operador, valor]) => {
        const a = valorComparavel(atual);
        const v = valorComparavel(valor);
        if (operador === '$ne') return String(a) !== String(v);
        if (operador === '$in') return valor.some(item => String(valorComparavel(item)) === String(a));
        if (operador === '$nin') return !valor.some(item => String(valorComparavel(item)) === String(a));
        if (operador === '$gte') return a >= v;
        if (operador === '$gt') return a > v;
        if (operador === '$lte') return a <= v;
        if (operador === '$lt') return a < v;
        if (operador === '$exists') return valor ? atual !== undefined : atual === undefined;
        return false;
      });
    }
    return String(valorComparavel(atual)) === String(valorComparavel(esperado));
  });
}

class FakeQuery {
  constructor(docs, cenario) {
    this.docs = docs;
    this.cenario = cenario;
  }
  populate(campo) {
    const colecao = campo === 'servicoId' ? this.cenario.servicos
      : campo === 'profissionalId' ? this.cenario.profissionais : [];
    this.docs = this.docs.map(doc => {
      const alvo = colecao.find(item => String(item._id) === String(doc[campo]?._id || doc[campo]));
      return alvo ? { ...doc, [campo]: alvo, save: doc.save } : doc;
    });
    return this;
  }
  sort(spec) {
    const entradas = Object.entries(spec || {});
    this.docs = [...this.docs].sort((a, b) => {
      for (const [campo, direcao] of entradas) {
        const va = valorComparavel(a[campo]);
        const vb = valorComparavel(b[campo]);
        if (va < vb) return -direcao;
        if (va > vb) return direcao;
      }
      return 0;
    });
    return this;
  }
  limit(n) { this.docs = this.docs.slice(0, n); return this; }
  select() { return this; }
  then(resolve, reject) { return Promise.resolve(this.docs).then(resolve, reject); }
}

function montarCenario() {
  const servicoId = new mongoose.Types.ObjectId();
  const profAId = new mongoose.Types.ObjectId();
  const profBId = new mongoose.Types.ObjectId();
  const horario = new Map([
    ['quinta', { inicio: '08:00', fim: '18:00' }],
    ['sexta', { inicio: '08:00', fim: '18:00' }]
  ]);
  const cenario = {
    servicoId, profAId, profBId,
    servicos: [{ _id: servicoId, nome: 'Corte', preco: 50, duracaoMinutos: 30, ativo: true }],
    profissionais: [
      {
        _id: profAId, nome: 'Profissional A', telefone: '11988880001', ativo: true,
        servicos: [{ servicoId, preco: 55, duracaoMinutos: 30 }],
        horarioTrabalho: horario, folgas: [], usuario: { email: 'a@teste.local' },
        chavePix: 'pix-secreto-a', comissaoPercentual: 50,
        async save() { return this; }
      },
      {
        _id: profBId, nome: 'Profissional B', telefone: '11988880002', ativo: true,
        servicos: [{ servicoId, preco: 60, duracaoMinutos: 30 }],
        horarioTrabalho: horario, folgas: [], usuario: { email: 'b@teste.local' },
        chavePix: 'pix-secreto-b', comissaoPercentual: 50,
        async save() { return this; }
      }
    ],
    agendamentos: [],
    bloqueios: [],
    eventos: [],
    chaves: [],
    idempotencias: [],
    auditorias: [],
    assinaturas: []
  };

  const novoAgendamento = (profissionalId, horarioInicio, nomeCliente, telefoneCliente) => ({
    _id: new mongoose.Types.ObjectId(),
    profissionalId,
    servicoId,
    data: new Date('2027-01-14T15:00:00.000Z'),
    horarioInicio,
    horarioFim: horarioInicio === '09:00' ? '09:30' : '10:30',
    inicioEm: new Date(`2027-01-14T${horarioInicio}:00-03:00`),
    lembreteEm: new Date(new Date(`2027-01-14T${horarioInicio}:00-03:00`).getTime() - 15 * 60000),
    nomeCliente,
    telefoneCliente,
    telefoneNormalizado: `55${telefoneCliente}`,
    observacoes: '',
    pagamento: { tipo: 'integral', valorFinal: 55 },
    status: 'agendado',
    async save() { return this; }
  });
  cenario.agA1 = novoAgendamento(profAId, '09:00', 'Cliente A Um', '11999990001');
  cenario.agA2 = novoAgendamento(profAId, '10:00', 'Cliente A Dois', '11999990002');
  cenario.agB1 = novoAgendamento(profBId, '09:00', 'Cliente B Um', '11999990003');
  cenario.agendamentos.push(cenario.agA1, cenario.agA2, cenario.agB1);

  const criarChave = (profissionalId, chaveCompleta, escopos, extra = {}) => {
    const chave = {
      _id: new mongoose.Types.ObjectId(),
      profissionalId,
      nome: 'Muse de teste',
      prefixo: chaveCompleta.slice(0, 16),
      hash: hashChaveEsperado(chaveCompleta),
      escopos,
      expiraEm: null,
      revogadaEm: null,
      ultimoUsoEm: null,
      ultimoUsoIp: '',
      createdAt: new Date(),
      async save() { return this; },
      ...extra
    };
    cenario.chaves.push(chave);
    return chave;
  };
  const todosEscopos = ['agenda:ler', 'agenda:escrever', 'bloqueios:escrever', 'eventos:ler', 'clientes:ler'];
  cenario.chaveA = 'nav_muse_chave-de-teste-a-0123456789';
  cenario.chaveB = 'nav_muse_chave-de-teste-b-0123456789';
  cenario.chaveSomenteLeitura = 'nav_muse_chave-leitura-a-0123456789';
  cenario.chaveRevogada = 'nav_muse_chave-revogada-a-0123456789';
  cenario.chaveExpirada = 'nav_muse_chave-expirada-a-0123456789';
  criarChave(profAId, cenario.chaveA, todosEscopos);
  criarChave(profBId, cenario.chaveB, todosEscopos);
  criarChave(profAId, cenario.chaveSomenteLeitura, ['agenda:ler', 'eventos:ler']);
  criarChave(profAId, cenario.chaveRevogada, todosEscopos, { revogadaEm: new Date() });
  criarChave(profAId, cenario.chaveExpirada, todosEscopos, { expiraEm: new Date(Date.now() - 60000) });

  // Mocks dos modelos (sem Mongo real)
  Profissional.findOne = async query => cenario.profissionais.find(p => corresponde(p, query)) || null;
  Profissional.findById = async id => cenario.profissionais.find(p => String(p._id) === String(id)) || null;
  Profissional.exists = async query => {
    const alvo = query['servicos.servicoId'];
    return cenario.profissionais.some(p => p.servicos.some(s => String(s.servicoId) === String(alvo)))
      ? { _id: profAId } : null;
  };
  Profissional.distinct = async () => [servicoId];
  Servico.findOne = async query => cenario.servicos.find(s => corresponde(s, query)) || null;
  Servico.find = query => new FakeQuery(cenario.servicos.filter(s => corresponde(s, query)), cenario);
  ConfiguracaoGeral.findOne = async () => ({ horarioFuncionamento: horario, duracaoIntervaloEntre: 15 });

  Appointment.find = query => new FakeQuery(
    cenario.agendamentos.filter(a => corresponde(a, query)), cenario
  );
  Appointment.findOne = async query => cenario.agendamentos.find(a => corresponde(a, query)) || null;
  Appointment.prototype.save = async function save() {
    if (!this._id) this._id = new mongoose.Types.ObjectId();
    if (!cenario.agendamentos.includes(this)) cenario.agendamentos.push(this);
    return this;
  };

  ListaEspera.find = async () => [];
  Bloqueio.find = query => new FakeQuery(cenario.bloqueios.filter(b => corresponde(b, query)), cenario);
  Bloqueio.findOne = async query => cenario.bloqueios.find(b => corresponde(b, query)) || null;
  Bloqueio.prototype.save = async function save() {
    if (!this._id) this._id = new mongoose.Types.ObjectId();
    if (!cenario.bloqueios.includes(this)) cenario.bloqueios.push(this);
    return this;
  };

  ChaveAcessoMuse.findOne = async query => cenario.chaves.find(c => corresponde(c, query)) || null;
  ChaveAcessoMuse.find = query => new FakeQuery(cenario.chaves.filter(c => corresponde(c, query)), cenario);
  ChaveAcessoMuse.updateOne = async (query, update) => {
    const chave = cenario.chaves.find(c => corresponde(c, query));
    if (chave && update.$set) Object.assign(chave, update.$set);
    return { modifiedCount: chave ? 1 : 0 };
  };
  ChaveAcessoMuse.prototype.save = async function save() {
    if (!this._id) this._id = new mongoose.Types.ObjectId();
    if (!cenario.chaves.includes(this)) cenario.chaves.push(this);
    return this;
  };

  EventoAgenda.findOne = async query => cenario.eventos.find(e => corresponde(e, query)) || null;
  EventoAgenda.find = query => new FakeQuery(cenario.eventos.filter(e => corresponde(e, query)), cenario);
  EventoAgenda.updateMany = async (query, update) => {
    let modifiedCount = 0;
    for (const evento of cenario.eventos) {
      if (corresponde(evento, query)) { Object.assign(evento, update.$set || {}); modifiedCount += 1; }
    }
    return { modifiedCount };
  };
  EventoAgenda.prototype.save = async function save() {
    if (!this._id) this._id = new mongoose.Types.ObjectId();
    if (!this.createdAt) this.createdAt = new Date();
    if (!cenario.eventos.includes(this)) cenario.eventos.push(this);
    return this;
  };

  IdempotenciaMuse.findOne = async query =>
    cenario.idempotencias.find(i => corresponde(i, query)) || null;
  IdempotenciaMuse.prototype.save = async function save() {
    if (!this._id) this._id = new mongoose.Types.ObjectId();
    if (!cenario.idempotencias.includes(this)) cenario.idempotencias.push(this);
    return this;
  };

  AuditoriaAcesso.prototype.save = async function save() {
    cenario.auditorias.push(this);
    return this;
  };

  AssinaturaPushProfissional.findOne = async query =>
    cenario.assinaturas.find(a => corresponde(a, query)) || null;
  AssinaturaPushProfissional.find = async query =>
    cenario.assinaturas.filter(a => corresponde(a, query));
  AssinaturaPushProfissional.updateOne = async (query, update) => {
    const assinatura = cenario.assinaturas.find(a => corresponde(a, query));
    if (assinatura && update.$set) Object.assign(assinatura, update.$set);
    return { modifiedCount: assinatura ? 1 : 0 };
  };
  AssinaturaPushProfissional.prototype.save = async function save() {
    if (!this._id) this._id = new mongoose.Types.ObjectId();
    if (!cenario.assinaturas.includes(this)) cenario.assinaturas.push(this);
    return this;
  };

  return cenario;
}

async function subir(t) {
  const cenario = montarCenario();
  const app = express();
  app.use(express.json());
  app.use('/api/muse/v1', museRouter);
  app.use('/api/admin/muse-chaves', adminChavesRouter);
  app.use('/api/profissional', profissionalRouter);
  const server = await new Promise(resolve => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
  return { cenario, base: `http://127.0.0.1:${server.address().port}` };
}

const auth = chave => ({ authorization: `Bearer ${chave}` });
const escrita = (chave, idempotencyKey) => ({
  'content-type': 'application/json',
  authorization: `Bearer ${chave}`,
  ...(idempotencyKey ? { 'idempotency-key': idempotencyKey } : {})
});

test('Muse: chave A só lê a própria agenda, eu/serviços/horários/clientes escopados', async t => {
  const { cenario, base } = await subir(t);

  const eu = await fetch(`${base}/api/muse/v1/eu`, { headers: auth(cenario.chaveA) });
  assert.equal(eu.status, 200);
  const dadosEu = await eu.json();
  assert.equal(String(dadosEu.profissional.id), String(cenario.profAId));
  assert.ok(dadosEu.escopos.includes('agenda:ler'));
  assert.equal(JSON.stringify(dadosEu).includes('pix-secreto'), false);

  const agenda = await fetch(`${base}/api/muse/v1/agenda?data=2027-01-14`, {
    headers: auth(cenario.chaveA)
  });
  assert.equal(agenda.status, 200);
  const lista = await agenda.json();
  assert.equal(lista.length, 2);
  assert.ok(lista.every(item => String(item.profissionalId) === String(cenario.profAId)));
  assert.equal(JSON.stringify(lista).includes('Cliente B'), false);
  assert.equal(JSON.stringify(lista).includes('tokenConfirmacao'), false);
  assert.equal(JSON.stringify(lista).includes('comissao'), false);

  const semana = await fetch(`${base}/api/muse/v1/agenda?de=2027-01-14&ate=2027-01-15`, {
    headers: auth(cenario.chaveA)
  });
  assert.equal((await semana.json()).length, 2);

  const servicos = await fetch(`${base}/api/muse/v1/servicos`, { headers: auth(cenario.chaveA) });
  const listaServicos = await servicos.json();
  assert.equal(listaServicos[0].preco, 55);

  const horarios = await fetch(
    `${base}/api/muse/v1/horarios-disponiveis?data=2027-01-14&servicoId=${cenario.servicoId}`,
    { headers: auth(cenario.chaveA) }
  );
  assert.equal(horarios.status, 200);
  const livres = await horarios.json();
  assert.ok(livres.length > 0);
  assert.equal(livres.some(h => h.horarioInicio === '09:00'), false);

  const clientes = await fetch(`${base}/api/muse/v1/clientes?busca=Cliente`, {
    headers: auth(cenario.chaveA)
  });
  const listaClientes = await clientes.json();
  assert.equal(listaClientes.length, 2);
  assert.equal(JSON.stringify(listaClientes).includes('Cliente B'), false);
});

test('Muse: sem chave, chave revogada/expirada e JWT do painel são recusados; escopo é exigido', async t => {
  const { cenario, base } = await subir(t);
  assert.equal((await fetch(`${base}/api/muse/v1/eu`)).status, 401);
  assert.equal((await fetch(`${base}/api/muse/v1/eu`, { headers: auth(cenario.chaveRevogada) })).status, 401);
  assert.equal((await fetch(`${base}/api/muse/v1/eu`, { headers: auth(cenario.chaveExpirada) })).status, 401);

  const jwtPainel = jwt.sign({ role: 'profissional', profissionalId: String(cenario.profAId) }, JWT_SECRET);
  assert.equal((await fetch(`${base}/api/muse/v1/eu`, { headers: auth(jwtPainel) })).status, 401);

  const escritaSemEscopo = await fetch(`${base}/api/muse/v1/agendamentos`, {
    method: 'POST',
    headers: escrita(cenario.chaveSomenteLeitura, 'idem-sem-escopo'),
    body: JSON.stringify({
      servicoId: String(cenario.servicoId), data: '2027-01-15', horarioInicio: '11:00',
      nomeCliente: 'Novo Cliente', telefoneCliente: '11999990009'
    })
  });
  assert.equal(escritaSemEscopo.status, 403);

  const clientesSemEscopo = await fetch(`${base}/api/muse/v1/clientes`, {
    headers: auth(cenario.chaveSomenteLeitura)
  });
  assert.equal(clientesSemEscopo.status, 403);
});

test('Muse: criar agendamento exige Idempotency-Key, replay não duplica e corpo diferente dá 409', async t => {
  const { cenario, base } = await subir(t);
  const corpo = {
    servicoId: String(cenario.servicoId), data: '2027-01-15', horarioInicio: '11:00',
    nomeCliente: 'Novo Cliente', telefoneCliente: '11999990009',
    profissionalId: String(cenario.profBId) // deve ser ignorado: vale a chave
  };

  const semChaveIdem = await fetch(`${base}/api/muse/v1/agendamentos`, {
    method: 'POST', headers: escrita(cenario.chaveA), body: JSON.stringify(corpo)
  });
  assert.equal(semChaveIdem.status, 400);

  const antes = cenario.agendamentos.length;
  const criada = await fetch(`${base}/api/muse/v1/agendamentos`, {
    method: 'POST', headers: escrita(cenario.chaveA, 'idem-criar-1'), body: JSON.stringify(corpo)
  });
  assert.equal(criada.status, 201);
  const dados = await criada.json();
  assert.equal(String(dados.profissionalId), String(cenario.profAId));
  assert.equal(cenario.agendamentos.length, antes + 1);

  const replay = await fetch(`${base}/api/muse/v1/agendamentos`, {
    method: 'POST', headers: escrita(cenario.chaveA, 'idem-criar-1'), body: JSON.stringify(corpo)
  });
  assert.equal(replay.status, 201);
  assert.equal(String((await replay.json())._id), String(dados._id));
  assert.equal(cenario.agendamentos.length, antes + 1);

  const conflito = await fetch(`${base}/api/muse/v1/agendamentos`, {
    method: 'POST', headers: escrita(cenario.chaveA, 'idem-criar-1'),
    body: JSON.stringify({ ...corpo, horarioInicio: '12:00' })
  });
  assert.equal(conflito.status, 409);

  const tipos = cenario.eventos.map(e => e.tipo).sort();
  assert.deepEqual(tipos, ['lembrete_15min', 'novo_agendamento']);
  assert.ok(cenario.auditorias.some(a => a.origem === 'muse' && a.acao === 'agendamento_criado'));
});

test('Muse: confirmar/cancelar/remarcar só os próprios; remarcar com conflito falha', async t => {
  const { cenario, base } = await subir(t);

  const confirmarB = await fetch(`${base}/api/muse/v1/agendamentos/${cenario.agB1._id}/confirmar`, {
    method: 'POST', headers: escrita(cenario.chaveA, 'idem-conf-b'), body: '{}'
  });
  assert.equal(confirmarB.status, 404);
  assert.equal(cenario.agB1.status, 'agendado');

  const confirmar = await fetch(`${base}/api/muse/v1/agendamentos/${cenario.agA1._id}/confirmar`, {
    method: 'POST', headers: escrita(cenario.chaveA, 'idem-conf-a1'), body: '{}'
  });
  assert.equal(confirmar.status, 200);
  assert.equal(cenario.agA1.status, 'confirmado');

  // Eventos do agendamento A1 para testar invalidação do lembrete ao remarcar
  await registrarEventosNovoAgendamento(cenario.agA1, { servico: cenario.servicos[0] });
  const lembreteAntigo = cenario.eventos.find(e => e.tipo === 'lembrete_15min');
  assert.ok(lembreteAntigo);

  const remarcarConflito = await fetch(`${base}/api/muse/v1/agendamentos/${cenario.agA1._id}/remarcar`, {
    method: 'POST', headers: escrita(cenario.chaveA, 'idem-remarcar-conflito'),
    body: JSON.stringify({ data: '2027-01-14', horarioInicio: '10:00' })
  });
  assert.equal(remarcarConflito.status, 409);

  const remarcar = await fetch(`${base}/api/muse/v1/agendamentos/${cenario.agA1._id}/remarcar`, {
    method: 'POST', headers: escrita(cenario.chaveA, 'idem-remarcar-ok'),
    body: JSON.stringify({ data: '2027-01-15', horarioInicio: '11:00' })
  });
  assert.equal(remarcar.status, 200);
  assert.equal(cenario.agA1.horarioInicio, '11:00');
  assert.equal(lembreteAntigo.status, 'invalidado');
  assert.ok(cenario.eventos.some(e => e.tipo === 'remarcado'));
  const lembretesPendentes = cenario.eventos.filter(
    e => e.tipo === 'lembrete_15min' && e.status === 'pendente'
  );
  assert.equal(lembretesPendentes.length, 1);
  assert.equal(
    lembretesPendentes[0].disponivelEm.toISOString(),
    new Date('2027-01-15T10:45:00-03:00').toISOString()
  );

  const cancelar = await fetch(`${base}/api/muse/v1/agendamentos/${cenario.agA2._id}/cancelar`, {
    method: 'POST', headers: escrita(cenario.chaveA, 'idem-cancelar-a2'),
    body: JSON.stringify({ motivo: 'cliente pediu' })
  });
  assert.equal(cancelar.status, 200);
  assert.equal(cenario.agA2.status, 'cancelado');
  assert.ok(cenario.eventos.some(e => e.tipo === 'cancelado'));
});

test('eventos: dedupe não duplica novo+lembrete; polling com cursor e ack escopados', async t => {
  const { cenario, base } = await subir(t);
  await registrarEventosNovoAgendamento(cenario.agA1, { servico: cenario.servicos[0] });
  await registrarEventosNovoAgendamento(cenario.agA1, { servico: cenario.servicos[0] });
  assert.equal(cenario.eventos.length, 2);

  const lista = await fetch(`${base}/api/muse/v1/eventos`, { headers: auth(cenario.chaveA) });
  assert.equal(lista.status, 200);
  const dados = await lista.json();
  // Lembrete só fica disponível 15 min antes: não aparece agora.
  assert.equal(dados.eventos.length, 1);
  assert.equal(dados.eventos[0].tipo, 'novo_agendamento');
  assert.ok(dados.proximoCursor);

  const ackOutro = await fetch(`${base}/api/muse/v1/eventos/${dados.eventos[0]._id}/ack`, {
    method: 'POST', headers: escrita(cenario.chaveB, 'idem-ack-b'), body: '{}'
  });
  assert.equal(ackOutro.status, 404);

  const ack = await fetch(`${base}/api/muse/v1/eventos/${dados.eventos[0]._id}/ack`, {
    method: 'POST', headers: escrita(cenario.chaveA, 'idem-ack-a'), body: '{}'
  });
  assert.equal(ack.status, 200);

  const depois = await fetch(
    `${base}/api/muse/v1/eventos?desde=${encodeURIComponent(dados.proximoCursor)}`,
    { headers: auth(cenario.chaveA) }
  );
  assert.equal((await depois.json()).eventos.length, 0);
});

test('Muse: bloqueios e folgas só os próprios', async t => {
  const { cenario, base } = await subir(t);
  const bloqueioB = {
    _id: new mongoose.Types.ObjectId(), profissionalId: cenario.profBId,
    data: '2027-01-15', ativo: true, recorrente: false,
    async save() { return this; }
  };
  cenario.bloqueios.push(bloqueioB);

  const criar = await fetch(`${base}/api/muse/v1/bloqueios`, {
    method: 'POST', headers: escrita(cenario.chaveA, 'idem-bloqueio-1'),
    body: JSON.stringify({ data: '2027-01-15', horarioInicio: '12:00', horarioFim: '13:00', motivo: 'almoço' })
  });
  assert.equal(criar.status, 201);
  const bloqueio = await criar.json();
  assert.equal(String(bloqueio.profissionalId), String(cenario.profAId));

  const apagarB = await fetch(`${base}/api/muse/v1/bloqueios/${bloqueioB._id}`, {
    method: 'DELETE', headers: escrita(cenario.chaveA, 'idem-bloqueio-del-b')
  });
  assert.equal(apagarB.status, 404);
  assert.equal(bloqueioB.ativo, true);

  const apagar = await fetch(`${base}/api/muse/v1/bloqueios/${bloqueio._id}`, {
    method: 'DELETE', headers: escrita(cenario.chaveA, 'idem-bloqueio-del-a')
  });
  assert.equal(apagar.status, 200);

  const folga = await fetch(`${base}/api/muse/v1/folgas`, {
    method: 'POST', headers: escrita(cenario.chaveA, 'idem-folga-1'),
    body: JSON.stringify({ data: '2027-01-16' })
  });
  assert.equal(folga.status, 200);
  assert.equal(cenario.profissionais[0].folgas.length, 1);
  assert.equal(cenario.profissionais[1].folgas.length, 0);
});

test('admin gera/lista/revoga chave Muse; chave completa só na criação', async t => {
  const { cenario, base } = await subir(t);
  const tokenAdmin = jwt.sign(
    { role: 'admin', userId: String(new mongoose.Types.ObjectId()) }, JWT_SECRET
  );
  const tokenProf = jwt.sign(
    { role: 'profissional', profissionalId: String(cenario.profAId) }, JWT_SECRET
  );

  const negado = await fetch(`${base}/api/admin/muse-chaves`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${tokenProf}` },
    body: JSON.stringify({ profissionalId: String(cenario.profAId), nome: 'Muse A' })
  });
  assert.equal(negado.status, 403);

  const criar = await fetch(`${base}/api/admin/muse-chaves`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${tokenAdmin}` },
    body: JSON.stringify({ profissionalId: String(cenario.profAId), nome: 'Muse do A' })
  });
  assert.equal(criar.status, 201);
  const criada = await criar.json();
  assert.ok(criada.chaveCompleta.startsWith('nav_muse_'));
  assert.ok(criada.prefixo);
  const armazenada = cenario.chaves.find(c => String(c._id) === String(criada._id));
  assert.equal(armazenada.hash, hashChaveEsperado(criada.chaveCompleta));
  assert.notEqual(armazenada.hash, criada.chaveCompleta);

  // A chave nova autentica
  const eu = await fetch(`${base}/api/muse/v1/eu`, { headers: auth(criada.chaveCompleta) });
  assert.equal(eu.status, 200);

  const listar = await fetch(
    `${base}/api/admin/muse-chaves?profissionalId=${cenario.profAId}`,
    { headers: auth(tokenAdmin) }
  );
  assert.equal(listar.status, 200);
  const listaTexto = JSON.stringify(await listar.json());
  assert.equal(listaTexto.includes(criada.chaveCompleta), false);
  assert.equal(listaTexto.includes(armazenada.hash), false);

  const revogar = await fetch(`${base}/api/admin/muse-chaves/${criada._id}`, {
    method: 'DELETE', headers: auth(tokenAdmin)
  });
  assert.equal(revogar.status, 200);
  const euDepois = await fetch(`${base}/api/muse/v1/eu`, { headers: auth(criada.chaveCompleta) });
  assert.equal(euDepois.status, 401);
});

test('push do profissional: registrar assinatura via Muse e via painel', async t => {
  const { cenario, base } = await subir(t);
  const assinatura = {
    endpoint: 'https://fcm.googleapis.com/fcm/send/teste-123',
    keys: { p256dh: 'chave-publica-teste', auth: 'auth-teste' }
  };
  const viaMuse = await fetch(`${base}/api/muse/v1/push-assinatura`, {
    method: 'POST', headers: escrita(cenario.chaveA, 'idem-push-1'),
    body: JSON.stringify({ assinatura })
  });
  assert.equal(viaMuse.status, 201);
  assert.equal(cenario.assinaturas.length, 1);
  assert.equal(String(cenario.assinaturas[0].profissionalId), String(cenario.profAId));

  const tokenProf = jwt.sign(
    { role: 'profissional', profissionalId: String(cenario.profBId) }, JWT_SECRET
  );
  const viaPainel = await fetch(`${base}/api/profissional/push-assinatura`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${tokenProf}` },
    body: JSON.stringify({
      assinatura: { ...assinatura, endpoint: 'https://fcm.googleapis.com/fcm/send/teste-456' }
    })
  });
  assert.equal(viaPainel.status, 201);
  assert.equal(String(cenario.assinaturas[1].profissionalId), String(cenario.profBId));

  const invalida = await fetch(`${base}/api/muse/v1/push-assinatura`, {
    method: 'POST', headers: escrita(cenario.chaveA, 'idem-push-invalida'),
    body: JSON.stringify({ assinatura: { endpoint: 'https://exemplo.invalid/x', keys: {} } })
  });
  assert.equal(invalida.status, 400);
});
