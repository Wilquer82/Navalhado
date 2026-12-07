const express = require('express');
const Appointment = require('../models/Appointment');
const { autenticar, asyncHandler } = require('../middlewares/auth');
const { dataValida, sanitizarObjectId } = require('../services/validacoes');
const { serializarAgendamento } = require('../services/agenda');

const router = express.Router();
const respostaErro = (res, status, mensagem) => res.status(status).json({ erro: mensagem });

router.get('/', autenticar, asyncHandler(async (req, res) => {
  const query = { status: { $in: ['agendado', 'pendente'] } };
  if (req.auth.role !== 'admin') {
    if (!req.auth.profissionalId) return respostaErro(res, 403, 'Acesso negado.');
    query.profissionalId = req.auth.profissionalId;
  } else if (req.query.profissionalId) {
    const profissionalId = sanitizarObjectId(req.query.profissionalId);
    if (!profissionalId) return respostaErro(res, 400, 'Profissional inválido.');
    query.profissionalId = profissionalId;
  }

  const inicio = typeof req.query.inicio === 'string' ? req.query.inicio.trim() : '';
  const fim = typeof req.query.fim === 'string' ? req.query.fim.trim() : '';
  if (inicio || fim) {
    if (!dataValida(inicio) || !dataValida(fim) || inicio > fim) {
      return respostaErro(res, 400, 'Período inválido. Informe início e fim no formato YYYY-MM-DD.');
    }
    query.data = {
      $gte: new Date(`${inicio}T00:00:00-03:00`),
      $lt: new Date(new Date(`${fim}T00:00:00-03:00`).getTime() + 24 * 60 * 60 * 1000)
    };
  }

  const agendamentos = await Appointment.find(query)
    .populate('profissionalId', 'nome')
    .populate('servicoId', 'nome preco duracaoMinutos')
    .sort({ data: 1, horarioInicio: 1 });
  res.json(agendamentos.map(item =>
    serializarAgendamento(item, item.profissionalId, item.servicoId)
  ));
}));

router.put('/:id', autenticar, asyncHandler(async (req, res) => {
  const id = sanitizarObjectId(req.params.id);
  if (!id) return respostaErro(res, 400, 'ID inválido.');
  const acao = req.body?.acao;
  const status = acao === 'confirmar' ? 'confirmado' : acao === 'cancelar' ? 'cancelado' : null;
  if (!status) return respostaErro(res, 400, 'Ação inválida. Use confirmar ou cancelar.');

  const filtro = { _id: id, status: { $in: ['agendado', 'pendente'] } };
  if (req.auth.role !== 'admin') {
    if (!req.auth.profissionalId) return respostaErro(res, 403, 'Acesso negado.');
    filtro.profissionalId = req.auth.profissionalId;
  }
  const agendamento = await Appointment.findOneAndUpdate(
    filtro,
    { $set: { status } },
    { new: true }
  ).populate('profissionalId', 'nome').populate('servicoId', 'nome preco duracaoMinutos');
  if (!agendamento) return respostaErro(res, 404, 'Confirmação não encontrada ou já processada.');
  res.json(serializarAgendamento(agendamento, agendamento.profissionalId, agendamento.servicoId));
}));

module.exports = router;
