// Gera uma chave de acesso do Muse para um profissional (alternativa à rota
// admin POST /api/admin/muse-chaves). A chave completa é impressa UMA vez:
// entregue ao profissional para guardar no cofre do Muse dele, nunca em chat.
// Uso:
//   MONGO_URI=... node scripts/gerar-chave-muse.js --profissional "Nome Exato" [--nome "Muse do Nome"] [--validade-dias 180] [--escopos agenda:ler,eventos:ler]
require('dotenv').config();
const mongoose = require('mongoose');
const Profissional = require('../models/Profissional');
const { criarChaveMuse, serializarChave } = require('../services/chavesMuse');

function argumento(nome) {
  const indice = process.argv.indexOf(`--${nome}`);
  return indice >= 0 ? process.argv[indice + 1] : undefined;
}

async function main() {
  const nomeProfissional = argumento('profissional');
  const uri = process.env.MONGO_URI || process.env.MONGODB_URI;
  if (!nomeProfissional) {
    console.error('Informe --profissional "Nome Exato do profissional".');
    process.exit(1);
  }
  if (!uri) {
    console.error('Defina MONGO_URI ou MONGODB_URI.');
    process.exit(1);
  }
  await mongoose.connect(uri);
  try {
    const profissional = await Profissional.findOne({ nome: nomeProfissional, ativo: true });
    if (!profissional) {
      console.error(`Profissional ativo não encontrado: ${nomeProfissional}`);
      process.exit(1);
    }
    const escoposArg = argumento('escopos');
    const { chave, chaveCompleta } = await criarChaveMuse({
      profissionalId: profissional._id,
      nome: argumento('nome') || `Muse de ${profissional.nome}`,
      escopos: escoposArg ? escoposArg.split(',').map(item => item.trim()).filter(Boolean) : undefined,
      validadeDias: argumento('validade-dias') ? Number(argumento('validade-dias')) : undefined
    });
    console.log(JSON.stringify({
      ...serializarChave(chave),
      profissional: profissional.nome,
      chaveCompleta,
      aviso: 'Guarde agora: não será mostrada novamente. Cole no cofre do Muse do profissional, nunca em chat/WhatsApp.'
    }, null, 2));
  } finally {
    await mongoose.disconnect();
  }
}

main().catch(error => {
  console.error(`Erro: ${error.message}`);
  process.exit(1);
});
