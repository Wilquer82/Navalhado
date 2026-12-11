import { useState } from 'react';
import { useNavigate } from 'react-router-dom';

const API = import.meta.env.VITE_API || 'https://navalhadoback-v81k.onrender.com/api';

export default function Login() {
  const [email, setEmail] = useState('');
  const [senha, setSenha] = useState('');
  const [erro, setErro] = useState('');
  const [carregando, setCarregando] = useState(false);
  const [tokenRestrito, setTokenRestrito] = useState('');
  const [novaSenha, setNovaSenha] = useState('');
  const [confirmacaoSenha, setConfirmacaoSenha] = useState('');
  const [mensagem, setMensagem] = useState('');
  const nav = useNavigate();

  const entrar = async e => {
    e.preventDefault();
    setErro('');
    setCarregando(true);
    try {
      const res = await fetch(`${API}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, senha })
      });
      const dado = await res.json();

      if (!res.ok) {
        setErro(dado.erro || 'Falha no login');
        return;
      }

      if (!dado.token) throw new Error('Resposta de login inválida.');
      if (dado.precisaAlterarSenha) {
        // Token restrito: só serve para trocar a senha antes de entrar.
        setTokenRestrito(dado.token);
        return;
      }
      localStorage.setItem('token', dado.token);
      localStorage.setItem('role', dado.role || 'profissional');
      if (dado.profissional?.nome) {
        localStorage.setItem('profissionalNome', dado.profissional.nome);
      } else {
        localStorage.removeItem('profissionalNome');
      }
      if (dado.profissional?.id) {
        localStorage.setItem('profissionalId', dado.profissional.id);
      } else {
        localStorage.removeItem('profissionalId');
      }
      nav('/painel', { replace: true });
    } catch (e) {
      setErro(e.message || 'Não foi possível conectar ao servidor.');
    } finally {
      setCarregando(false);
    }
  };

  const trocarSenha = async e => {
    e.preventDefault();
    setErro('');
    if (novaSenha.length < 8) {
      setErro('A nova senha deve ter pelo menos 8 caracteres.');
      return;
    }
    if (novaSenha !== confirmacaoSenha) {
      setErro('A confirmação não confere com a nova senha.');
      return;
    }
    setCarregando(true);
    try {
      const res = await fetch(`${API}/auth/alterar-senha`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${tokenRestrito}`
        },
        body: JSON.stringify({ senhaAtual: senha, novaSenha })
      });
      const dado = await res.json();
      if (!res.ok) {
        setErro(dado.erro || 'Não foi possível alterar a senha.');
        return;
      }
      setTokenRestrito('');
      setSenha('');
      setNovaSenha('');
      setConfirmacaoSenha('');
      setMensagem('Senha alterada com sucesso. Faça login com a nova senha.');
    } catch (e) {
      setErro(e.message || 'Não foi possível conectar ao servidor.');
    } finally {
      setCarregando(false);
    }
  };

  return (
    <>
      <div className="header">
        <div className="logo-container">
          <img
            src="/Logo.webp"
            alt="Logo Navalhado Cortes"
            className="logo-img"
            onError={(e) => { e.target.style.display = 'none'; }}
          />
          <h1 className="logo-nome">Área dos Profissionais</h1>
          <p className="logo-subtitulo">Acesso restrito à equipe</p>
        </div>
      </div>

      <div style={{ padding: '20px' }}>
        {erro && <p style={{ color: '#c62828', textAlign: 'center', marginBottom: 16 }}>{erro}</p>}
        {mensagem && <p style={{ color: '#2e7d32', textAlign: 'center', marginBottom: 16 }}>{mensagem}</p>}

        {tokenRestrito ? (
          <form onSubmit={trocarSenha}>
            <p style={{ textAlign: 'center', marginBottom: 16 }}>
              Por segurança, altere sua senha para continuar.
            </p>
            <div className="form-group" style={{ margin: '0 0 16px 0' }}>
              <label>Nova senha (mínimo 8 caracteres)</label>
              <input type="password" value={novaSenha} onChange={e => setNovaSenha(e.target.value)} required />
            </div>
            <div className="form-group" style={{ margin: '0 0 20px 0' }}>
              <label>Confirme a nova senha</label>
              <input type="password" value={confirmacaoSenha} onChange={e => setConfirmacaoSenha(e.target.value)} required />
            </div>
            <button type="submit" className="btn" style={{ width: '100%', margin: 0 }} disabled={carregando}>
              {carregando ? 'Alterando...' : 'Alterar senha'}
            </button>
          </form>
        ) : (
        <form onSubmit={entrar}>
          <div className="form-group" style={{ margin: '0 0 16px 0' }}>
            <label>E-mail</label>
            <input type="email" value={email} onChange={e => setEmail(e.target.value)} required />
          </div>
          <div className="form-group" style={{ margin: '0 0 20px 0' }}>
            <label>Senha</label>
            <input type="password" value={senha} onChange={e => setSenha(e.target.value)} required />
          </div>
          <button type="submit" className="btn" style={{ width: '100%', margin: 0 }} disabled={carregando}>
            {carregando ? 'Entrando...' : 'Entrar'}
          </button>
        </form>
        )}

        <p style={{ textAlign: 'center', marginTop: 24, fontSize: 13 }}>
          <a href="/" style={{ color: '#666' }}>← Voltar ao agendamento</a>
        </p>
      </div>
    </>
  );
}
