const crypto = require('crypto');
const ChaveAcessoMuse = require('../models/ChaveAcessoMuse');
const { ESCOPOS_MUSE } = require('../models/ChaveAcessoMuse');

const PREFIXO_CHAVE = 'nav_muse_';
const VALIDADE_PADRAO_DIAS = 180;

function hashChave(chaveCompleta) {
  const pepper = process.env.MUSE_KEY_PEPPER || '';
  const material = pepper ? `${pepper}:${chaveCompleta}` : String(chaveCompleta);
  return crypto.createHash('sha256').update(material).digest('hex');
}

function gerarChave() {
  const segredo = crypto.randomBytes(32).toString('base64url');
  const chaveCompleta = `${PREFIXO_CHAVE}${segredo}`;
  return {
    chaveCompleta,
    prefixo: chaveCompleta.slice(0, 16),
    hash: hashChave(chaveCompleta)
  };
}

function validarEscopos(escopos) {
  if (escopos === undefined) return [...ESCOPOS_MUSE];
  if (!Array.isArray(escopos) || escopos.length === 0) return null;
  const unicos = [...new Set(escopos)];
  return unicos.every(escopo => ESCOPOS_MUSE.includes(escopo)) ? unicos : null;
}

// Cria a chave e devolve a chave completa UMA vez (para o admin entregar ao
// profissional). No banco fica só prefixo + hash.
async function criarChaveMuse({ profissionalId, nome, escopos, validadeDias, criadaPor }) {
  const escoposValidos = validarEscopos(escopos);
  if (!escoposValidos) {
    const erro = new Error(`Escopos inválidos. Permitidos: ${ESCOPOS_MUSE.join(', ')}.`);
    erro.status = 400;
    throw erro;
  }
  const dias = validadeDias === undefined ? VALIDADE_PADRAO_DIAS : Number(validadeDias);
  if (!Number.isFinite(dias) || dias < 1 || dias > 730) {
    const erro = new Error('validadeDias deve estar entre 1 e 730.');
    erro.status = 400;
    throw erro;
  }
  const { chaveCompleta, prefixo, hash } = gerarChave();
  const chave = new ChaveAcessoMuse({
    profissionalId,
    nome: String(nome || 'Muse do profissional').trim().slice(0, 80),
    prefixo,
    hash,
    escopos: escoposValidos,
    expiraEm: new Date(Date.now() + dias * 24 * 60 * 60 * 1000),
    criadaPor: criadaPor || null
  });
  await chave.save();
  return { chave, chaveCompleta };
}

function serializarChave(chave) {
  return {
    _id: chave._id,
    profissionalId: chave.profissionalId,
    nome: chave.nome,
    prefixo: chave.prefixo,
    escopos: chave.escopos,
    expiraEm: chave.expiraEm,
    revogadaEm: chave.revogadaEm,
    ultimoUsoEm: chave.ultimoUsoEm,
    ultimoUsoIp: chave.ultimoUsoIp,
    createdAt: chave.createdAt
  };
}

module.exports = {
  PREFIXO_CHAVE,
  VALIDADE_PADRAO_DIAS,
  ESCOPOS_MUSE,
  hashChave,
  gerarChave,
  validarEscopos,
  criarChaveMuse,
  serializarChave
};
