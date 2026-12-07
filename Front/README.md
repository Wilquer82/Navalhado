# 💈 Navalhado Cortes - Sistema de Agendamento

Sistema de agendamento online para salão de cabeleireiros, desenvolvido com React, Vite, Express e MongoDB.

## 🚀 Como rodar o projeto

### 1. Instalar dependências
```bash
npm install
```

### 2. Configurar variáveis de ambiente
Copie o arquivo `.env.example` para `.env`:
```bash
cp .env.example .env
```

Edite o arquivo `.env` com a URL do seu backend:
```env
# Para desenvolvimento local:
VITE_API=https://navalhado-1.onrender.com/api

# Para produção, use a URL pública da API:
# VITE_API=https://SEU-BACKEND.onrender.com/api
```

### Backend

```bash
cd Back
npm install
node server.js
```

Variáveis obrigatórias do backend:

```env
MONGO_URI=mongodb+srv://...
JWT_SECRET=uma-chave-secreta
CORS_ORIGINS=https://SEU-FRONTEND.netlify.app
PUBLIC_API_URL=https://SEU-BACKEND.onrender.com
```

Para criar o primeiro acesso profissional automaticamente no primeiro deploy, configure também `PROFISSIONAL_EMAIL`, `PROFISSIONAL_PASSWORD`, `PROFISSIONAL_NOME` e `PROFISSIONAL_TELEFONE`. Serviços padrão são criados automaticamente quando a coleção está vazia.

### 3. Rodar em desenvolvimento
```bash
npm run dev
```

O projeto abrirá automaticamente em `http://localhost:3000`

### 4. Build para produção
```bash
npm run build
```

Os arquivos compilados ficarão na pasta `dist/`.

## 📱 Funcionalidades

### Para Clientes (acesso livre)
- Fluxo em 4 passos: Profissional → Serviço → Data/Horário → Dados
- Seletor de datas com scroll horizontal
- Horários ocupados e bloqueados aparecem em cinza
- Resumo do agendamento antes de confirmar
- Página "Sobre Nós" com contato e horários
- **PWA**: instala na tela inicial do celular como app nativo

### Para Profissionais
- 📅 Visualizar a agenda por data
- ✅ Confirmar, concluir ou cancelar agendamentos
- 📊 Consultar relatórios por período, profissional e serviço
- 🔔 Receber alertas de novos agendamentos públicos e gerenciar confirmações pendentes
- 🗓️ Cadastrar dia de folga
- 📄 Exportar a agenda mensal em CSV
- 🧾 Imprimir o comprovante de um agendamento e salvá-lo como PDF

Os alertas do salão usam notificações push do navegador. Um administrador precisa ativá-los na área de agendamentos, permitir notificações no dispositivo e manter as chaves VAPID configuradas no backend. O cliente pode salvar o comprovante em PDF na tela de sucesso do agendamento; o histórico do cliente continua restrito ao painel autenticado.

## 🔑 Acesso profissional

O login usa e-mail e senha definidos pelas variáveis `PROFISSIONAL_EMAIL` e `PROFISSIONAL_PASSWORD`. Não existem credenciais fixas no código.

## 📁 Estrutura do projeto
```
├── index.html              # HTML principal
├── vite.config.js          # Configuração do Vite
├── package.json
├── .env.example            # Exemplo de variáveis de ambiente
├── public/                 # Arquivos estáticos
│   ├── Logo.webp           # Logo do salão
│   ├── manifest.json       # Configuração PWA
│   └── service-worker.js   # Service Worker PWA
└── src/
    ├── main.jsx            # Entrada da aplicação
    ├── App.jsx             # Rotas
    ├── styles.css          # Estilos globais
    └── pages/
        ├── Agendar.jsx     # Página de agendamento
        ├── Login.jsx       # Login admin
        ├── Painel.jsx      # Painel administrativo
        └── Sobre.jsx       # Página Sobre Nós
```

## 🎨 Personalização
- **Logo**: Substitua o arquivo `public/Logo.webp`
- **Cores**: Edite `src/styles.css` (cor principal: `#2d2d2d`, header: `black`)
- **Dados do salão**: Edite `src/pages/Sobre.jsx` (telefone, endereço, horários)
