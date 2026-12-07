const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const Appointment = require('../models/Appointment');
const Venda = require('../models/Venda');
const { JWT_SECRET } = require('../middlewares/auth');
const relatorios = require('../routes/relatorios');
const confirmacoes = require('../routes/confirmacoes');

const profissionalId = new mongoose.Types.ObjectId();
const servicoId = new mongoose.Types.ObjectId();
const itens = [
  {
    _id: new mongoose.Types.ObjectId(),
    profissionalId: { _id: profissionalId, nome: 'Profissional A', comissaoPercentual: 40 },
    servicoId: { _id: servicoId, nome: 'Corte', preco: 45 },
    data: new Date('2026-11-12T15:00:00.000Z'),
    horarioInicio: '12:00',
    nomeCliente: 'Cliente',
    status: 'finalizado',
    pagamento: { valorFinal: 100 },
    comissaoValor: 40
  }
];

function criarApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/relatorios', relatorios);
  app.use('/api/confirmacoes', confirmacoes);
  return app;
}

test('reports aggregate finalized appointments by selected period, professional, and service', async t => {
  const originalFind = Appointment.find;
  const originalVendaFind = Venda.find;
  let queryRecebida;
  let queryVendaRecebida;
  Appointment.find = query => {
    queryRecebida = query;
    return {
      populate() { return this; },
      sort() {
        return Promise.resolve([
          ...itens,
          {
            ...itens[0],
            _id: new mongoose.Types.ObjectId(),
            pagamento: undefined,
            comissaoValor: undefined,
            comissaoPercentual: undefined
          }
        ]);
      }
    };
  };
  Venda.find = query => {
    queryVendaRecebida = query;
    return {
      sort() {
        return Promise.resolve([{
          _id: new mongoose.Types.ObjectId(),
          data: new Date('2026-11-12T15:00:00.000Z'),
          nomeCliente: 'Cliente',
          itens: [{ nome: 'Pomada', quantidade: 2, subtotal: 20 }],
          total: 20
        }]);
      }
    };
  };
  t.after(() => {
    Appointment.find = originalFind;
    Venda.find = originalVendaFind;
  });

  const app = criarApp();
  const server = await new Promise(resolve => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });
  t.after(() => new Promise(resolve => server.close(resolve)));

  const token = jwt.sign({ role: 'admin' }, JWT_SECRET);
  const response = await fetch(
    `http://127.0.0.1:${server.address().port}/api/relatorios?inicio=2026-11-01&fim=2026-11-30&profissionalId=${profissionalId}&servicoId=${servicoId}`,
    { headers: { authorization: `Bearer ${token}` } }
  );
  assert.equal(response.status, 200);
  const report = await response.json();
  assert.deepEqual(queryRecebida.status, { $in: ['finalizado', 'concluido'] });
  assert.equal(String(queryRecebida.profissionalId), String(profissionalId));
  assert.equal(String(queryRecebida.servicoId), String(servicoId));
  assert.deepEqual(queryVendaRecebida.status, { $ne: 'cancelada' });
  assert.equal(String(queryVendaRecebida.profissionalId), String(profissionalId));
  assert.deepEqual(report.periodo, { inicio: '2026-11-01', fim: '2026-11-30' });
  assert.deepEqual(report.resumo, {
    quantidade: 2,
    totalServicos: 145,
    totalComissao: 58,
    totalSalao: 87,
    totalVendas: 20,
    totalGeral: 165
  });
  assert.equal(report.porProfissional[0].nome, 'Profissional A');
  assert.equal(report.porProfissional[0].quantidade, 2);
  assert.equal(report.porServico[0].nome, 'Corte');
  assert.equal(report.agendamentos[1].valor, 45);
  assert.equal(report.agendamentos[1].comissao, 18);
  assert.equal(report.porProduto[0].produto, 'Pomada');
  assert.equal(report.vendas[0].total, 20);
});

test('professional reports are scoped to the authenticated professional', async t => {
  const originalFind = Appointment.find;
  const originalVendaFind = Venda.find;
  let queryRecebida;
  Appointment.find = query => {
    queryRecebida = query;
    return {
      populate() { return this; },
      sort() { return Promise.resolve([]); }
    };
  };
  Venda.find = () => ({ sort() { return Promise.resolve([]); } });
  t.after(() => {
    Appointment.find = originalFind;
    Venda.find = originalVendaFind;
  });

  const app = criarApp();
  const server = await new Promise(resolve => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });
  t.after(() => new Promise(resolve => server.close(resolve)));

  const token = jwt.sign({ role: 'profissional', profissionalId: String(profissionalId) }, JWT_SECRET);
  const response = await fetch(
    `http://127.0.0.1:${server.address().port}/api/relatorios?inicio=2026-11-01&fim=2026-11-30`,
    { headers: { authorization: `Bearer ${token}` } }
  );
  assert.equal(response.status, 200);
  assert.equal(String(queryRecebida.profissionalId), String(profissionalId));
});

test('authenticated users without a professional identity cannot read all reports', async t => {
  const originalFind = Appointment.find;
  Appointment.find = () => {
    throw new Error('Report query should not run');
  };
  t.after(() => { Appointment.find = originalFind; });

  const app = criarApp();
  const server = await new Promise(resolve => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });
  t.after(() => new Promise(resolve => server.close(resolve)));

  const token = jwt.sign({ role: 'cliente' }, JWT_SECRET);
  const response = await fetch(
    `http://127.0.0.1:${server.address().port}/api/relatorios?inicio=2026-11-01&fim=2026-11-30`,
    { headers: { authorization: `Bearer ${token}` } }
  );
  assert.equal(response.status, 403);
});

test('confirmations list and update only pending appointments in the authorized scope', async t => {
  const originals = {
    find: Appointment.find,
    findOneAndUpdate: Appointment.findOneAndUpdate
  };
  let listQuery;
  let updateQuery;
  let updateData;
  Appointment.find = query => {
    listQuery = query;
    return {
      populate() { return this; },
      sort() { return Promise.resolve(itens); }
    };
  };
  Appointment.findOneAndUpdate = (query, update) => {
    updateQuery = query;
    updateData = update;
    return {
      populate() { return this; },
      then(resolve, reject) { return Promise.resolve(itens[0]).then(resolve, reject); }
    };
  };
  t.after(() => {
    Appointment.find = originals.find;
    Appointment.findOneAndUpdate = originals.findOneAndUpdate;
  });

  const app = criarApp();
  const server = await new Promise(resolve => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });
  t.after(() => new Promise(resolve => server.close(resolve)));

  const token = jwt.sign({ role: 'profissional', profissionalId: String(profissionalId) }, JWT_SECRET);
  const base = `http://127.0.0.1:${server.address().port}/api/confirmacoes`;
  const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  const listResponse = await fetch(base, { headers });
  assert.equal(listResponse.status, 200);
  assert.equal(String(listQuery.profissionalId), String(profissionalId));
  assert.deepEqual(listQuery.status, { $in: ['agendado', 'pendente'] });

  const updateResponse = await fetch(`${base}/${itens[0]._id}`, {
    method: 'PUT',
    headers,
    body: JSON.stringify({ acao: 'confirmar' })
  });
  assert.equal(updateResponse.status, 200);
  assert.equal(String(updateQuery.profissionalId), String(profissionalId));
  assert.deepEqual(updateQuery.status, { $in: ['agendado', 'pendente'] });
  assert.deepEqual(updateData, { $set: { status: 'confirmado' } });
});
