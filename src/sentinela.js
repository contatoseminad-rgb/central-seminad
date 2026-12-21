// v5.0: Sentinela técnica. Conta quedas do WhatsApp, mensagens que não abriram e mensagens recuperadas,
// para o Diretor ver no painel (Ramais) e para o auditor apontar problemas.
import { arquivoJson } from './dados.js';
import { registrar } from './registro.js';

const dados = arquivoJson('sentinela', { dias: {}, ultimasQuedas: [] });
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });

function dia() {
  const d = dados.get();
  const k = hoje();
  d.dias[k] ||= { quedas: 0, naoAbriram: 0, recuperadas: 0, respondidasDepois: 0 };
  const chaves = Object.keys(d.dias).sort();
  while (chaves.length > 30) delete d.dias[chaves.shift()];
  return d.dias[k];
}

const MOTIVOS = {
  401: 'desconectado pelo celular',
  403: 'acesso recusado pelo WhatsApp',
  408: 'conexão expirou',
  411: 'dispositivo fora de sincronia',
  428: 'conexão encerrada pelo servidor',
  440: 'outra conexão abriu com a mesma sessão',
  500: 'sessão com problema',
  503: 'WhatsApp indisponível',
  515: 'reinício pedido pelo WhatsApp',
};

export function anotarQueda(codigo, mensagem = '') {
  const d = dia();
  d.quedas += 1;
  const item = { quando: new Date().toISOString(), codigo: codigo ?? null, motivo: MOTIVOS[codigo] || mensagem || 'desconhecido' };
  const s = dados.get();
  s.ultimasQuedas = [item, ...s.ultimasQuedas].slice(0, 20);
  dados.salvar();
  console.log(`[whatsapp] conexão caiu (${item.codigo ?? '?'}: ${item.motivo})`);
  if (codigo === 440) registrar('direcao', 'Alerta: outra conexão usou a sessão do WhatsApp', 'Pode haver uma cópia antiga da Central aberta (computador ou outro servidor). Feche as outras.');
}

export function anotarNaoAbriu(jid) {
  dia().naoAbriram += 1;
  dados.salvar();
  registrar('secretaria', 'Mensagem que não abriu (o WhatsApp vai reenviar)', '', jid);
}

export function anotarRecuperada() {
  dia().recuperadas += 1;
  dados.salvar();
}

export function anotarRespondidaDepois(n = 1) {
  dia().respondidasDepois += n;
  dados.salvar();
}

export function statusSentinela() {
  const s = dados.get();
  return { hoje: dia(), ultimasQuedas: s.ultimasQuedas.slice(0, 8) };
}
