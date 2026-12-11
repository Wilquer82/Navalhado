const crypto = require('crypto');
const ChaveAcessoMuse = require('../models/ChaveAcessoMuse');
const IdempotenciaMuse = require('../models/IdempotenciaMuse');
const { hashChave } = require('../services/chavesMuse');
const { criarRateLimit } = require('./rateLimit');

const respostaErro = (res, status, mensagem) => res.status(status).json({ erro: mensagem });

// Autentica a chave do Muse. O profissionalId vem SEMPRE da chave;
// qualquer id no corpo/query é ignorado pelas rotas.
async function autenticarMuse(req, res, next) {
  try {
    const chaveCompleta = req.headers.authorization?.replace(/^Bearer\s+/i, '').trim();
    if (!chaveCompleta) return respostaErro(res, 401, 'Chave de acesso do Muse obrigatória.');
    const chave = await ChaveAcessoMuse.findOne({ hash: hashChave(chaveCompleta) });
    if (!chave || chave.revogadaEm) {
      return respostaErro(res, 401, 'Chave de acesso inválida ou revogada.');
    }
    if (chave.expiraEm && new Date(chave.expiraEm) <= new Date()) {
      return respostaErro(res, 401, 'Chave de acesso expirada. Peça uma nova ao administrador.');
    }
    req.muse = {
      chaveId: chave._id,
      profissionalId: chave.profissionalId,
      escopos: chave.escopos || [],
      nome: chave.nome,
      prefixo: chave.prefixo
    };
    // Último uso é best-effort, não bloqueia a requisição.
    Promise.resolve(ChaveAcessoMuse.updateOne(
      { _id: chave._id },
      { $set: { ultimoUsoEm: new Date(), ultimoUsoIp: req.ip || '' } }
    )).catch(() => {});
    return next();
  } catch (error) {
    return next(error);
  }
}

function exigirEscopo(escopo) {
  return (req, res, next) => {
    if (!req.muse) return respostaErro(res, 401, 'Chave de acesso do Muse obrigatória.');
    if (!req.muse.escopos.includes(escopo)) {
      return respostaErro(res, 403, `Chave sem o escopo necessário (${escopo}).`);
    }
    return next();
  };
}

// Rate limit por chave (leitura+escrita) e por IP, em memória.
const limiteMusePorChave = criarRateLimit({
  janelaMs: 60 * 1000,
  max: 120,
  chave: req => `muse:${req.muse?.chaveId || req.ip || 'sem-chave'}`,
  mensagem: 'Muitas requisições do Muse. Aguarde um minuto.'
});
const limiteMusePorIp = criarRateLimit({
  janelaMs: 60 * 1000,
  max: 240,
  mensagem: 'Muitas requisições. Aguarde um minuto.'
});

function hashDoPedido(req) {
  const corpo = req.body === undefined ? '' : JSON.stringify(req.body);
  return crypto.createHash('sha256')
    .update(`${req.method} ${req.baseUrl || ''}${req.path || ''} ${corpo}`)
    .digest('hex');
}

// Idempotency-Key obrigatória nas escritas do Muse:
// - sem header -> 400
// - mesma chave + mesmo corpo -> devolve a mesma resposta (replay)
// - mesma chave + corpo diferente -> 409
// - requisição simultânea com a mesma chave -> 409 (reserva prévia no banco)
async function exigirIdempotencia(req, res, next) {
  try {
    const idempotencyKey = String(req.headers['idempotency-key'] || '').trim();
    if (!idempotencyKey || idempotencyKey.length > 200) {
      return respostaErro(res, 400, 'Header Idempotency-Key é obrigatório nas escritas do Muse.');
    }
    const hashCorpo = hashDoPedido(req);
    const existente = await IdempotenciaMuse.findOne({
      chaveId: req.muse.chaveId,
      idempotencyKey
    });
    if (existente) {
      if (existente.hashCorpo !== hashCorpo) {
        return respostaErro(res, 409, 'Idempotency-Key já usada com outro corpo de requisição.');
      }
      if (existente.estado === 'concluido') {
        return res.status(existente.statusResposta || 200).json(existente.corpoResposta);
      }
      return respostaErro(res, 409, 'Requisição com esta Idempotency-Key ainda está em andamento.');
    }

    const registro = new IdempotenciaMuse({
      chaveId: req.muse.chaveId,
      idempotencyKey,
      metodo: req.method,
      caminho: `${req.baseUrl || ''}${req.path || ''}`,
      hashCorpo,
      estado: 'processando'
    });
    try {
      await registro.save();
    } catch (error) {
      if (error.code === 11000) {
        return respostaErro(res, 409, 'Requisição com esta Idempotency-Key já foi registrada.');
      }
      throw error;
    }

    const jsonOriginal = res.json.bind(res);
    let respondido = false;
    res.json = (corpo) => {
      if (respondido) return jsonOriginal(corpo);
      respondido = true;
      registro.estado = 'concluido';
      registro.statusResposta = res.statusCode;
      registro.corpoResposta = corpo;
      Promise.resolve(registro.save())
        .catch(error => console.error(`Falha ao gravar idempotência Muse: ${error.message}`))
        .finally(() => jsonOriginal(corpo));
      return res;
    };
    return next();
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  autenticarMuse,
  exigirEscopo,
  exigirIdempotencia,
  limiteMusePorChave,
  limiteMusePorIp
};
