// Rate limit em memória, sem dependência nova.
// Limitação conhecida: contadores são por processo. No Render free (1 instância)
// isso é suficiente; se um dia houver várias instâncias, migrar para Redis/banco.

function ipDoPedido(req) {
  // req.ip já respeita trust proxy do Express quando configurado.
  return req.ip || req.socket?.remoteAddress || 'desconhecido';
}

function criarRateLimit({ janelaMs = 15 * 60 * 1000, max = 100, chave, mensagem } = {}) {
  const registros = new Map();

  const middleware = (req, res, next) => {
    const agora = Date.now();
    const id = chave ? chave(req) : ipDoPedido(req);
    let registro = registros.get(id);
    if (!registro || registro.reiniciaEm <= agora) {
      registro = { contagem: 0, reiniciaEm: agora + janelaMs };
      registros.set(id, registro);
    }
    registro.contagem += 1;

    // Limpeza oportunista para o mapa não crescer sem limite.
    if (registros.size > 10000) {
      for (const [k, v] of registros) {
        if (v.reiniciaEm <= agora) registros.delete(k);
      }
    }

    if (registro.contagem > max) {
      const retryAfter = Math.max(1, Math.ceil((registro.reiniciaEm - agora) / 1000));
      res.setHeader('Retry-After', String(retryAfter));
      return res.status(429).json({
        erro: mensagem || 'Muitas tentativas. Aguarde um pouco e tente novamente.'
      });
    }
    return next();
  };

  middleware.registros = registros;
  return middleware;
}

module.exports = { criarRateLimit, ipDoPedido };
