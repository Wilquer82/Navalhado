// Cria o admin ou redefine a senha dele, a partir de variáveis de ambiente.
// Uso (nunca passe a senha como argumento nem cole em chat):
//   ADMIN_EMAIL=... ADMIN_PASSWORD=... MONGO_URI=... node scripts/criar-ou-redefinir-admin.js
// A senha precisa ter pelo menos 8 caracteres; o próximo login força a troca.
require('dotenv').config();
const mongoose = require('mongoose');
const User = require('../models/User');
const { senhaValida, gerarHashSenha } = require('../services/senhas');

async function main() {
  const email = String(process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const senha = process.env.ADMIN_PASSWORD || '';
  const uri = process.env.MONGO_URI || process.env.MONGODB_URI;
  if (!email || !senhaValida(senha)) {
    console.error('Defina ADMIN_EMAIL e ADMIN_PASSWORD (senha com pelo menos 8 caracteres, diferente da padrão antiga).');
    process.exit(1);
  }
  if (!uri) {
    console.error('Defina MONGO_URI ou MONGODB_URI.');
    process.exit(1);
  }
  await mongoose.connect(uri);
  try {
    const hash = await gerarHashSenha(senha);
    let admin = await User.findOne({ $or: [{ email }, { usuario: 'admin' }] });
    if (admin) {
      admin.email = email;
      admin.senha = hash;
      admin.senhaHash = hash;
      admin.precisaAlterarSenha = true;
      admin.tokenRecuperacao = undefined;
      admin.expiraTokenRecuperacao = undefined;
      await admin.save();
      console.log('Senha do admin redefinida. Faça login e troque a senha; depois remova ADMIN_PASSWORD do ambiente.');
    } else {
      admin = await User.create({
        usuario: 'admin',
        email,
        senha: hash,
        senhaHash: hash,
        precisaAlterarSenha: true
      });
      console.log('Admin criado. Faça login e troque a senha; depois remova ADMIN_PASSWORD do ambiente.');
    }
  } finally {
    await mongoose.disconnect();
  }
}

main().catch(error => {
  console.error(`Erro: ${error.message}`);
  process.exit(1);
});
