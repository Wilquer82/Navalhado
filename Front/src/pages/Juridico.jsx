import { Link } from 'react-router-dom';

const estiloTexto = { fontSize: 14, color: '#555', lineHeight: 1.6, marginTop: 10 };
const estiloTituloSecao = { fontSize: 16, fontWeight: 700, marginTop: 22, color: '#2d2d2d' };

function PaginaJuridica({ titulo, children }) {
  return (
    <div style={{ minHeight: '100vh', background: '#fff' }}>
      <div className="header">
        <div className="logo-container">
          <img
            src="/Logo.webp"
            alt="Logo Navalhado Cortes"
            className="logo-img"
            onError={(e) => { e.target.style.display = 'none'; }}
          />
          <h1 className="logo-nome">Navalhado Cortes</h1>
          <p className="logo-subtitulo">Agendamento Online</p>
        </div>
      </div>

      <div style={{ padding: '12px 16px' }}>
        <Link to="/" style={{ color: '#2d2d2d', textDecoration: 'none', fontSize: 14, fontWeight: 500 }}>
          ← Voltar ao agendamento
        </Link>
      </div>

      <main style={{ padding: '0 16px 40px' }}>
        <h2 style={{ fontSize: 20, fontWeight: 700, color: '#2d2d2d' }}>{titulo}</h2>
        <p style={estiloTexto}>Última atualização: dezembro de 2026.</p>
        {children}
        <p style={{ ...estiloTexto, marginTop: 28, fontSize: 13 }}>
          <Link to="/privacidade">Política de Privacidade</Link>
          {' · '}
          <Link to="/termos">Termos de Uso</Link>
        </p>
      </main>
    </div>
  );
}

export function Privacidade() {
  return (
    <PaginaJuridica titulo="Política de Privacidade">
      <h3 style={estiloTituloSecao}>Quem trata os seus dados</h3>
      <p style={estiloTexto}>
        A barbearia/salão que você está agendando é a controladora dos dados do
        agendamento: é ela quem decide como usar essas informações para atender você.
        A Fox Tail Consultoria (Wilquer Figueiredo, Lindóia/SP — contato:{' '}
        <a href="mailto:fox.tail.cons@gmail.com">fox.tail.cons@gmail.com</a>) é a
        operadora: fornece e mantém este sistema de agendamento e trata os dados
        apenas para viabilizar o serviço, seguindo as orientações do salão.
      </p>

      <h3 style={estiloTituloSecao}>Quais dados são coletados</h3>
      <p style={estiloTexto}>
        Para agendar, pedimos o seu nome e o seu telefone. Também ficam registrados
        o profissional, o serviço, a data e o horário escolhidos e, se você
        escrever, a observação opcional. Se você ativar o lembrete por notificação,
        o navegador gera uma assinatura de notificação para este aparelho, usada só
        para enviar esse lembrete.
      </p>

      <h3 style={estiloTituloSecao}>Para que os dados são usados</h3>
      <p style={estiloTexto}>
        Os dados servem somente para registrar, confirmar, remarcar ou cancelar o
        seu agendamento, permitir que o profissional entre em contato sobre ele e
        enviar o lembrete, quando você o ativa. Não vendemos os seus dados e não
        usamos os dados para publicidade de terceiros.
      </p>

      <h3 style={estiloTituloSecao}>Com quem os dados são compartilhados</h3>
      <p style={estiloTexto}>
        O nome, o telefone e os detalhes do agendamento ficam visíveis para os
        profissionais do salão no painel de agenda. Os dados também passam pela
        infraestrutura de hospedagem necessária para o sistema funcionar. Este site
        não usa ferramentas de analytics nem pixels de rastreamento publicitário.
      </p>

      <h3 style={estiloTituloSecao}>Por quanto tempo os dados ficam guardados</h3>
      <p style={estiloTexto}>
        Os dados do agendamento são mantidos enquanto forem necessários para o
        atendimento, para o histórico da agenda do salão e para cumprir obrigações
        legais. Depois disso, devem ser excluídos ou anonimizados.
      </p>

      <h3 style={estiloTituloSecao}>Seus direitos</h3>
      <p style={estiloTexto}>
        Você pode pedir a qualquer momento a confirmação, o acesso, a correção ou a
        exclusão dos seus dados, bem como informações sobre o compartilhamento.
        Faça o pedido diretamente ao salão ou pelo e-mail{' '}
        <a href="mailto:fox.tail.cons@gmail.com">fox.tail.cons@gmail.com</a>, que o
        pedido será encaminhado ao salão responsável pelo seu agendamento.
      </p>
    </PaginaJuridica>
  );
}

export function Termos() {
  return (
    <PaginaJuridica titulo="Termos de Uso">
      <h3 style={estiloTituloSecao}>O que é este serviço</h3>
      <p style={estiloTexto}>
        Este site permite solicitar um agendamento com os profissionais da
        barbearia/salão. O sistema é fornecido pela Fox Tail Consultoria
        (Wilquer Figueiredo, Lindóia/SP — contato:{' '}
        <a href="mailto:fox.tail.cons@gmail.com">fox.tail.cons@gmail.com</a>); o
        atendimento em si é prestado pelo salão e pelo profissional escolhido.
      </p>

      <h3 style={estiloTituloSecao}>Como funciona o agendamento</h3>
      <p style={estiloTexto}>
        Ao concluir os passos, você envia uma solicitação de agendamento, que fica
        aguardando a confirmação do profissional. Informe nome e telefone
        verdadeiros e atualizados, pois é por eles que o salão confirma o horário
        e fala com você sobre o atendimento.
      </p>

      <h3 style={estiloTituloSecao}>Cancelamento e remarcação</h3>
      <p style={estiloTexto}>
        Para cancelar ou remarcar, entre em contato com o salão o quanto antes,
        seguindo a política de cancelamento do próprio salão — quando houver uma
        política configurada, ela é exibida na tela de confirmação, antes de você
        concluir o agendamento.
      </p>

      <h3 style={estiloTituloSecao}>Sinal via Pix</h3>
      <p style={estiloTexto}>
        Em alguns casos, o salão pode oferecer ou exigir um sinal via Pix para
        garantir o horário. Quando isso se aplicar, o valor e as condições são
        exibidos na tela de confirmação e só valem com o seu aceite expresso
        naquela tela. O pagamento do Pix é feito no aplicativo do seu banco e não
        é confirmado automaticamente pelo sistema: ele depende da confirmação do
        profissional.
      </p>

      <h3 style={estiloTituloSecao}>Uso adequado</h3>
      <p style={estiloTexto}>
        Use o agendamento apenas para marcar atendimentos reais, para você ou com
        autorização da pessoa agendada. Agendamentos com dados falsos ou feitos
        para bloquear horários podem ser cancelados pelo salão.
      </p>

      <h3 style={estiloTituloSecao}>Privacidade</h3>
      <p style={estiloTexto}>
        O tratamento dos seus dados pessoais segue a{' '}
        <Link to="/privacidade">Política de Privacidade</Link> deste site.
      </p>
    </PaginaJuridica>
  );
}
