const { dataValida, formatarDataAPI, normalizarTelefoneBrasileiro, normalizarTelefone } = require('./validacoes');
const { linkWhatsApp } = require('./agenda');
const { arred } = require('./comanda');

const STATUS_FINALIZADO = ['finalizado', 'concluido'];

// Período dia/semana/mês a partir de uma data de referência (YYYY-MM-DD).
// Semana = segunda a domingo contendo a referência.
function periodoRelatorio(tipo, dataReferencia) {
  if (!['dia', 'semana', 'mes'].includes(tipo) || !dataValida(dataReferencia)) return null;
  const inicioDia = new Date(`${dataReferencia}T00:00:00-03:00`);
  let inicio;
  let fim;
  if (tipo === 'dia') {
    inicio = inicioDia;
    fim = new Date(inicio.getTime() + 24 * 60 * 60 * 1000);
  } else if (tipo === 'mes') {
    const [ano, mes] = dataReferencia.split('-').map(Number);
    inicio = new Date(`${ano}-${String(mes).padStart(2, '0')}-01T00:00:00-03:00`);
    fim = new Date(inicio);
    fim.setMonth(fim.getMonth() + 1);
  } else {
    const diaSemanaUtc = new Date(`${dataReferencia}T12:00:00-03:00`).getDay(); // 0=domingo
    const recuo = (diaSemanaUtc + 6) % 7; // dias desde segunda
    inicio = new Date(inicioDia.getTime() - recuo * 24 * 60 * 60 * 1000);
    fim = new Date(inicio.getTime() + 7 * 24 * 60 * 60 * 1000);
  }
  return {
    tipo,
    de: formatarDataAPI(inicio),
    ate: formatarDataAPI(new Date(fim.getTime() - 1)),
    inicio,
    fim
  };
}

function periodoExportacao(de, ate) {
  if (!dataValida(de) || !dataValida(ate) || de > ate) return null;
  const inicio = new Date(`${de}T00:00:00-03:00`);
  const fim = new Date(new Date(`${ate}T00:00:00-03:00`).getTime() + 24 * 60 * 60 * 1000);
  if (fim - inicio > 366 * 24 * 60 * 60 * 1000) return null;
  return { de, ate, inicio, fim };
}

// Clientes sem voltar: última visita finalizada há >= dias, sem agendamento
// futuro ativo. Agrupa por telefone normalizado.
function clientesSemVoltar(agendamentos, { dias = 45, referencia = new Date() } = {}) {
  const limite = new Date(referencia.getTime() - dias * 24 * 60 * 60 * 1000);
  const porTelefone = new Map();
  for (const agendamento of agendamentos) {
    const chave = agendamento.telefoneNormalizado
      || normalizarTelefoneBrasileiro(agendamento.telefoneCliente)
      || normalizarTelefone(agendamento.telefoneCliente);
    if (!chave) continue;
    if (!porTelefone.has(chave)) {
      porTelefone.set(chave, {
        nome: agendamento.nomeCliente,
        telefone: agendamento.telefoneCliente,
        telefoneNormalizado: chave,
        ultimaVisita: null,
        temRetornoMarcado: false,
        visitas: 0
      });
    }
    const cliente = porTelefone.get(chave);
    const data = new Date(agendamento.data);
    if (STATUS_FINALIZADO.includes(agendamento.status)) {
      cliente.visitas += 1;
      if (!cliente.ultimaVisita || data > cliente.ultimaVisita) {
        cliente.ultimaVisita = data;
        cliente.nome = agendamento.nomeCliente;
        cliente.telefone = agendamento.telefoneCliente;
      }
    }
    if (['agendado', 'confirmado', 'pendente', 'em_atendimento'].includes(agendamento.status)
      && data >= referencia) {
      cliente.temRetornoMarcado = true;
    }
  }
  return [...porTelefone.values()]
    .filter(cliente => cliente.ultimaVisita && cliente.ultimaVisita <= limite && !cliente.temRetornoMarcado)
    .map(cliente => ({
      nome: cliente.nome,
      telefone: cliente.telefone,
      ultimaVisita: formatarDataAPI(cliente.ultimaVisita),
      diasSemVoltar: Math.floor((referencia - cliente.ultimaVisita) / (24 * 60 * 60 * 1000)),
      visitas: cliente.visitas,
      whatsappLink: linkWhatsApp(
        cliente.telefone,
        `Olá, ${cliente.nome}! Faz um tempo que você não vem ao Salão Navalhado. Quer agendar um horário?`
      )
    }))
    .sort((a, b) => b.diasSemVoltar - a.diasSemVoltar);
}

// Relatório do dono a partir de comandas/vendas concluídas + agendamentos
// do período. Faturamento vem da comanda (dado real fechado); agendamento
// finalizado sem comanda (legado) entra pelo valorFinal para não sumir.
function montarRelatorio({ periodo, vendas, agendamentos, profissionaisPorId, servicosPorId, historicoClientes, diasSemVoltar = 45 }) {
  const comandasPorAgendamento = new Set(
    vendas.filter(v => v.agendamentoId).map(v => String(v.agendamentoId)));
  const linhasFinanceiras = vendas.map(venda => ({
    profissionalId: String(venda.profissionalId?._id || venda.profissionalId),
    servicoId: venda.servico?.servicoId ? String(venda.servico.servicoId) : null,
    servicoNome: venda.servico?.nome || '',
    valor: arred(venda.total),
    comissao: arred(venda.comissaoValor || 0)
  }));
  for (const agendamento of agendamentos) {
    if (!STATUS_FINALIZADO.includes(agendamento.status)) continue;
    if (comandasPorAgendamento.has(String(agendamento._id))) continue;
    const servicoId = String(agendamento.servicoId?._id || agendamento.servicoId);
    linhasFinanceiras.push({
      profissionalId: String(agendamento.profissionalId?._id || agendamento.profissionalId),
      servicoId,
      servicoNome: agendamento.servicoId?.nome || servicosPorId.get(servicoId) || '',
      valor: arred(agendamento.pagamento?.valorFinal || 0),
      comissao: arred(agendamento.comissaoValor || 0)
    });
  }

  const porProfissionalMap = new Map();
  const porServicoMap = new Map();
  let faturamentoTotal = 0;
  let comissaoTotal = 0;
  for (const linha of linhasFinanceiras) {
    faturamentoTotal = arred(faturamentoTotal + linha.valor);
    comissaoTotal = arred(comissaoTotal + linha.comissao);
    if (!porProfissionalMap.has(linha.profissionalId)) {
      porProfissionalMap.set(linha.profissionalId, {
        profissionalId: linha.profissionalId,
        nome: profissionaisPorId.get(linha.profissionalId) || '',
        atendimentos: 0, faturamento: 0, comissao: 0
      });
    }
    const prof = porProfissionalMap.get(linha.profissionalId);
    prof.atendimentos += 1;
    prof.faturamento = arred(prof.faturamento + linha.valor);
    prof.comissao = arred(prof.comissao + linha.comissao);
    if (linha.servicoNome) {
      if (!porServicoMap.has(linha.servicoNome)) {
        porServicoMap.set(linha.servicoNome, { nome: linha.servicoNome, quantidade: 0, faturamento: 0 });
      }
      const serv = porServicoMap.get(linha.servicoNome);
      serv.quantidade += 1;
      serv.faturamento = arred(serv.faturamento + linha.valor);
    }
  }

  return {
    periodo: { tipo: periodo.tipo, de: periodo.de, ate: periodo.ate },
    faturamentoTotal,
    comissaoTotal,
    atendimentos: agendamentos.filter(a => STATUS_FINALIZADO.includes(a.status)).length,
    faltas: agendamentos.filter(a => a.status === 'nao_compareceu').length,
    cancelamentos: agendamentos.filter(a => a.status === 'cancelado').length,
    porProfissional: [...porProfissionalMap.values()].sort((a, b) => b.faturamento - a.faturamento),
    porServico: [...porServicoMap.values()].sort((a, b) => b.faturamento - a.faturamento),
    clientesSemVoltar: clientesSemVoltar(historicoClientes || agendamentos, {
      dias: diasSemVoltar,
      referencia: periodo.fim
    }).slice(0, 50)
  };
}

// CSV com escape de aspas e proteção contra formula injection (planilha).
function celulaCsv(valor) {
  let texto = valor === null || valor === undefined ? '' : String(valor);
  if (/^[=+\-@\t\r]/.test(texto)) texto = `'${texto}`;
  return `"${texto.replace(/"/g, '""')}"`;
}
function gerarCsv(cabecalho, linhas) {
  return `\uFEFF${[cabecalho, ...linhas].map(linha => linha.map(celulaCsv).join(';')).join('\n')}\n`;
}

module.exports = {
  STATUS_FINALIZADO,
  periodoRelatorio,
  periodoExportacao,
  clientesSemVoltar,
  montarRelatorio,
  celulaCsv,
  gerarCsv
};
