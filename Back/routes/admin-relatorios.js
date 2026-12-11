const express = require('express');
const Appointment = require('../models/Appointment');
const Profissional = require('../models/Profissional');
const Servico = require('../models/Servico');
const Venda = require('../models/Venda');
const { autenticar, exigirAdmin, asyncHandler } = require('../middlewares/auth');
const { formatarDataAPI } = require('../services/validacoes');
const {
  periodoRelatorio, periodoExportacao, montarRelatorio, gerarCsv
} = require('../services/relatorios');
const { registrarAuditoria } = require('../services/auditoria');

const router = express.Router();
const respostaErro = (res, status, mensagem) => res.status(status).json({ erro: mensagem });

// Relatórios e exportação são do dono (admin). Profissional não exporta
// base dos outros — ele tem o fechamento/comissão próprios no Muse/painel.
router.use(autenticar, exigirAdmin);

async function mapasNomes() {
  const [profissionais, servicos] = await Promise.all([
    Profissional.find({}),
    Servico.find({})
  ]);
  return {
    profissionaisPorId: new Map(profissionais.map(p => [String(p._id), p.nome])),
    servicosPorId: new Map(servicos.map(s => [String(s._id), s.nome]))
  };
}

router.get('/relatorios', asyncHandler(async (req, res) => {
  const tipo = String(req.query.periodo || 'mes');
  const referencia = String(req.query.data || formatarDataAPI(new Date()));
  const periodo = periodoRelatorio(tipo, referencia);
  if (!periodo) return respostaErro(res, 400, 'Período inválido. Use periodo=dia|semana|mes e data=YYYY-MM-DD.');
  const diasSemVoltarBruto = Number(req.query.diasSemVoltar || 45);
  const diasSemVoltar = Number.isFinite(diasSemVoltarBruto)
    ? Math.min(365, Math.max(7, Math.floor(diasSemVoltarBruto))) : 45;

  const [vendas, agendamentos, historico, mapas] = await Promise.all([
    Venda.find({ data: { $gte: periodo.inicio, $lt: periodo.fim }, status: 'concluida' }),
    Appointment.find({ data: { $gte: periodo.inicio, $lt: periodo.fim } })
      .populate('servicoId', 'nome'),
    Appointment.find({}).sort({ data: -1 }).limit(5000),
    mapasNomes()
  ]);

  res.json(montarRelatorio({
    periodo, vendas, agendamentos,
    profissionaisPorId: mapas.profissionaisPorId,
    servicosPorId: mapas.servicosPorId,
    historicoClientes: historico,
    diasSemVoltar
  }));
}));

router.get('/exportar/:tipo', asyncHandler(async (req, res) => {
  const tipo = String(req.params.tipo || '');
  if (!['clientes', 'agendamentos', 'financeiro'].includes(tipo)) {
    return respostaErro(res, 404, 'Tipo de exportação inválido. Use clientes, agendamentos ou financeiro.');
  }
  const periodo = periodoExportacao(String(req.query.de || ''), String(req.query.ate || ''));
  if (!periodo) return respostaErro(res, 400, 'Informe de e ate válidos (YYYY-MM-DD), período máximo de 366 dias.');
  const mapas = await mapasNomes();

  let csv;
  if (tipo === 'agendamentos') {
    const agendamentos = await Appointment.find({
      data: { $gte: periodo.inicio, $lt: periodo.fim }
    }).populate('servicoId', 'nome').sort({ data: 1, horarioInicio: 1 }).limit(10000);
    csv = gerarCsv(
      ['data', 'horario', 'cliente', 'telefone', 'profissional', 'servico', 'status', 'valor', 'comissao'],
      agendamentos.map(a => [
        formatarDataAPI(a.data), a.horarioInicio, a.nomeCliente, a.telefoneCliente,
        mapas.profissionaisPorId.get(String(a.profissionalId?._id || a.profissionalId)) || '',
        a.servicoId?.nome || mapas.servicosPorId.get(String(a.servicoId?._id || a.servicoId)) || '',
        a.status, a.pagamento?.valorFinal ?? '', a.comissaoValor ?? ''
      ])
    );
  } else if (tipo === 'financeiro') {
    const vendas = await Venda.find({
      data: { $gte: periodo.inicio, $lt: periodo.fim }, status: { $ne: 'cancelada' }
    }).sort({ data: 1, createdAt: 1 }).limit(10000);
    csv = gerarCsv(
      ['data', 'profissional', 'cliente', 'telefone', 'servico', 'produtos', 'subtotal', 'desconto', 'total', 'forma_pagamento', 'comissao', 'status'],
      vendas.map(v => [
        formatarDataAPI(v.data),
        mapas.profissionaisPorId.get(String(v.profissionalId?._id || v.profissionalId)) || '',
        v.nomeCliente || '', v.telefoneCliente || '',
        v.servico?.nome || '',
        (v.itens || []).map(i => `${i.quantidade}x ${i.nome}`).join(', '),
        v.subtotal ?? v.total, v.desconto || 0, v.total,
        v.formaPagamento || 'nao_informado', v.comissaoValor ?? '', v.status
      ])
    );
  } else {
    // clientes: distintos por telefone a partir dos agendamentos do período
    const agendamentos = await Appointment.find({
      data: { $gte: periodo.inicio, $lt: periodo.fim }
    }).sort({ data: -1, horarioInicio: -1 }).limit(10000);
    const porTelefone = new Map();
    for (const a of agendamentos) {
      const chave = a.telefoneNormalizado || a.telefoneCliente;
      if (!porTelefone.has(chave)) {
        porTelefone.set(chave, {
          nome: a.nomeCliente, telefone: a.telefoneCliente,
          primeiraVisita: a.data, ultimaVisita: a.data, agendamentos: 0, faltas: 0
        });
      }
      const cliente = porTelefone.get(chave);
      cliente.agendamentos += 1;
      if (a.status === 'nao_compareceu') cliente.faltas += 1;
      if (new Date(a.data) < new Date(cliente.primeiraVisita)) cliente.primeiraVisita = a.data;
      if (new Date(a.data) > new Date(cliente.ultimaVisita)) {
        cliente.ultimaVisita = a.data;
        cliente.nome = a.nomeCliente;
      }
    }
    csv = gerarCsv(
      ['nome', 'telefone', 'primeira_visita', 'ultima_visita', 'agendamentos', 'faltas'],
      [...porTelefone.values()].map(c => [
        c.nome, c.telefone, formatarDataAPI(c.primeiraVisita),
        formatarDataAPI(c.ultimaVisita), c.agendamentos, c.faltas
      ])
    );
  }

  await registrarAuditoria({
    origem: 'admin', acao: 'exportacao_csv',
    usuarioId: req.auth.userId || null,
    detalhes: { tipo, de: periodo.de, ate: periodo.ate },
    ip: req.ip || ''
  });
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename=navalhado-${tipo}-${periodo.de}-a-${periodo.ate}.csv`);
  res.send(csv);
}));

module.exports = router;
