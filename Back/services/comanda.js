const Produto = require('../models/Produto');
const Profissional = require('../models/Profissional');
const Servico = require('../models/Servico');
const Venda = require('../models/Venda');
const { formatarDataAPI, sanitizarObjectId } = require('./validacoes');
const { FORMAS_PAGAMENTO } = require('../models/Venda');

const arred = n => Math.round(Number(n || 0) * 100) / 100;

function serializarComanda(venda) {
  if (!venda) return null;
  return {
    _id: venda._id,
    profissionalId: venda.profissionalId?._id || venda.profissionalId,
    agendamentoId: venda.agendamentoId || null,
    servico: venda.servico || null,
    itens: venda.itens || [],
    subtotal: arred(venda.subtotal ?? venda.total),
    desconto: arred(venda.desconto || 0),
    total: arred(venda.total),
    formaPagamento: venda.formaPagamento || 'nao_informado',
    comissaoValor: venda.comissaoValor,
    comissaoPercentual: venda.comissaoPercentual,
    nomeCliente: venda.nomeCliente || '',
    telefoneCliente: venda.telefoneCliente || '',
    data: formatarDataAPI(venda.data),
    status: venda.status,
    fechadaEm: venda.fechadaEm || null
  };
}

async function dadosBaseComanda(agendamento) {
  const profissionalId = agendamento.profissionalId?._id || agendamento.profissionalId;
  const servicoId = agendamento.servicoId?._id || agendamento.servicoId;
  const [profissional, servico] = await Promise.all([
    Profissional.findById(profissionalId),
    agendamento.servicoId?.nome ? agendamento.servicoId : Servico.findById(servicoId)
  ]);
  const valorServico = arred(
    agendamento.pagamento?.valorFinal ?? servico?.preco ?? 0);
  return {
    profissional,
    profissionalId,
    servico: { servicoId, nome: servico?.nome || '', valor: valorServico },
    percentual: profissional?.comissaoPercentual ?? agendamento.comissaoPercentual ?? 50
  };
}

// Garante a comanda (aberta) do atendimento. Idempotente: índice único por
// agendamentoId; repetir devolve a existente sem duplicar.
async function garantirComanda(agendamento) {
  const existente = await Venda.findOne({ agendamentoId: agendamento._id });
  if (existente) return { comanda: existente, criada: false };
  const base = await dadosBaseComanda(agendamento);
  const comanda = new Venda({
    profissionalId: base.profissionalId,
    agendamentoId: agendamento._id,
    servico: base.servico,
    itens: [],
    subtotal: base.servico.valor,
    desconto: 0,
    total: base.servico.valor,
    formaPagamento: 'nao_informado',
    comissaoPercentual: base.percentual,
    comissaoValor: arred(base.servico.valor * base.percentual / 100),
    nomeCliente: agendamento.nomeCliente,
    telefoneCliente: agendamento.telefoneCliente,
    data: agendamento.data,
    status: 'aberta'
  });
  try {
    await comanda.save();
    return { comanda, criada: true };
  } catch (error) {
    if (error.code === 11000) {
      return { comanda: await Venda.findOne({ agendamentoId: agendamento._id }), criada: false };
    }
    throw error;
  }
}

// Fecha a comanda do atendimento: serviço + produtos opcionais, desconto e
// forma de pagamento. Comissão pela regra existente (% do profissional sobre
// o serviço líquido do desconto proporcional). Repetir a finalização devolve
// a comanda já fechada sem baixar estoque nem duplicar.
async function fecharComanda(agendamento, { formaPagamento, desconto, produtos } = {}) {
  const { comanda } = await garantirComanda(agendamento);
  if (comanda.status === 'concluida') return { comanda, jaFechada: true };
  if (comanda.status === 'cancelada') {
    const erro = new Error('Comanda cancelada não pode ser fechada.');
    erro.status = 409;
    throw erro;
  }

  const forma = formaPagamento === undefined ? 'nao_informado' : String(formaPagamento);
  if (!FORMAS_PAGAMENTO.includes(forma)) {
    const erro = new Error('Forma de pagamento inválida.');
    erro.status = 400;
    throw erro;
  }
  const descontoValor = desconto === undefined ? 0 : Number(desconto);
  if (!Number.isFinite(descontoValor) || descontoValor < 0) {
    const erro = new Error('Desconto inválido.');
    erro.status = 400;
    throw erro;
  }

  // Produtos: valida tudo antes de baixar qualquer estoque.
  const itensNovos = [];
  for (const item of Array.isArray(produtos) ? produtos : []) {
    const produtoId = sanitizarObjectId(item?.produtoId);
    const quantidade = Math.floor(Number(item?.quantidade) || 0);
    if (!produtoId || quantidade < 1) {
      const erro = new Error('Item de produto inválido.');
      erro.status = 400;
      throw erro;
    }
    const produto = await Produto.findOne({ _id: produtoId, ativo: true });
    if (!produto) {
      const erro = new Error('Produto não encontrado ou inativo.');
      erro.status = 404;
      throw erro;
    }
    if (produto.controlarEstoque && produto.estoque < quantidade) {
      const erro = new Error(
        `Estoque insuficiente para "${produto.nome}". Disponível: ${produto.estoque}.`);
      erro.status = 400;
      throw erro;
    }
    itensNovos.push({ produto, quantidade });
  }

  const itens = [...(comanda.itens || [])];
  for (const { produto, quantidade } of itensNovos) {
    itens.push({
      produtoId: produto._id,
      nome: produto.nome,
      precoUnitario: Number(produto.preco),
      quantidade,
      subtotal: arred(produto.preco * quantidade),
      estoqueBaixado: false
    });
  }

  const valorServico = arred(comanda.servico?.valor || 0);
  const subtotalProdutos = arred(itens.reduce((s, i) => s + Number(i.subtotal || 0), 0));
  const subtotal = arred(valorServico + subtotalProdutos);
  if (descontoValor > subtotal) {
    const erro = new Error('Desconto maior que o total da comanda.');
    erro.status = 400;
    throw erro;
  }
  const total = arred(subtotal - descontoValor);
  const base = await dadosBaseComanda(agendamento);
  const percentual = base.percentual;
  // Desconto proporcional: comissão sobre a parte do serviço que sobrou.
  const servicoLiquido = subtotal > 0 ? valorServico * (total / subtotal) : 0;

  for (let i = 0; i < itens.length; i += 1) {
    if (itens[i].estoqueBaixado) continue;
    const produto = await Produto.findById(itens[i].produtoId);
    if (produto?.controlarEstoque) {
      produto.estoque -= itens[i].quantidade;
      await produto.save();
    }
    itens[i] = { ...itens[i], estoqueBaixado: true };
  }

  comanda.itens = itens;
  comanda.subtotal = subtotal;
  comanda.desconto = arred(descontoValor);
  comanda.total = total;
  comanda.formaPagamento = forma;
  comanda.comissaoPercentual = percentual;
  comanda.comissaoValor = arred(servicoLiquido * percentual / 100);
  comanda.status = 'concluida';
  comanda.fechadaEm = new Date();
  await comanda.save();

  // Mantém o agendamento coerente com a comanda (balanço antigo lê daqui).
  agendamento.comissaoValor = comanda.comissaoValor;
  agendamento.comissaoPercentual = percentual;
  return { comanda, jaFechada: false };
}

// Fechamento do dia a partir das comandas/vendas concluídas.
function resumirFechamentoDia(vendas, profissionaisPorId = new Map()) {
  const porFormaPagamento = {};
  const porProfissionalMap = new Map();
  let total = 0;
  let totalComissao = 0;
  for (const venda of vendas) {
    const valor = arred(venda.total);
    total = arred(total + valor);
    totalComissao = arred(totalComissao + Number(venda.comissaoValor || 0));
    const forma = venda.formaPagamento || 'nao_informado';
    if (!porFormaPagamento[forma]) porFormaPagamento[forma] = { quantidade: 0, total: 0 };
    porFormaPagamento[forma].quantidade += 1;
    porFormaPagamento[forma].total = arred(porFormaPagamento[forma].total + valor);
    const profId = String(venda.profissionalId?._id || venda.profissionalId);
    if (!porProfissionalMap.has(profId)) {
      porProfissionalMap.set(profId, {
        profissionalId: profId,
        nome: profissionaisPorId.get(profId) || venda.profissionalId?.nome || '',
        quantidade: 0, total: 0, comissao: 0
      });
    }
    const linha = porProfissionalMap.get(profId);
    linha.quantidade += 1;
    linha.total = arred(linha.total + valor);
    linha.comissao = arred(linha.comissao + Number(venda.comissaoValor || 0));
  }
  return {
    quantidade: vendas.length,
    total,
    totalComissao,
    porFormaPagamento,
    porProfissional: [...porProfissionalMap.values()].sort((a, b) => b.total - a.total)
  };
}

module.exports = {
  arred,
  serializarComanda,
  garantirComanda,
  fecharComanda,
  resumirFechamentoDia,
  FORMAS_PAGAMENTO
};
