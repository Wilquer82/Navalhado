const express = require('express');
const Appointment = require('../models/Appointment');
const Venda = require('../models/Venda');
const { autenticar, asyncHandler } = require('../middlewares/auth');
const { dataValida, formatarDataAPI, sanitizarObjectId } = require('../services/validacoes');

const router = express.Router();
const respostaErro = (res, status, mensagem) => res.status(status).json({ erro: mensagem });
const arredondar = valor => Math.round(Number(valor || 0) * 100) / 100;

router.get('/', autenticar, asyncHandler(async (req, res) => {
  const inicio = typeof req.query.inicio === 'string' ? req.query.inicio.trim() : '';
  const fim = typeof req.query.fim === 'string' ? req.query.fim.trim() : '';
  if (!dataValida(inicio) || !dataValida(fim) || inicio > fim) {
    return respostaErro(res, 400, 'Informe um período válido usando início e fim no formato YYYY-MM-DD.');
  }

  const profissionalSolicitado = req.query.profissionalId
    ? sanitizarObjectId(req.query.profissionalId)
    : null;
  const servicoId = req.query.servicoId ? sanitizarObjectId(req.query.servicoId) : null;
  if ((req.query.profissionalId && !profissionalSolicitado) || (req.query.servicoId && !servicoId)) {
    return respostaErro(res, 400, 'Filtro de profissional ou serviço inválido.');
  }
  if (req.auth.role !== 'admin' && !req.auth.profissionalId) {
    return respostaErro(res, 403, 'Acesso negado.');
  }
  if (req.auth.role !== 'admin' && profissionalSolicitado
    && String(profissionalSolicitado) !== String(req.auth.profissionalId)) {
    return respostaErro(res, 403, 'Acesso negado ao relatório de outro profissional.');
  }

  const query = {
    data: {
      $gte: new Date(`${inicio}T00:00:00-03:00`),
      $lt: new Date(new Date(`${fim}T00:00:00-03:00`).getTime() + 24 * 60 * 60 * 1000)
    },
    status: { $in: ['finalizado', 'concluido'] }
  };
  if (req.auth.role !== 'admin') query.profissionalId = req.auth.profissionalId;
  else if (profissionalSolicitado) query.profissionalId = profissionalSolicitado;
  if (servicoId) query.servicoId = servicoId;

  const agendamentos = await Appointment.find(query)
    .populate('profissionalId', 'nome comissaoPercentual')
    .populate('servicoId', 'nome preco')
    .sort({ data: 1, horarioInicio: 1 });
  const queryVendas = { data: query.data, status: { $ne: 'cancelada' } };
  if (query.profissionalId) queryVendas.profissionalId = query.profissionalId;
  const vendas = await Venda.find(queryVendas).sort({ data: 1, createdAt: 1 });

  const porProfissional = new Map();
  const porServico = new Map();
  const porDia = new Map();
  const porProduto = new Map();
  let totalServicos = 0;
  let totalComissao = 0;
  let totalVendas = 0;
  const itens = agendamentos.map(agendamento => {
    const profissional = agendamento.profissionalId || {};
    const servico = agendamento.servicoId || {};
    const valor = Number(agendamento.pagamento?.valorFinal ?? servico.preco ?? 0);
    const percentual = Number(agendamento.comissaoPercentual ?? profissional.comissaoPercentual ?? 50);
    const comissao = Number(agendamento.comissaoValor ?? valor * percentual / 100);
    const dia = formatarDataAPI(agendamento.data);
    totalServicos += valor;
    totalComissao += comissao;

    const acumular = (mapa, chave, nome) => {
      const atual = mapa.get(String(chave)) || { id: String(chave), nome, quantidade: 0, total: 0, comissao: 0 };
      atual.quantidade += 1;
      atual.total += valor;
      atual.comissao += comissao;
      mapa.set(String(chave), atual);
    };
    acumular(porProfissional, profissional._id || agendamento.profissionalId, profissional.nome || 'Profissional');
    acumular(porServico, servico._id || agendamento.servicoId, servico.nome || 'Serviço');
    const diaAtual = porDia.get(dia) || { data: dia, quantidade: 0, total: 0, comissao: 0 };
    diaAtual.quantidade += 1;
    diaAtual.total += valor;
    diaAtual.comissao += comissao;
    porDia.set(dia, diaAtual);

    return {
      _id: agendamento._id,
      data: dia,
      horario: agendamento.horarioInicio,
      profissional: profissional.nome || 'Profissional',
      profissionalId: profissional._id || agendamento.profissionalId,
      servico: servico.nome || 'Serviço',
      servicoId: servico._id || agendamento.servicoId,
      status: agendamento.status,
      valor: arredondar(valor),
      comissao: arredondar(comissao)
    };
  });
  const itensVenda = vendas.map(venda => {
    const total = Number(venda.total || 0);
    totalVendas += total;
    for (const produto of venda.itens || []) {
      const nome = produto.nome || 'Produto';
      const atual = porProduto.get(nome) || { produto: nome, quantidade: 0, total: 0 };
      atual.quantidade += Number(produto.quantidade || 0);
      atual.total += Number(produto.subtotal || 0);
      porProduto.set(nome, atual);
    }
    return {
      _id: venda._id,
      data: formatarDataAPI(venda.data),
      nomeCliente: venda.nomeCliente || '',
      itens: venda.itens || [],
      total: arredondar(total),
      observacoes: venda.observacoes || ''
    };
  });
  const resumir = mapa => [...mapa.values()].map(item => ({
    ...item,
    total: arredondar(item.total),
    comissao: arredondar(item.comissao)
  }));

  res.json({
    periodo: { inicio, fim },
    resumo: {
      quantidade: itens.length,
      totalServicos: arredondar(totalServicos),
      totalComissao: arredondar(totalComissao),
      totalSalao: arredondar(totalServicos - totalComissao),
      totalVendas: arredondar(totalVendas),
      totalGeral: arredondar(totalServicos + totalVendas)
    },
    porProfissional: resumir(porProfissional),
    porServico: resumir(porServico),
    porProduto: resumir(porProduto),
    porDia: resumir(porDia),
    agendamentos: itens,
    vendas: itensVenda
  });
}));

module.exports = router;
