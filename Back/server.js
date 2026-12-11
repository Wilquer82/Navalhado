require('dotenv').config();
const mongoose = require('mongoose');
const { app, PORT } = require('./app');

// Models
const Profissional = require('./models/Profissional');
const Servico = require('./models/Servico');
const ConfiguracaoGeral = require('./models/ConfiguracaoGeral');
const User = require('./models/User');
const Appointment = require('./models/Appointment');
const { iniciarAgendadorLembretes } = require('./services/lembretes');
const { senhaValida, gerarHashSenha } = require('./services/senhas');

const TIME_ZONE = 'America/Sao_Paulo';
const diasSemana = ['domingo', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado'];
const configPadrao = {
  domingo: null,
  segunda: { inicio: '08:00', fim: '18:00' },
  terca: { inicio: '08:00', fim: '18:00' },
  quarta: { inicio: '08:00', fim: '18:00' },
  quinta: { inicio: '08:00', fim: '18:00' },
  sexta: { inicio: '08:00', fim: '18:00' },
  sabado: { inicio: '08:00', fim: '14:00' }
};

const minutos = horario => {
  const [hora, minuto] = horario.split(':').map(Number);
  return hora * 60 + minuto;
};
const horario = total => `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
const dataValida = data => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) return false;
  const [ano, mes, dia] = data.split('-').map(Number);
  const valor = new Date(`${data}T12:00:00-03:00`);
  return valor.getFullYear() === ano && valor.getMonth() + 1 === mes && valor.getDate() === dia;
};
const dataBanco = data => new Date(`${data}T12:00:00-03:00`);
const intervaloData = data => ({
  $gte: new Date(`${data}T00:00:00-03:00`),
  $lt: new Date(new Date(`${data}T00:00:00-03:00`).getTime() + 24 * 60 * 60 * 1000)
});
const diaSemana = data => new Date(`${data}T12:00:00-03:00`).getDay();
const dataFormatada = data => new Intl.DateTimeFormat('pt-BR', { timeZone: TIME_ZONE }).format(data);

async function migrarDadosLegados() {
  const config = await obterConfiguracao();
  const servicos = await Servico.find({ ativo: true });
  for (const servico of servicos) {
    if (!servico.duracaoMinutos && servico.get('duracao')) {
      servico.duracaoMinutos = servico.get('duracao');
      await servico.save();
    }
  }
  const profissionais = await Profissional.find();
  for (const profissional of profissionais) {
    const atualizacoes = {};
    if (!profissional.descricao || profissional.descricao === 'Geral') atualizacoes.descricao = profissional.get('especialidade') || 'Geral';
    if (!profissional.horarioTrabalho || profissional.horarioTrabalho.size === 0) atualizacoes.horarioTrabalho = configPadrao;
    if (!profissional.servicos?.length && servicos.length) {
      atualizacoes.servicos = servicos.map(servico => ({
        servicoId: servico._id,
        preco: servico.preco,
        duracaoMinutos: servico.duracaoMinutos || servico.get('duracao')
      }));
    }
    if (Object.keys(atualizacoes).length) await Profissional.updateOne({ _id: profissional._id }, { $set: atualizacoes });
  }
  const colecao = mongoose.connection.db.collection('appointments');
  const legados = await colecao.find({ profissionalId: { $exists: false } }).toArray();
  for (const item of legados) {
    const profissional = profissionais.find(registro => registro.nome === item.profissional);
    const servico = servicos.find(registro => registro.nome.trim() === String(item.servico || '').trim());
    if (!profissional || !servico || !/^\d{4}-\d{2}-\d{2}$/.test(item.data) || !/^\d{2}:\d{2}$/.test(item.horario)) continue;
    const duracao = Number(item.duracao || servico.duracaoMinutos || servico.get('duracao'));
    await colecao.updateOne({ _id: item._id }, { $set: {
      profissionalId: profissional._id,
      servicoId: servico._id,
      data: dataBanco(item.data),
      horarioInicio: item.horario,
      horarioFim: horario(minutos(item.horario) + duracao),
      telefoneCliente: item.telefone || '',
      status: item.status === 'cancelado' ? 'cancelado' : item.status === 'concluido' ? 'concluido' : 'pendente',
      criadoEm: item.createdAt || new Date()
    }, $unset: { profissional: '', servico: '', duracao: '', preco: '', horario: '', telefone: '' }});
  }
}

async function obterConfiguracao() {
  let config = await ConfiguracaoGeral.findOne();
  if (!config) config = await ConfiguracaoGeral.create({ horarioFuncionamento: configPadrao, duracaoIntervaloEntre: 15 });
  return config;
}

async function garantirDadosIniciais() {
  let servicosPadrao = await Servico.find({ ativo: true });
  if (servicosPadrao.length === 0) {
    servicosPadrao = await Servico.insertMany([
      { nome: 'Corte', preco: 50, duracaoMinutos: 30 },
      { nome: 'Barba', preco: 35, duracaoMinutos: 30 },
      { nome: 'Corte + Barba', preco: 75, duracaoMinutos: 60 }
    ]);
    console.log('Serviços padrão criados (banco vazio). Ajuste preços/durações no painel.');
  }

  // Admin: NUNCA com senha padrão conhecida. Só via ADMIN_EMAIL/ADMIN_PASSWORD
  // (senha forte, mínimo 8) e somente se ainda não existir; boot não redefine
  // senha de admin existente. Primeiro login força a troca.
  const adminEmail = String(process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const adminPassword = process.env.ADMIN_PASSWORD || '';
  if (adminEmail || adminPassword) {
    if (!adminEmail || !senhaValida(adminPassword)) {
      console.warn('⚠️ ADMIN_EMAIL/ADMIN_PASSWORD inválidos (senha mínima de 8 caracteres). Admin não criado.');
    } else {
      const adminExistente = await User.findOne({
        $or: [{ email: adminEmail }, { usuario: 'admin' }]
      });
      if (!adminExistente) {
        const hash = await gerarHashSenha(adminPassword);
        await User.create({
          usuario: 'admin',
          email: adminEmail,
          senha: hash,
          senhaHash: hash,
          precisaAlterarSenha: true
        });
        console.log('Usuário admin criado a partir das variáveis de ambiente. Troque a senha no primeiro login e remova ADMIN_PASSWORD do ambiente.');
      }
    }
  } else {
    const algumAdmin = await User.findOne({ usuario: 'admin' });
    if (!algumAdmin) {
      console.warn('⚠️ Nenhum admin encontrado e ADMIN_EMAIL/ADMIN_PASSWORD não definidos. Defina as variáveis ou rode Back/scripts/criar-ou-redefinir-admin.js.');
    }
  }

  const profissionaisPadrao = ['Victor Gabriel', 'Paulo Vitor', 'Denis'];
  for (const nome of profissionaisPadrao) {
    const profissionalExiste = await Profissional.findOne({ nome, ativo: true });
    if (!profissionalExiste) {
      await Profissional.create({
        nome,
        descricao: 'Geral',
        telefone: '',
        horarioTrabalho: configPadrao,
        servicos: servicosPadrao.map(servico => ({
          servicoId: servico._id,
          preco: servico.preco,
          duracaoMinutos: servico.duracaoMinutos
        }))
      });
      console.log(`Profissional padrão criado (sem login): ${nome}`);
    }
  }

  // Login inicial de UM profissional via env (senha forte, troca no 1º login).
  // Se já existe profissional com o nome informado e sem login, vincula a ele
  // em vez de duplicar. Nunca sobrescreve login/senha existentes no boot.
  const profissionalEmail = String(process.env.PROFISSIONAL_EMAIL || '').trim().toLowerCase();
  const profissionalPassword = process.env.PROFISSIONAL_PASSWORD || '';
  if (profissionalEmail || profissionalPassword) {
    if (!profissionalEmail || !senhaValida(profissionalPassword)) {
      console.warn('⚠️ PROFISSIONAL_EMAIL/PROFISSIONAL_PASSWORD inválidos (senha mínima de 8 caracteres). Login não criado.');
    } else {
      const comEmail = await Profissional.findOne({ 'usuario.email': profissionalEmail });
      if (!comEmail) {
        const nome = process.env.PROFISSIONAL_NOME || 'Profissional Navalhado';
        const existenteSemLogin = await Profissional.findOne({
          nome,
          ativo: true,
          $or: [{ 'usuario.email': { $exists: false } }, { 'usuario.email': null }, { 'usuario.email': '' }]
        });
        const usuario = {
          email: profissionalEmail,
          senhaHash: await gerarHashSenha(profissionalPassword),
          precisaAlterarSenha: true
        };
        if (existenteSemLogin) {
          existenteSemLogin.usuario = usuario;
          if (process.env.PROFISSIONAL_TELEFONE && !existenteSemLogin.telefone) {
            existenteSemLogin.telefone = process.env.PROFISSIONAL_TELEFONE;
          }
          await existenteSemLogin.save();
          console.log(`Login inicial vinculado ao profissional existente: ${nome}`);
        } else {
          await Profissional.create({
            nome,
            telefone: process.env.PROFISSIONAL_TELEFONE || '',
            usuario,
            horarioTrabalho: configPadrao,
            servicos: servicosPadrao.map(servico => ({
              servicoId: servico._id,
              preco: servico.preco,
              duracaoMinutos: servico.duracaoMinutos
            }))
          });
          console.log('Usuário profissional inicial criado a partir das variáveis de ambiente.');
        }
      }
    }
  }
}

async function iniciar() {
  // Aceita os DOIS nomes de variável — MONGO_URI ou MONGODB_URI
  const MONGODB_URI = process.env.MONGO_URI || process.env.MONGODB_URI;
  
  if (!MONGODB_URI) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('Defina MONGO_URI ou MONGODB_URI nas variáveis de ambiente.');
    }
    console.warn('⚠️ ERRO: Defina MONGO_URI ou MONGODB_URI nas variáveis de ambiente!');
  } else {
    await mongoose.connect(MONGODB_URI);
    console.log('✅ Conectado ao MongoDB');
    await migrarDadosLegados();
    await garantirDadosIniciais();
    iniciarAgendadorLembretes();
  }
  
  app.listen(PORT, () => console.log(`🚀 API na porta ${PORT}`));
}

if (require.main === module) iniciar().catch(error => { 
  console.error('❌ Erro ao iniciar:', error.message); 
  process.exit(1); 
});