// Chaves e endereços dos sistemas conectados. Ficam só no servidor; o painel vê apenas o final de cada chave.
import { arquivoJson } from './dados.js';
import { registrar } from './registro.js';

export const CATALOGO = [
  { id: 'ngrok', nome: 'Endereço fixo (ngrok)', descricao: 'Deixa o endereço da Central fixo: o conector do Claude, o celular e a agenda param de quebrar a cada reinício. Pegue os dois dados em dashboard.ngrok.com.', campos: [{ id: 'token', rotulo: 'Authtoken', secreto: true, dica: 'Your Authtoken' }, { id: 'dominio', rotulo: 'Seu endereço (dev domain)', dica: 'algumacoisa.ngrok-free.dev' }], etapa: 2 },
  { id: 'claude', nome: 'Claude', descricao: 'Usada no atendimento rápido (cérebro API), nos comandos do Diretor pelo WhatsApp e na leitura de comprovantes. Chave criada em platform.claude.com. Ative a recarga automática lá para nunca faltar crédito.', campos: [{ id: 'chave', rotulo: 'Chave da API', secreto: true, dica: 'sk-ant-...' }], etapa: 1 },
  { id: 'groq', nome: 'Groq (ouvir áudios grátis)', descricao: '1ª opção para ouvir áudios, gratuita. Crie a chave em console.groq.com › API Keys (entra com o Google, sem cartão).', campos: [{ id: 'chave', rotulo: 'Chave da API', secreto: true, dica: 'gsk_...' }], etapa: 2 },
  { id: 'gemini', nome: 'Google Gemini (ouvir áudios grátis)', descricao: '2ª opção para ouvir áudios, gratuita. Crie a chave em aistudio.google.com › Get API key.', campos: [{ id: 'chave', rotulo: 'Chave da API', secreto: true, dica: 'AIza...' }], etapa: 2 },
  { id: 'openai', nome: 'OpenAI (ChatGPT)', descricao: '3ª opção para ouvir áudios (paga, só se as gratuitas falharem). Chave criada em platform.openai.com.', campos: [{ id: 'chave', rotulo: 'Chave da API', secreto: true, dica: 'sk-...' }], etapa: 2 },
  { id: 'seminad', nome: 'Sistema SEMINAD', descricao: 'Portal dos alunos: cadastro, notas, mensalidades e link de pagamento. Crie o token em Administrador › API, marcando todas as caixas (são 6).', campos: [{ id: 'url', rotulo: 'Endereço da API', dica: 'https://seminadfull-production.up.railway.app/api/v1/external/' }, { id: 'token', rotulo: 'Token de acesso', secreto: true }], etapa: 3 },
  { id: 'infinitepay', nome: 'InfinitePay', descricao: 'Links de pagamento e confirmação automática.', campos: [{ id: 'handle', rotulo: 'Sua InfiniteTag (sem o $)' }], etapa: 3 },
  { id: 'melhorenvio', nome: 'Melhor Envio', descricao: 'Cálculo de frete e etiquetas dos livros.', campos: [{ id: 'token', rotulo: 'Token', secreto: true }, { id: 'cep', rotulo: 'CEP de origem', dica: '15000-000' }], etapa: 3 },
  { id: 'google', nome: 'Google (Gmail, Drive e Agenda)', descricao: 'Funciona direto pelo Claude, com os conectores oficiais do Google (Configurações do Claude › Conectores). O Gmail do contatoseminad@gmail.com já está conectado. Peça ao Claude: "responda o e-mail de fulano", "procure o contrato no Drive", "marque na minha agenda".', campos: [], etapa: 1, rotulo: 'Pelo Claude' },
];

const dados = arquivoJson('conexoes', { valores: {}, nuvens: [] });
// Limpa um link de pasta inválido salvo em versões antigas (ex.: uma chave colada no campo errado)
{
  const url = dados.get().valores.drive?.url;
  if (url && !/^https:\/\/drive\.google\.com\//.test(url)) {
    delete dados.get().valores.drive;
    dados.salvarAgora();
  }
}

export function valorConexao(id, campo) {
  return dados.get().valores[id]?.[campo] || '';
}

function mascarar(v) {
  return v ? '••••' + String(v).slice(-4) : '';
}

export function painelConexoes() {
  const v = dados.get().valores;
  return {
    conexoes: CATALOGO.map((c) => {
      const salvo = v[c.id] || {};
      const preenchido = c.campos.length > 0 && c.campos.every((f) => salvo[f.id]);
      return {
        ...c,
        conectado: preenchido,
        campos: c.campos.map((f) => ({ ...f, valor: f.secreto ? '' : salvo[f.id] || '', salvo: f.secreto ? mascarar(salvo[f.id]) : '' })),
      };
    }),
    nuvens: dados.get().nuvens,
  };
}

export function salvarConexao(id, campos = {}) {
  const c = CATALOGO.find((x) => x.id === id);
  if (!c) throw new Error('Conexão não encontrada.');
  if (id === 'ngrok' && campos.dominio && !/^(https?:\/\/)?[a-z0-9-]+(\.[a-z0-9-]+)*\.ngrok(-free)?\.(app|dev|io|pizza)\/?$/i.test(String(campos.dominio).trim()))
    throw new Error('O endereço deve terminar em .ngrok-free.dev (ou .ngrok-free.app). Copie em dashboard.ngrok.com, em Domains.');
  if (id === 'drive' && campos.url && !/^https:\/\/drive\.google\.com\//.test(String(campos.url).trim()))
    throw new Error('Isso não é um link de pasta do Google Drive. No Drive, clique com o botão direito na pasta, Compartilhar, Copiar link.');
  if (id === 'ngrok' && typeof campos.token === 'string') campos.token = campos.token.replace(/^\s*ngrok\s+config\s+add-authtoken\s+/i, '').replace(/^\s*\$?\s*/, '').split(/\s+/)[0];
  const v = (dados.get().valores[id] ||= {});
  for (const f of c.campos) {
    const novo = campos[f.id];
    if (typeof novo === 'string' && novo.trim()) v[f.id] = novo.trim().slice(0, 2000);
  }
  dados.salvar();
  registrar('direcao', 'Conexão salva', c.nome);
  return painelConexoes();
}

export function removerConexao(id) {
  delete dados.get().valores[id];
  dados.salvar();
  registrar('direcao', 'Conexão removida', id);
  return painelConexoes();
}

export function listarNuvens() {
  return dados.get().nuvens;
}

export function salvarNuvens(lista = []) {
  dados.get().nuvens = lista
    .filter((n) => n && /^https?:\/\//.test(n.url || ''))
    .slice(0, 50)
    .map((n) => ({ nome: String(n.nome || 'Link').slice(0, 80), url: String(n.url).slice(0, 1000) }));
  dados.salvar();
  registrar('direcao', 'Links de nuvem atualizados', `${dados.get().nuvens.length} links`);
  return painelConexoes();
}
